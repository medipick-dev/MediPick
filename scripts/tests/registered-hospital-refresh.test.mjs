import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import http from 'node:http';
import { BSON, MongoClient } from 'mongodb';
import {
    basicUpdate,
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
    assert.throws(
        () => refreshPlan('monday', MONDAY.scheduledDate, SUNDAY.now),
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
                { ...row, '$unsafe': 'x' },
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
            assert.equal(initial.skippedCount, 2);
            assert.equal(await db.collection('hospitalImportRuns').countDocuments({ kind }), 1);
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
    'crossing a KST date boundary stops further requests and defers an already received response safely',
    mongo,
    () =>
        fixture(async ({ db, add, refresh, handle, requests }) => {
            const original = await add('one');
            await add('two');
            let instant = MONDAY.now;
            handle((request) => {
                instant = new Date('2026-11-30T15:00:00Z');
                return success(request);
            });
            await assert.rejects(refresh({ clock: () => instant }), /stale_refresh_date/);
            assert.equal(requests.length, 1);
            assert.deepEqual(await db.collection('hospitals').findOne({ _id: 'one' }), original);
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ kind })).status,
                'MATCHED'
            );
        })
);
