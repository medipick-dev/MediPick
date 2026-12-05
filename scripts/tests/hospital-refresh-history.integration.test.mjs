import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import {
    HISTORY_COLLECTION,
    HISTORY_TTL_INDEX,
    ensureRefreshHistoryIndex,
    saveRefreshHistory,
    recordRefreshProgress,
    reconcileRefreshHistory
} from '../hospital-refresh-history.mjs';

const uri = process.env.MONGODB_TEST_URI;
const mongo = { skip: !uri };
const NOW = new Date();
const TODAY = new Date(NOW.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
const INPUT = {
    runId: '12345',
    runNumber: 16,
    attempt: 1,
    event: 'workflow_dispatch',
    status: 'RUNNING',
    startedAt: NOW,
    scheduledDate: TODAY,
    apply: false,
    stage: 'PLAN'
};

async function fixture(run) {
    assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(?=[:/])/);
    const client = await MongoClient.connect(uri);
    const db = client.db('hospital_refresh_history_test_' + randomUUID().replaceAll('-', ''));
    try {
        await run(db);
    } finally {
        await db.dropDatabase();
        await client.close();
    }
}

test('repeated starts and progress reuse one compact document and one TTL index', mongo, () =>
    fixture(async (db) => {
        await ensureRefreshHistoryIndex(db);
        await ensureRefreshHistoryIndex(db);
        await saveRefreshHistory(db, INPUT, { insertOnly: true });
        const first = {
            status: 'RUNNING',
            apply: false,
            updatedCount: 45,
            requestCount: 50,
            batchCount: 1
        };
        await recordRefreshProgress(db, 'github:12345:1', first);
        await saveRefreshHistory(db, INPUT, { insertOnly: true });
        await recordRefreshProgress(db, 'github:12345:1', {
            ...first,
            updatedCount: 90,
            requestCount: 100,
            batchCount: 2
        });
        const collection = db.collection(HISTORY_COLLECTION);
        assert.equal(await collection.countDocuments({}), 1);
        const value = await collection.findOne({ _id: 'github:12345:1' });
        assert.equal(value.requestCount, 100);
        assert.equal(value.updatedCount, 90);
        assert.equal(value.batchCount, 2);
        assert.equal(value.scheduledTime, '00:00');
        assert.ok(value.startedAt instanceof Date);
        assert.ok(value.updatedAt instanceof Date);
        assert.ok(value.expiresAt instanceof Date);
        const indexes = await collection.listIndexes().toArray();
        assert.equal(indexes.length, 2);
        const ttl = indexes.find((index) => index.name === HISTORY_TTL_INDEX);
        assert.deepEqual(ttl.key, { expiresAt: 1 });
        assert.equal(ttl.expireAfterSeconds, 0);
        await saveRefreshHistory(db, { ...INPUT, attempt: 2 }, { insertOnly: true });
        assert.equal(await collection.countDocuments({}), 2);
    })
);

test('progress preserves existing 01KST and 18KST history beside new midnight records', mongo, () =>
    fixture(async (db) => {
        const times = ['00:00', '01:00', '18:00'];
        for (const [index, scheduledTime] of times.entries()) {
            const runId = String(20000 + index);
            await saveRefreshHistory(db, { ...INPUT, runId, scheduledTime });
            await recordRefreshProgress(db, `github:${runId}:1`, {
                status: 'COMPLETED',
                apply: true,
                updatedCount: 1,
                requestCount: 1,
                remainingCount: 0
            });
            const value = await db.collection(HISTORY_COLLECTION).findOne({ runId });
            assert.equal(value.scheduledTime, scheduledTime);
            assert.equal(value.scheduledDate, TODAY);
            assert.equal(value.status, 'COMPLETED');
        }
        assert.equal(await db.collection(HISTORY_COLLECTION).countDocuments({}), 3);
    })
);

test(
    'history dry run does not modify hospital business records and late progress cannot reopen it',
    mongo,
    () =>
        fixture(async (db) => {
            await db.collection('hospitals').insertOne({ _id: 'owner-hospital', name: 'Existing' });
            const hospital = await db.collection('hospitals').findOne({});
            await saveRefreshHistory(db, INPUT);
            await recordRefreshProgress(db, 'github:12345:1', {
                status: 'DRY_RUN',
                apply: false,
                requestCount: 0,
                updatedCount: 0,
                plans: [{ targetCount: 12, remainingCount: 12 }]
            });
            await recordRefreshProgress(db, 'github:12345:1', {
                status: 'RUNNING',
                requestCount: 99
            });
            const value = await db.collection(HISTORY_COLLECTION).findOne({});
            assert.equal(value.status, 'DRY_RUN');
            assert.equal(value.requestCount, 0);
            assert.equal(value.targetCount, 12);
            assert.ok(value.completedAt instanceof Date);
            assert.deepEqual(await db.collection('hospitals').findOne({}), hospital);
            assert.deepEqual(
                (await db.listCollections({}, { nameOnly: true }).toArray())
                    .map((item) => item.name)
                    .sort(),
                [HISTORY_COLLECTION, 'hospitals'].sort()
            );
        })
);

test('an early runner failure preserves the known dry-run flag and previous counters', mongo, () =>
    fixture(async (db) => {
        await saveRefreshHistory(db, { ...INPUT, requestCount: 50, updatedCount: 48 });
        await recordRefreshProgress(db, 'github:12345:1', {
            status: 'ERROR',
            reason: 'registered_refresh_failed'
        });
        const value = await db.collection(HISTORY_COLLECTION).findOne({});
        assert.equal(value.status, 'FAILED');
        assert.equal(value.apply, false);
        assert.equal(value.requestCount, 50);
        assert.equal(value.updatedCount, 48);
    })
);

test('a completion between reading and updating progress cannot be overwritten', mongo, () =>
    fixture(async (db) => {
        await saveRefreshHistory(db, INPUT);
        const collection = db.collection(HISTORY_COLLECTION);
        let interrupted = false;
        const racingDb = {
            collection: () => ({
                async findOne(query) {
                    const value = await collection.findOne(query);
                    if (!interrupted) {
                        interrupted = true;
                        await collection.updateOne(query, {
                            $set: {
                                status: 'CANCELED',
                                completedAt: NOW,
                                reason: 'workflow_canceled',
                                requestCount: 50
                            }
                        });
                    }
                    return value;
                },
                updateOne: (...args) => collection.updateOne(...args)
            })
        };
        const value = await recordRefreshProgress(racingDb, 'github:12345:1', {
            status: 'RUNNING',
            requestCount: 100
        });
        assert.equal(value.status, 'CANCELED');
        assert.equal(value.requestCount, 50);
        assert.equal((await collection.findOne({})).status, 'CANCELED');
    })
);

test(
    'reconciliation after interruption retains batch counters in the same attempt record',
    mongo,
    () =>
        fixture(async (db) => {
            await saveRefreshHistory(db, INPUT);
            await recordRefreshProgress(db, 'github:12345:1', {
                status: 'RUNNING',
                apply: true,
                updatedCount: 48,
                failedCount: 2,
                requestCount: 50,
                batchCount: 1,
                plans: [{ targetCount: 120, remainingCount: 70 }]
            });
            const previous = await db.collection(HISTORY_COLLECTION).findOne({});
            const run = {
                id: 12345,
                run_number: 16,
                run_attempt: 1,
                event: 'workflow_dispatch',
                run_started_at: NOW.toISOString(),
                updated_at: NOW.toISOString(),
                conclusion: 'cancelled'
            };
            await saveRefreshHistory(db, reconcileRefreshHistory(previous, run, []));
            const value = await db.collection(HISTORY_COLLECTION).findOne({});
            assert.equal(value.status, 'CANCELED');
            assert.equal(value.updatedCount, 48);
            assert.equal(value.requestCount, 50);
            assert.equal(value.remainingCount, 70);
            assert.equal(await db.collection(HISTORY_COLLECTION).countDocuments({}), 1);
        })
);
