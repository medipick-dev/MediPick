import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { BSON, MongoClient } from 'mongodb';
import {
    basicUpdate,
    pendingRefreshPlans,
    prepareRefreshPlan,
    refreshPlan,
    refreshRegisteredHospitals
} from '../refresh-registered-hospitals.mjs';

const uri = process.env.MONGODB_TEST_URI,
    mongo = { skip: !uri };
const MONDAY = {
    day: 'monday',
    scheduledDate: '2026-11-30',
    now: new Date('2026-11-29T16:00:00Z'),
    apply: true
};
const SUNDAY = {
    day: 'sunday',
    scheduledDate: '2026-12-06',
    now: new Date('2026-12-05T16:00:00Z'),
    apply: true
};
const NEXT = {
    day: 'monday',
    scheduledDate: '2026-12-07',
    now: new Date('2026-12-06T16:00:00Z'),
    apply: true
};
const kind = 'REGISTERED_BASIC_REFRESH';
const raw = (id) => ({
    ykiho: 'external-' + id,
    yadmNm: '갱신 병원 ' + id,
    addr: '서울특별시 종로구 새 주소',
    sidoCd: '110000',
    sgguCd: '110016',
    telno: '02-555-1234',
    postNo: '03000',
    XPos: '126.98',
    YPos: '37.57'
});
const success = (
    request,
    matched = raw(request.externalId.replace('external-', '')),
    totalCount = 1
) => ({
    ok: true,
    pageNo: request.pageNo,
    numOfRows: 100,
    totalCount,
    fetchedAt: '2026-11-29T16:00:01Z',
    matched
});

async function fixture(run) {
    assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(?=[:/])/);
    const client = await MongoClient.connect(uri);
    const db = client.db('registered_refresh_test_' + randomUUID().replaceAll('-', ''));
    const requests = [];
    let handler = (request) => success(request);
    const server = http.createServer(async (request, response) => {
        let body = '';
        for await (const part of request) body += part;
        const input = JSON.parse(body);
        requests.push(input);
        const result = await handler(input);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(result));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const endpoint = `http://127.0.0.1:${server.address().port}/page`;
    const fetchPage = async (input) =>
        (await fetch(endpoint, { method: 'POST', body: JSON.stringify(input) })).json();
    const add = async (id, values = {}, userValues = {}) => {
        const hospital = {
            _id: id,
            provider: 'HIRA',
            externalId: 'external-' + id,
            userId: 'owner-' + id,
            businessNumber: '1108200472',
            status: 'ACTIVE',
            storageVersion: 2,
            createdAt: new Date('2026-11-01'),
            name: '기존 병원 ' + id,
            address: '기존 주소',
            tel: '02-old',
            postalCode: '01000',
            active: true,
            basicFetchedAt: new Date('2026-11-01'),
            apiFields: { sidoCd: '110000', sgguCd: '110016' },
            departments: [{ code: '01', name: '내과' }],
            departmentCodes: ['01'],
            managementVersion: 9,
            ...values
        };
        await db.collection('hospitals').insertOne(hospital);
        await db.collection('users').insertOne({
            _id: hospital.userId,
            hospitalId: id,
            businessNumber: hospital.businessNumber,
            role: 'HOSPITAL',
            passwordHash: 'unchanged-test-hash',
            name: '계정 이름',
            ...userValues
        });
        return hospital;
    };
    await db.collection('hospitalImportRuns').insertOne({
        _id: 'hospital-registered-storage-v2',
        phase: 'FINAL',
        collection: 'hospitals'
    });
    try {
        await run({
            db,
            client,
            add,
            requests,
            fetchPage,
            handle: (fn) => {
                handler = fn;
            },
            refresh: (options) =>
                refreshRegisteredHospitals(db, {
                    ...MONDAY,
                    fetchPage,
                    clock: () => options.now ?? MONDAY.now,
                    ...options
                })
        });
    } finally {
        await new Promise((resolve) => server.close(resolve));
        await db.dropDatabase();
        await client.close();
    }
}

test('logical dates are KST weekday-specific and stale invocations cannot use another queue', () => {
    assert.equal(
        refreshPlan('monday', MONDAY.scheduledDate, MONDAY.now).weekStartKst,
        '2026-11-30'
    );
    assert.equal(
        refreshPlan('sunday', SUNDAY.scheduledDate, SUNDAY.now).weekStartKst,
        '2026-11-30'
    );
    assert.throws(
        () => refreshPlan('tuesday', MONDAY.scheduledDate, MONDAY.now),
        /day_date_mismatch/
    );
    assert.equal(
        refreshPlan('monday', MONDAY.scheduledDate, SUNDAY.now).weekStartKst,
        '2026-11-30'
    );
    assert.throws(
        () => refreshPlan('monday', MONDAY.scheduledDate, NEXT.now),
        /stale_refresh_date/
    );
    assert.throws(
        () => refreshPlan('monday', NEXT.scheduledDate, MONDAY.now),
        /stale_refresh_date/
    );
    assert.throws(() => refreshPlan('monday', '2026-02-30', MONDAY.now), /day_date_mismatch/);
});

test('normalization never sets registration fields and missing optional facts preserve prior values', () => {
    const row = raw('one');
    delete row.telno;
    delete row.postNo;
    delete row.XPos;
    const basic = basicUpdate(
        row,
        { externalId: row.ykiho },
        { provinceCode: '110000', districtCode: '110016' },
        MONDAY.now
    );
    for (const field of [
        'status',
        'active',
        'userId',
        'businessNumber',
        'provider',
        'externalId',
        'createdAt',
        'departments',
        'tel',
        'postalCode',
        'location'
    ])
        assert.equal(Object.hasOwn(basic, field), false, field);
    assert.throws(
        () =>
            basicUpdate(
                { ...row, ykiho: 'wrong' },
                { externalId: row.ykiho },
                { provinceCode: '110000' },
                MONDAY.now
            ),
        /identity/
    );
    assert.throws(
        () =>
            basicUpdate(
                { ...row, $unsafe: 'x' },
                { externalId: row.ykiho },
                { provinceCode: '110000' },
                MONDAY.now
            ),
        /fields/
    );
});

test('weekly refresh retains official legal name only in raw API fields', () => {
    const row = { ...raw('one'), yadmNm: '의료법인 자산의료재단 제천서울병원' };
    const before = JSON.stringify(row);
    const basic = basicUpdate(
        row,
        { externalId: row.ykiho },
        { provinceCode: '110000' },
        MONDAY.now
    );
    assert.equal(basic.name, '제천서울병원');
    assert.equal(basic.apiFields.yadmNm, row.yadmNm);
    assert.equal(JSON.stringify(row), before);
    assert.equal(basic.apiFields.ykiho, row.ykiho);
});

test('read-only plan creates no collections/indexes/state and contacts no API', mongo, () =>
    fixture(async ({ db, add, refresh, requests }) => {
        await add('one');
        const before = await db.collection('hospitalImportRuns').find({}).toArray();
        const indexes = await db.collection('hospitalImportRuns').indexes();
        const result = await refresh({ apply: false });
        assert.equal(result.targetCount, 1);
        assert.equal(result.requestCount, 0);
        assert.equal(requests.length, 0);
        assert.deepEqual(await db.collection('hospitalImportRuns').find({}).toArray(), before);
        assert.deepEqual(await db.collection('hospitalImportRuns').indexes(), indexes);
    })
);

test(
    'only current owned regional HIRA hospitals update; all account/clinical/cache facts stay byte-identical',
    mongo,
    () =>
        fixture(async ({ db, add, refresh, requests }) => {
            const original = await add('one');
            await add('different-region', { apiFields: { sidoCd: '310000', sgguCd: '310001' } });
            await add('withdrawn', { status: 'WITHDRAWN' });
            await add('sample', { provider: 'SAMPLE' });
            await add('orphan', {}, { hospitalId: 'not-this-hospital' });
            const protectedCollections = [
                'users',
                'hospitalDetails',
                'doctors',
                'timeSlots',
                'reservations',
                'reviews',
                'reviewLikes'
            ];
            for (const collection of protectedCollections.filter((name) => name !== 'users'))
                await db.collection(collection).insertOne({
                    _id: collection,
                    hospitalId: 'one',
                    fact: 'must stay',
                    nested: { value: 17 }
                });
            const before = new Map();
            for (const collection of protectedCollections)
                before.set(
                    collection,
                    BSON.serialize({ rows: await db.collection(collection).find({}).toArray() })
                );
            const excluded = await db
                .collection('hospitals')
                .find({ _id: { $ne: 'one' } })
                .toArray();
            const result = await refresh({});
            assert.equal(result.targetCount, 1);
            assert.equal(result.updatedCount, 1);
            assert.equal(requests.length, 1);
            const current = await db.collection('hospitals').findOne({ _id: 'one' });
            assert.equal(current.name, raw('one').yadmNm);
            assert.equal(current.address, raw('one').addr);
            for (const field of [
                '_id',
                'userId',
                'externalId',
                'businessNumber',
                'provider',
                'active',
                'status',
                'storageVersion',
                'createdAt',
                'departments',
                'departmentCodes',
                'managementVersion'
            ])
                assert.deepEqual(current[field], original[field], field);
            for (const collection of protectedCollections)
                assert.deepEqual(
                    BSON.serialize({ rows: await db.collection(collection).find({}).toArray() }),
                    before.get(collection),
                    collection
                );
            assert.deepEqual(
                await db
                    .collection('hospitals')
                    .find({ _id: { $ne: 'one' } })
                    .toArray(),
                excluded
            );
            const state = await db.collection('hospitalImportRuns').findOne({ kind });
            assert.equal(state.status, 'UPDATED');
            assert.equal(state.snapshot, undefined);
            assert.equal(state.prepared, undefined);
            const ttl = (await db.collection('hospitalImportRuns').indexes()).find(
                (index) => index.name === 'registered_basic_refresh_ttl_v1'
            );
            assert.equal(ttl.expireAfterSeconds, 0);
            assert.equal((await refresh({})).requestCount, 0);
            assert.equal((await refresh(SUNDAY)).requestCount, 0);
        })
);

test(
    'failed weekday request is never retried same day, Sunday retries it once, next regular week may try again',
    mongo,
    () =>
        fixture(async ({ db, add, refresh, requests, handle }) => {
            const original = await add('one');
            handle(() => ({ ok: false, reason: 'upstream_service_unavailable', resultCode: '99' }));
            assert.equal((await refresh({})).failedCount, 1);
            assert.equal((await refresh({})).requestCount, 0);
            assert.equal(requests.length, 1);
            assert.deepEqual(await db.collection('hospitals').findOne({ _id: 'one' }), original);
            assert.equal((await refresh(SUNDAY)).retryCount, 1);
            assert.equal((await refresh(SUNDAY)).requestCount, 0);
            assert.equal(requests.length, 2);
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ kind })).status,
                'EXHAUSTED'
            );
            handle((request) => success(request));
            assert.equal((await refresh(NEXT)).updatedCount, 1);
            assert.equal(requests.length, 3);
        })
);

test(
    'Sunday resumes exactly a failed page, never earlier successful pages or newly discovered continuation',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, handle, db }) => {
            const original = await add('one');
            handle((request) =>
                request.pageNo === 1
                    ? success(request, null, 250)
                    : { ok: false, reason: 'upstream_timeout' }
            );
            assert.equal((await refresh({})).requestCount, 2);
            handle((request) => success(request, null, 250));
            const sunday = await refresh(SUNDAY);
            assert.equal(sunday.requestCount, 1);
            assert.equal(sunday.failedCount, 1);
            assert.deepEqual(
                requests.map((request) => request.pageNo),
                [1, 2, 2]
            );
            assert.deepEqual(await db.collection('hospitals').findOne({ _id: 'one' }), original);
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ kind })).reason,
                'continuation_deferred'
            );
        })
);

test(
    'page-one Sunday recovery does not discover additional requests, but an exact matched hospital can update',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, requests }) => {
            await add('one');
            await add('two');
            handle(() => ({ ok: false, reason: 'upstream_timeout' }));
            await refresh({});
            handle((request) =>
                success(request, request.externalId === 'external-one' ? raw('one') : null, 150)
            );
            const result = await refresh(SUNDAY);
            assert.equal(result.retryCount, 2);
            assert.equal(result.updatedCount, 1);
            assert.equal(result.failedCount, 1);
            assert.deepEqual(
                requests.map((request) => request.pageNo),
                [1, 1, 1, 1]
            );
        })
);

test(
    'ambiguous crash claim is durable and Sunday itself can never be repeated after a crash',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            await add('one');
            await assert.rejects(
                refresh({
                    onStep: async (step) => {
                        if (step === 'request_claimed') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            assert.equal(requests.length, 0);
            assert.equal((await refresh({})).requestCount, 0);
            await assert.rejects(
                refresh({
                    ...SUNDAY,
                    onStep: async (step) => {
                        if (step === 'request_claimed') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            assert.equal((await refresh(SUNDAY)).requestCount, 0);
            assert.ok((await db.collection('hospitalImportRuns').findOne({ kind })).retryClaimedAt);
        })
);

test(
    'saved successful response recovers transactionally without repeating an HTTP request',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            await add('one');
            await assert.rejects(
                refresh({
                    onStep: async (step) => {
                        if (step === 'response_saved') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            assert.equal(requests.length, 1);
            const result = await refresh(SUNDAY);
            assert.equal(result.requestCount, 0);
            assert.equal(result.updatedCount, 1);
            assert.equal(requests.length, 1);
            assert.equal(
                (await db.collection('hospitals').findOne({ _id: 'one' })).name,
                raw('one').yadmNm
            );
        })
);

test(
    'withdrawal and re-registration during the API request cannot receive an old owners response',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, db }) => {
            await add('one');
            handle(async (request) => {
                await db.collection('hospitals').deleteOne({ _id: 'one' });
                await db.collection('users').deleteOne({ _id: 'owner-one' });
                await add('one', {
                    userId: 'new-owner',
                    createdAt: new Date('2026-11-30'),
                    name: '새로 가입한 병원'
                });
                return success(request);
            });
            const result = await refresh({});
            assert.equal(result.updatedCount, 0);
            assert.equal(result.skippedCount, 1);
            assert.equal(
                (await db.collection('hospitals').findOne({ _id: 'one' })).name,
                '새로 가입한 병원'
            );
        })
);

test(
    'withdrawal before Sunday and a newer concurrent basic refresh both prevent writes',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, db, requests }) => {
            await add('one');
            await add('two');
            handle(async (request) => {
                if (request.externalId === 'external-one')
                    return { ok: false, reason: 'upstream_timeout' };
                await db
                    .collection('hospitals')
                    .updateOne(
                        { _id: 'two' },
                        { $set: { name: '더 최신 정보', basicFetchedAt: new Date('2026-12-01') } }
                    );
                return success(request);
            });
            const result = await refresh({});
            assert.equal(result.skippedCount, 1);
            await db.collection('users').deleteOne({ _id: 'owner-one' });
            assert.equal((await refresh(SUNDAY)).requestCount, 0);
            assert.equal(requests.length, 2);
            assert.equal(
                (await db.collection('hospitals').findOne({ _id: 'two' })).name,
                '더 최신 정보'
            );
        })
);

test(
    'wrong identity, changing page totals, empty lookup and overflow preserve facts with one Sunday chance',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, db, requests }) => {
            const one = await add('one'),
                two = await add('two'),
                three = await add('three'),
                four = await add('four');
            handle((request) => {
                if (request.externalId === 'external-one') return success(request, raw('wrong'));
                if (request.externalId === 'external-two')
                    return success(request, null, request.pageNo === 1 ? 150 : 140);
                if (request.externalId === 'external-three') return success(request, null, 0);
                return success(request, null, 501);
            });
            assert.equal((await refresh({})).failedCount, 4);
            assert.equal(requests.length, 5);
            assert.deepEqual(
                await db.collection('hospitals').find({}).sort({ _id: 1 }).toArray(),
                [one, two, three, four].sort((a, b) => a._id.localeCompare(b._id))
            );
            assert.equal((await refresh(SUNDAY)).retryCount, 4);
            assert.equal(requests.length, 9);
            assert.equal((await refresh(SUNDAY)).requestCount, 0);
        })
);

test(
    'quota stop never turns untouched hospitals into a Sunday backlog and persists across reruns',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, requests, db }) => {
            await add('one');
            await add('two');
            await add('three');
            handle(() => ({ ok: false, reason: 'upstream_call_limit', resultCode: '22' }));
            const initial = await refresh({});
            assert.equal(initial.quotaStopped, true);
            assert.equal(initial.requestCount, 1);
            assert.equal(initial.remainingCount, 2);
            assert.equal(initial.hasMore, false);
            assert.equal(await db.collection('hospitalImportRuns').countDocuments({ kind }), 3);
            assert.equal((await refresh({})).requestCount, 0);
            handle((request) => success(request));
            assert.equal((await refresh(SUNDAY)).requestCount, 1);
            assert.equal(requests.length, 2);
        })
);

test('simultaneous reruns can claim each target only once', mongo, () =>
    fixture(async ({ add, refresh, requests }) => {
        await add('one');
        const results = await Promise.all([refresh({}), refresh({})]);
        assert.equal(
            results.reduce((sum, result) => sum + result.updatedCount, 0),
            1
        );
        assert.equal(requests.length, 1);
    })
);

test(
    'legacy, bridge, migrating and mixed storage fail before any request or metadata mutation',
    mongo,
    () =>
        fixture(async ({ db, add, refresh, requests }) => {
            await add('one');
            for (const phase of ['BRIDGE', 'MIGRATING']) {
                await db
                    .collection('hospitalImportRuns')
                    .updateOne({ _id: 'hospital-registered-storage-v2' }, { $set: { phase } });
                await assert.rejects(refresh({}), /registered_storage_not_final/);
                assert.equal(await db.collection('hospitalImportRuns').countDocuments({ kind }), 0);
            }
            await db
                .collection('hospitalImportRuns')
                .updateOne({ _id: 'hospital-registered-storage-v2' }, { $set: { phase: 'FINAL' } });
            await db.collection('hospitals').insertOne({ _id: 'legacy', provider: 'HIRA' });
            await assert.rejects(refresh({}), /registered_storage_schema_mismatch/);
            assert.equal(requests.length, 0);
        })
);

test(
    'missing API province uses established address aliases and unknown regions are counted without broad requests',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, handle }) => {
            await add('address-only', { address: '서울특별시 종로구 대학로 101', apiFields: {} });
            await add('invalid-code', {
                address: '서울시 종로구 대학로 102',
                apiFields: { sidoCd: '999999', sgguCd: '310001' }
            });
            await add('numeric-district', {
                address: '서울시 종로구 대학로 102',
                apiFields: { sidoCd: '110000', sgguCd: 110016 }
            });
            await add('unknown', { address: '알 수 없는 주소', apiFields: {} });
            await add('api-priority', {
                address: '서울특별시 종로구 대학로 103',
                apiFields: { sidoCd: '310000' }
            });
            handle((request) =>
                success(request, {
                    ...raw(request.externalId.replace('external-', '')),
                    sgguCd: request.districtCode
                })
            );
            const result = await refresh({});
            assert.equal(result.targetCount, 3);
            assert.equal(result.updatedCount, 3);
            assert.equal(result.missingRegionCount, 1);
            assert.equal(requests.length, 3);
            assert.ok(
                requests.every(
                    (request) =>
                        request.provinceCode === '110000' && request.districtCode.startsWith('11')
                )
            );
        })
);

test(
    'an unmarked empty or entirely version2 database is safe, while an unmarked legacy namespace is rejected',
    mongo,
    () =>
        fixture(async ({ db, add, refresh }) => {
            await db
                .collection('hospitalImportRuns')
                .deleteOne({ _id: 'hospital-registered-storage-v2' });
            assert.equal((await refresh({ apply: false })).targetCount, 0);
            await add('one');
            assert.equal((await refresh({})).updatedCount, 1);
            await db.collection('hospitalRegistrations').insertOne({ _id: 'old-owner' });
            await assert.rejects(refresh({}), /legacy_collections/);
        })
);

test(
    'crossing a KST date boundary retains the original logical date and regional plan',
    mongo,
    () =>
        fixture(async ({ db, add, refresh, handle, requests }) => {
            await add('one');
            await add('two');
            let instant = MONDAY.now;
            handle((request) => {
                instant = new Date('2026-11-30T15:00:00Z');
                return success(request);
            });
            const result = await refresh({ clock: () => instant });
            assert.equal(result.scheduledDate, MONDAY.scheduledDate);
            assert.equal(result.updatedCount, 2);
            assert.equal(requests.length, 2);
            assert.ok(requests.every((request) => request.provinceCode === '110000'));
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ kind })).status,
                'UPDATED'
            );
        })
);

test(
    'each invocation processes at most 50 hospitals and persists all remaining targets',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            for (let i = 0; i < 121; i++) await add(`batch-${i}`);
            const first = await refresh({});
            assert.equal(first.batchSize, 50);
            assert.equal(first.processedCount, 50);
            assert.equal(first.requestCount, 50);
            assert.equal(first.updatedCount, 50);
            assert.equal(first.remainingCount, 71);
            assert.equal(first.hasMore, true);
            assert.equal(await db.collection('hospitalImportRuns').countDocuments({ kind }), 121);
            const dayRun = await db
                .collection('hospitalImportRuns')
                .findOne({ kind: 'REGISTERED_BASIC_REFRESH_RUN' });
            assert.equal(dayRun.targetIds.length, 121);
            assert.equal(dayRun.status, 'READY');
            assert.deepEqual(await pendingRefreshPlans(db, MONDAY.now), [
                { day: 'monday', scheduledDate: MONDAY.scheduledDate }
            ]);
            const later = await add('later-registration');
            assert.equal((await refresh({})).remainingCount, 21);
            const last = await refresh({});
            assert.equal(last.requestCount, 21);
            assert.equal(last.hasMore, false);
            assert.equal(requests.length, 121);
            assert.equal(new Set(requests.map((request) => request.externalId)).size, 121);
            assert.equal((await refresh({})).requestCount, 0);
            assert.deepEqual(await pendingRefreshPlans(db, MONDAY.now), []);
            assert.equal(
                (await db.collection('hospitals').findOne({ _id: 'later-registration' })).name,
                later.name
            );
        })
);

test(
    'the batch request cap checkpoints pagination and resumes only the next unrequested page',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, requests, db }) => {
            await add('one');
            handle((request) => success(request, request.pageNo === 3 ? raw('one') : null, 250));
            const first = await refresh({ batchSize: 2 });
            assert.equal(first.processedCount, 1);
            assert.equal(first.requestCount, 2);
            assert.equal(first.remainingCount, 1);
            assert.equal(first.hasMore, true);
            const stored = await db.collection('hospitalImportRuns').findOne({ kind });
            assert.equal(stored.requests.initial_1.status, 'OK');
            assert.equal(stored.requests.initial_2.status, 'OK');
            assert.equal(stored.requests.initial_3, undefined);
            const resumed = await refresh({ batchSize: 2 });
            assert.equal(resumed.updatedCount, 1);
            assert.equal(resumed.requestCount, 1);
            assert.deepEqual(
                requests.map((request) => request.pageNo),
                [1, 2, 3]
            );
            assert.equal(resumed.hasMore, false);
        })
);

test(
    'saved plans survive interruption before a target request and retain the frozen selection',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            await add('one');
            await add('two');
            await assert.rejects(
                refresh({
                    onStep: async (step) => {
                        if (step === 'plan_saved') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            assert.equal(requests.length, 0);
            assert.equal(
                await db
                    .collection('hospitalImportRuns')
                    .countDocuments({ kind, status: 'PENDING' }),
                2
            );
            await add('later');
            const result = await refresh({ now: new Date('2026-11-30T15:00:01Z') });
            assert.equal(result.targetCount, 2);
            assert.equal(result.updatedCount, 2);
            assert.deepEqual(
                requests.map((request) => request.externalId),
                ['external-one', 'external-two']
            );
        })
);

test(
    'saved initial MATCHED and successful page checkpoints resume on the original weekday plan',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, handle, db }) => {
            await add('one');
            await add('two');
            handle((request) =>
                success(
                    request,
                    request.externalId === 'external-one' || request.pageNo === 2
                        ? raw(request.externalId.replace('external-', ''))
                        : null,
                    request.externalId === 'external-one' ? 1 : 150
                )
            );
            await assert.rejects(
                refresh({
                    onStep: async (step) => {
                        if (step === 'response_saved') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            assert.equal(requests.length, 1);
            await assert.rejects(
                refresh({
                    onStep: async (step) => {
                        if (step === 'response_saved') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            assert.equal(requests.length, 2);
            assert.equal(
                (await db.collection('hospitals').findOne({ _id: 'one' })).name,
                raw('one').yadmNm
            );
            const resumed = await refresh({});
            assert.equal(resumed.requestCount, 1);
            assert.equal(resumed.updatedCount, 1);
            assert.deepEqual(
                requests.map((request) => [request.externalId, request.pageNo]),
                [
                    ['external-one', 1],
                    ['external-two', 1],
                    ['external-two', 2]
                ]
            );
        })
);

test('Sunday small batches never consume retries for later unprocessed failures', mongo, () =>
    fixture(async ({ add, refresh, handle, requests, db }) => {
        for (let i = 0; i < 5; i++) await add(`retry-${i}`);
        handle(() => ({ ok: false, reason: 'upstream_timeout' }));
        await refresh({});
        handle((request) => success(request));
        const first = await refresh({ ...SUNDAY, batchSize: 2 });
        assert.equal(first.retryCount, 2);
        assert.equal(first.remainingCount, 3);
        assert.equal(first.hasMore, true);
        assert.equal(
            await db
                .collection('hospitalImportRuns')
                .countDocuments({ kind, status: 'FAILED', retryClaimedAt: { $exists: false } }),
            3
        );
        const second = await refresh({ ...SUNDAY, batchSize: 2 });
        assert.equal(second.retryCount, 2);
        assert.equal(second.remainingCount, 1);
        const third = await refresh({ ...SUNDAY, batchSize: 2 });
        assert.equal(third.retryCount, 1);
        assert.equal(third.hasMore, false);
        assert.equal((await refresh(SUNDAY)).requestCount, 0);
        assert.equal(requests.length, 10);
    })
);

test(
    'Sunday interruption before request claim retains that retry and all later targets',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, requests }) => {
            await add('one');
            await add('two');
            handle(() => ({ ok: false, reason: 'upstream_timeout' }));
            await refresh({});
            await assert.rejects(
                refresh({
                    ...SUNDAY,
                    onStep: async (step) => {
                        if (step === 'target_claimed') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            handle((request) => success(request));
            const resumed = await refresh(SUNDAY);
            assert.equal(resumed.retryCount, 2);
            assert.equal(resumed.updatedCount, 2);
            assert.equal(requests.length, 4);
        })
);

test(
    'Sunday saved MATCHED resumes after midnight without repeating its already consumed retry',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, requests, db }) => {
            await add('one');
            handle(() => ({ ok: false, reason: 'upstream_timeout' }));
            await refresh({});
            handle((request) => success(request));
            await assert.rejects(
                refresh({
                    ...SUNDAY,
                    onStep: async (step) => {
                        if (step === 'response_saved') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            const pending = await pendingRefreshPlans(db, NEXT.now);
            assert.deepEqual(pending, [{ day: SUNDAY.day, scheduledDate: SUNDAY.scheduledDate }]);
            const resumed = await refresh({ ...SUNDAY, now: NEXT.now });
            assert.equal(resumed.updatedCount, 1);
            assert.equal(resumed.requestCount, 0);
            assert.equal(requests.length, 2);
        })
);

test(
    'quota applies across logical plans for the actual date and untouched targets resume the next day',
    mongo,
    () =>
        fixture(async ({ add, refresh, handle, requests, db }) => {
            await add('one');
            await add('two');
            await add('gyeonggi', { apiFields: { sidoCd: '310000', sgguCd: '310001' } });
            const tuesday = {
                day: 'tuesday',
                scheduledDate: '2026-12-01',
                now: new Date('2026-12-01T09:00:00Z')
            };
            handle(() => ({ ok: false, reason: 'upstream_call_limit', resultCode: '22' }));
            const delayed = await refresh({ now: tuesday.now });
            assert.equal(delayed.quotaStopped, true);
            assert.equal(delayed.remainingCount, 1);
            assert.equal((await refresh(tuesday)).requestCount, 0);
            assert.equal(requests.length, 1);
            const wednesday = new Date('2026-12-02T09:00:00Z');
            assert.deepEqual(await pendingRefreshPlans(db, wednesday), [
                { day: 'monday', scheduledDate: MONDAY.scheduledDate },
                { day: 'tuesday', scheduledDate: tuesday.scheduledDate }
            ]);
            handle((request) => success(request));
            const resumed = await refresh({ now: wednesday });
            assert.equal(resumed.quotaStopped, false);
            assert.equal(resumed.updatedCount, 1);
            assert.equal(resumed.requestCount, 1);
            assert.equal(requests.length, 2);
            assert.equal(
                (
                    await db
                        .collection('hospitalImportRuns')
                        .findOne({ kind, 'snapshot.hospitalId': 'one' })
                ).status,
                'FAILED'
            );
            assert.equal((await refresh(SUNDAY)).requestCount, 1);
            assert.equal(requests.length, 3);
        })
);

test(
    'unknown initial claims remain Sunday-only while untouched same-plan targets continue',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            await add('one');
            await add('two');
            await assert.rejects(
                refresh({
                    onStep: async (step) => {
                        if (step === 'request_claimed') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            assert.equal((await refresh({})).updatedCount, 1);
            assert.deepEqual(
                requests.map((request) => request.externalId),
                ['external-two']
            );
            assert.equal(
                (
                    await db
                        .collection('hospitalImportRuns')
                        .findOne({ kind, 'snapshot.hospitalId': 'one' })
                ).requests.initial_1.status,
                'CLAIMED'
            );
            assert.equal((await refresh(SUNDAY)).retryCount, 1);
            assert.equal(requests.length, 2);
        })
);

test(
    'simultaneous resumption applies a saved response once and leaves its final checkpoint intact',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            await add('one');
            await assert.rejects(
                refresh({
                    onStep: async (step) => {
                        if (step === 'response_saved') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            const results = await Promise.all([refresh({}), refresh({})]);
            assert.equal(
                results.reduce((sum, result) => sum + result.updatedCount, 0),
                1
            );
            assert.equal(requests.length, 1);
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ kind })).status,
                'UPDATED'
            );
        })
);

test(
    'expired pending plans never select the current week or mutate their old checkpoints',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            await add('one');
            await assert.rejects(
                refresh({
                    onStep: async (step) => {
                        if (step === 'plan_saved') throw new Error('simulated-crash');
                    }
                }),
                /simulated-crash/
            );
            assert.deepEqual(await pendingRefreshPlans(db, NEXT.now), []);
            await assert.rejects(refresh({ now: NEXT.now }), /stale_refresh_date/);
            assert.equal(requests.length, 0);
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ kind })).status,
                'PENDING'
            );
        })
);

test('invalid batch sizes fail before creating any refresh state', mongo, () =>
    fixture(async ({ add, refresh, requests, db }) => {
        await add('one');
        for (const batchSize of [0, -1, 51, 1.5, NaN, '2'])
            await assert.rejects(refresh({ batchSize }), /invalid_refresh_batch_size/);
        assert.equal(await db.collection('hospitalImportRuns').countDocuments({ kind }), 0);
        assert.equal(requests.length, 0);
    })
);

test(
    'planning persists targets without HTTP and recovers partial checkpoint materialization',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            await add('one');
            await add('two');
            const plan = await prepareRefreshPlan(db, MONDAY);
            assert.equal(plan.targetCount, 2);
            assert.equal(requests.length, 0);
            const planned = await db.collection('hospitalImportRuns').find({ kind }).toArray();
            await db
                .collection('hospitalImportRuns')
                .updateOne(
                    { kind: 'REGISTERED_BASIC_REFRESH_RUN' },
                    { $set: { status: 'PLANNING', plannedTargets: planned } }
                );
            await db.collection('hospitalImportRuns').deleteOne({ _id: planned[1]._id });
            await add('later');
            assert.deepEqual(await pendingRefreshPlans(db, MONDAY.now), [
                { day: MONDAY.day, scheduledDate: MONDAY.scheduledDate }
            ]);
            const resumed = await refresh({});
            assert.equal(resumed.updatedCount, 2);
            assert.equal(resumed.targetCount, 2);
            assert.equal(requests.length, 2);
        })
);

test(
    'quota is charged to the actual request date when midnight passes after its claim',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db, handle }) => {
            await add('one');
            await add('gyeonggi', { apiFields: { sidoCd: '310000', sgguCd: '310001' } });
            let instant = new Date('2026-11-30T14:59:59Z');
            handle(() => ({ ok: false, reason: 'upstream_call_limit', resultCode: '22' }));
            await refresh({
                now: instant,
                clock: () => instant,
                onStep: async (step) => {
                    if (step === 'request_claimed') instant = new Date('2026-11-30T15:00:01Z');
                }
            });
            assert.equal(
                (
                    await db
                        .collection('hospitalImportRuns')
                        .findOne({ _id: 'registered-basic-refresh-quota:2026-12-01' })
                ).quotaStopped,
                true
            );
            assert.equal(
                await db
                    .collection('hospitalImportRuns')
                    .findOne({ _id: 'registered-basic-refresh-quota:2026-11-30' }),
                null
            );
            const tuesday = await refresh({
                day: 'tuesday',
                scheduledDate: '2026-12-01',
                now: instant
            });
            assert.equal(tuesday.requestCount, 0);
            assert.equal(tuesday.remainingCount, 1);
            assert.equal(requests.length, 1);
        })
);

test(
    'a newly blocked request date releases an unissued Sunday claim without consuming its retry',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db, handle }) => {
            await add('one');
            handle(() => ({ ok: false, reason: 'upstream_timeout' }));
            await refresh({});
            await db.collection('hospitalImportRuns').insertOne({
                _id: 'registered-basic-refresh-quota:2026-12-07',
                kind: 'REGISTERED_BASIC_REFRESH_QUOTA',
                quotaStopped: true
            });
            let instant = new Date('2026-12-06T14:59:59Z');
            const paused = await refresh({
                ...SUNDAY,
                now: instant,
                clock: () => instant,
                onStep: async (step) => {
                    if (step === 'request_claimed') instant = new Date('2026-12-06T15:00:01Z');
                }
            });
            assert.equal(paused.requestCount, 0);
            assert.equal(paused.remainingCount, 1);
            const stored = await db.collection('hospitalImportRuns').findOne({ kind });
            assert.equal(stored.retryClaimedAt, undefined);
            assert.equal(stored.requests.sunday_1, undefined);
            assert.equal(stored.status, 'FAILED');
            handle((request) => success(request));
            const resumed = await refresh({ ...SUNDAY, now: new Date('2026-12-07T15:00:01Z') });
            assert.equal(resumed.retryCount, 1);
            assert.equal(resumed.updatedCount, 1);
            assert.equal(requests.length, 2);
        })
);

test(
    'a changed region cannot make another weekday consume an existing weekly checkpoint',
    mongo,
    () =>
        fixture(async ({ add, refresh, requests, db }) => {
            await add('one');
            await prepareRefreshPlan(db, MONDAY);
            await db.collection('hospitals').updateOne(
                { _id: 'one' },
                {
                    $set: { 'apiFields.sidoCd': '310000', 'apiFields.sgguCd': '310001' }
                }
            );
            const tuesday = await refresh({
                day: 'tuesday',
                scheduledDate: '2026-12-01',
                now: new Date('2026-12-01T09:00:00Z')
            });
            assert.equal(tuesday.requestCount, 0);
            assert.equal(requests.length, 0);
            assert.deepEqual(await pendingRefreshPlans(db, new Date('2026-12-01T09:00:00Z')), [
                { day: 'monday', scheduledDate: MONDAY.scheduledDate }
            ]);
        })
);
