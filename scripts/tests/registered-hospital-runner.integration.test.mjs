import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import {
    pendingRefreshPlans,
    refreshRegisteredHospitals
} from '../refresh-registered-hospitals.mjs';
import { runRefreshBatches } from '../run-registered-hospital-refresh.mjs';
import { refreshProgressFields } from '../hospital-refresh-history.mjs';

const uri = process.env.MONGODB_TEST_URI;
const mongo = { skip: !uri };
const MONDAY = { day: 'monday', scheduledDate: '2026-11-30' };
const TUESDAY = { day: 'tuesday', scheduledDate: '2026-12-01' };
const WEDNESDAY = { day: 'wednesday', scheduledDate: '2026-12-02' };

async function fixture(run) {
    assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(?=[:/])/);
    const client = await MongoClient.connect(uri);
    const db = client.db('registered_runner_test_' + randomUUID().replaceAll('-', ''));
    let instant = new Date('2026-11-30T09:00:00Z');
    const requests = [];
    const batches = [];
    const clock = () => instant;
    const success = (request) => ({
        ok: true,
        pageNo: request.pageNo,
        numOfRows: 100,
        totalCount: 1,
        fetchedAt: instant.toISOString(),
        matched: {
            ykiho: request.externalId,
            yadmNm: 'Updated ' + request.externalId,
            addr: 'Updated address',
            sidoCd: request.provinceCode
        }
    });
    let handler = success;
    const fetchPage = async (request) => {
        requests.push(request);
        return handler(request);
    };
    const add = async (id, provinceCode) => {
        await db.collection('hospitals').insertOne({
            _id: id,
            userId: 'owner-' + id,
            externalId: 'external-' + id,
            businessNumber: '1108200472',
            createdAt: new Date('2026-11-01T00:00:00Z'),
            name: 'Original ' + id,
            address: 'Original address',
            basicFetchedAt: new Date('2026-11-01T00:00:00Z'),
            storageVersion: 2,
            provider: 'HIRA',
            status: 'ACTIVE',
            apiFields: { sidoCd: provinceCode }
        });
        await db.collection('users').insertOne({
            _id: 'owner-' + id,
            hospitalId: id,
            businessNumber: '1108200472',
            role: 'HOSPITAL'
        });
    };
    const single = (options = {}) =>
        refreshRegisteredHospitals(db, {
            ...MONDAY,
            apply: true,
            now: clock(),
            clock,
            fetchPage,
            ...options
        });
    const drain = (options = {}) =>
        runRefreshBatches(db, {
            ...TUESDAY,
            apply: true,
            clock,
            refresh: async (_, batch) => {
                batches.push({ day: batch.day, scheduledDate: batch.scheduledDate });
                return refreshRegisteredHospitals(db, { ...batch, fetchPage });
            },
            ...options
        });
    try {
        await run({
            db,
            add,
            single,
            drain,
            requests,
            batches,
            success,
            at: (value) => {
                instant = new Date(value);
            },
            handle: (value) => {
                handler = value;
            }
        });
    } finally {
        await db.dropDatabase();
        await client.close();
    }
}

test("a quota stop in yesterday's plan still freezes today for a later weekday resume", mongo, () =>
    fixture(async ({ db, add, single, drain, requests, at, handle, success }) => {
        await add('monday-one', '110000');
        await add('monday-two', '110000');
        await add('tuesday-one', '310000');
        assert.equal((await single({ batchSize: 1 })).remainingCount, 1);

        at('2026-12-01T09:00:00Z');
        handle(() => ({ ok: false, reason: 'upstream_call_limit', resultCode: '22' }));
        assert.equal((await drain()).status, 'QUOTA_STOPPED');
        const tuesday = await db.collection('hospitalImportRuns').findOne({
            _id: 'registered-basic-refresh-run:2026-12-01'
        });
        assert.ok(
            tuesday,
            'the current region must be saved before an older plan can stop the run'
        );
        assert.equal(tuesday.targetIds.length, 1);

        await add('tuesday-late', '310000');
        at('2026-12-02T09:00:00Z');
        assert.deepEqual(await pendingRefreshPlans(db, new Date('2026-12-02T09:00:00Z')), [
            TUESDAY
        ]);
        handle(success);
        const resumed = await drain(WEDNESDAY);
        assert.equal(resumed.status, 'COMPLETED');
        assert.equal(resumed.requestCount, 1);
        assert.equal(requests.at(-1).externalId, 'external-tuesday-one');
        assert.equal(
            (await db.collection('hospitals').findOne({ _id: 'tuesday-late' })).name,
            'Original tuesday-late'
        );
    })
);

test('read-only runner creates no checkpoint or indexes and sends no provider request', mongo, () =>
    fixture(async ({ db, add, drain, requests, at }) => {
        await add('tuesday-one', '310000');
        at('2026-12-01T09:00:00Z');
        const before = await db.listCollections({}, { nameOnly: true }).toArray();
        const hospitals = await db.collection('hospitals').find({}).toArray();
        const summary = await drain({ apply: false });
        assert.equal(summary.status, 'DRY_RUN');
        assert.equal(summary.plans[0].targetCount, 1);
        assert.equal(requests.length, 0);
        assert.deepEqual(await db.listCollections({}, { nameOnly: true }).toArray(), before);
        assert.deepEqual(await db.collection('hospitals').find({}).toArray(), hospitals);
    })
);

test('a batch budget reached in older work preserves the current frozen checkpoint', mongo, () =>
    fixture(async ({ db, add, single, drain, at }) => {
        for (const id of ['monday-one', 'monday-two', 'monday-three']) await add(id, '110000');
        await add('tuesday-one', '310000');
        await single({ batchSize: 1 });
        at('2026-12-01T09:00:00Z');
        const partial = await drain({ batchSize: 1, maxBatches: 1 });
        assert.equal(partial.status, 'PARTIAL');
        assert.equal(partial.reason, 'execution_budget_reached');
        assert.equal(partial.requestCount, 1);
        assert.deepEqual(await pendingRefreshPlans(db, new Date('2026-12-02T09:00:00Z')), [
            MONDAY,
            TUESDAY
        ]);
        assert.equal(
            (
                await db.collection('hospitalImportRuns').findOne({
                    _id: 'registered-basic-refresh-run:2026-12-01'
                })
            ).targetIds.length,
            1
        );
    })
);

test('real batches crossing KST midnight keep the original regional target set', mongo, () =>
    fixture(async ({ db, add, drain, requests, batches, at, handle, success }) => {
        for (const id of ['seoul-one', 'seoul-two', 'seoul-three']) await add(id, '110000');
        await add('gyeonggi-one', '310000');
        at('2026-11-30T14:59:59Z');
        handle((request) => {
            at('2026-11-30T15:00:01Z');
            return success(request);
        });
        const completed = await drain({ ...MONDAY, batchSize: 2 });
        assert.equal(completed.status, 'COMPLETED');
        assert.equal(completed.batchCount, 2);
        assert.equal(completed.requestCount, 3);
        assert.deepEqual(batches, [MONDAY, MONDAY]);
        assert.ok(requests.every((request) => request.provinceCode === '110000'));
        assert.equal(
            (await db.collection('hospitals').findOne({ _id: 'gyeonggi-one' })).name,
            'Original gyeonggi-one'
        );
    })
);

test('old failures survive no-op reruns and clear only after the permitted Sunday recovery', mongo, () =>
    fixture(async ({ db, add, drain, requests, at, handle, success }) => {
        await add('failed-on-monday', '110000');
        handle(() => ({ ok: false, reason: 'upstream_timeout' }));
        const failed = await drain(MONDAY);
        assert.equal(failed.status, 'PARTIAL');
        assert.equal(failed.failedCount, 1);
        assert.equal(failed.pendingRetryCount, 1);

        const repeated = await drain(MONDAY);
        assert.equal(repeated.requestCount, 0);
        assert.equal(repeated.failedCount, 0);
        assert.equal(repeated.unresolvedCount, 1);
        assert.equal(repeated.pendingRetryCount, 1);
        assert.equal(refreshProgressFields(repeated).status, 'PARTIAL');
        assert.equal(requests.length, 1);

        at('2026-12-06T09:00:00Z');
        handle(success);
        const sunday = { day: 'sunday', scheduledDate: '2026-12-06' };
        const recovered = await drain(sunday);
        assert.equal(recovered.status, 'COMPLETED');
        assert.equal(recovered.retryCount, 1);
        assert.equal(recovered.unresolvedCount, 0);
        assert.equal(recovered.pendingRetryCount, 0);
        assert.equal((await drain(sunday)).requestCount, 0);
        assert.equal(requests.length, 2);
        assert.equal(
            (await db.collection('hospitalImportRuns').findOne({ kind: 'REGISTERED_BASIC_REFRESH' })).status,
            'UPDATED'
        );
    })
);

test('an exhausted Sunday retry remains incomplete on subsequent no-op executions', mongo, () =>
    fixture(async ({ add, drain, requests, at, handle }) => {
        await add('failed-twice', '110000');
        handle(() => ({ ok: false, reason: 'upstream_timeout' }));
        await drain(MONDAY);
        at('2026-12-06T09:00:00Z');
        const sunday = { day: 'sunday', scheduledDate: '2026-12-06' };
        assert.equal((await drain(sunday)).retryCount, 1);
        const repeated = await drain(sunday);
        assert.equal(repeated.requestCount, 0);
        assert.equal(repeated.pendingRetryCount, 0);
        assert.equal(repeated.unresolvedCount, 1);
        assert.equal(repeated.status, 'PARTIAL');
        assert.equal(requests.length, 2);
    })
);
