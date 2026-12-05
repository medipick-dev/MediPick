import assert from 'node:assert/strict';
import test from 'node:test';
import { runRefreshBatches } from '../run-registered-hospital-refresh.mjs';
import { inspectRefreshPlans, refreshRegisteredHospitals } from '../refresh-registered-hospitals.mjs';
import { refreshProgressFields, reconcileRefreshHistory } from '../hospital-refresh-history.mjs';

const MONDAY = { day: 'monday', scheduledDate: '2026-11-30' };
const TUESDAY = { day: 'tuesday', scheduledDate: '2026-12-01' };
const clock = () => new Date('2026-12-01T10:00:00Z');
const result = (overrides = {}) => ({
    targetCount: 1,
    processedCount: 1,
    requestCount: 1,
    updatedCount: 1,
    remainingCount: 0,
    hasMore: false,
    ...overrides
});
const defaults = {
    ...TUESDAY,
    apply: true,
    clock,
    pending: async () => [],
    prepare: async () => {},
    inspect: async (_, plans) => ({
        unresolvedCount: 0,
        pendingRetryCount: 0,
        plans: plans.map((plan) => ({ ...plan, unresolvedCount: 0, pendingRetryCount: 0 }))
    }),
    refresh: async () => result()
};

test('drains small batches using the same original plan and saves cumulative progress', async () => {
    const calls = [];
    const snapshots = [];
    const summary = await runRefreshBatches(
        {},
        {
            ...defaults,
            batchSize: 2,
            refresh: async (_, options) => {
                calls.push(options);
                return result({
                    hasMore: calls.length < 3,
                    remainingCount: Math.max(0, 3 - calls.length)
                });
            },
            onProgress: async (progress) => snapshots.push(structuredClone(progress))
        }
    );
    assert.equal(calls.length, 3);
    assert.ok(
        calls.every((call) => call.batchSize === 2 && call.scheduledDate === TUESDAY.scheduledDate)
    );
    assert.equal(summary.status, 'COMPLETED');
    assert.equal(summary.requestCount, 3);
    assert.equal(summary.updatedCount, 3);
    assert.deepEqual(
        snapshots.slice(0, 3).map((item) => item.requestCount),
        [1, 2, 3]
    );
});

test('resumes persisted previous dates once, then runs the current region', async () => {
    const calls = [];
    await runRefreshBatches(
        {},
        {
            ...defaults,
            pending: async () => [TUESDAY, MONDAY, MONDAY],
            refresh: async (_, options) => {
                calls.push({ day: options.day, scheduledDate: options.scheduledDate });
                return result();
            }
        }
    );
    assert.deepEqual(calls, [MONDAY, TUESDAY]);
});

test('Sunday does not start untouched weekday backlog', async () => {
    const calls = [];
    const summary = await runRefreshBatches(
        {},
        {
            ...defaults,
            day: 'sunday',
            scheduledDate: '2026-12-06',
            clock: () => new Date('2026-12-06T09:00:00Z'),
            pending: async () => assert.fail('Sunday must not load initial weekday plans'),
            refresh: async (_, options) => {
                calls.push(options.day);
                return result({ retryCount: 1 });
            }
        }
    );
    assert.deepEqual(calls, ['sunday']);
    assert.equal(summary.retryCount, 1);
});

test('quota on an older resumed plan prevents calls for all other logical plans that day', async () => {
    const calls = [];
    const saved = [];
    const summary = await runRefreshBatches(
        {},
        {
            ...defaults,
            prepare: async (_, plan) => saved.push(plan.scheduledDate),
            pending: async () => [MONDAY],
            refresh: async (_, options) => {
                calls.push(options.day);
                return result({ quotaStopped: true, remainingCount: 8 });
            }
        }
    );
    assert.deepEqual(calls, ['monday']);
    assert.deepEqual(saved, [TUESDAY.scheduledDate]);
    assert.equal(summary.status, 'QUOTA_STOPPED');
    assert.equal(summary.plans[0].remainingCount, 8);
});

test('execution budget preserves unfinished progress instead of reporting completion', async () => {
    const summary = await runRefreshBatches(
        {},
        {
            ...defaults,
            maxBatches: 1,
            refresh: async () => result({ hasMore: true, remainingCount: 7 })
        }
    );
    assert.equal(summary.status, 'PARTIAL');
    assert.equal(summary.reason, 'execution_budget_reached');
    assert.equal(summary.batchCount, 1);
    assert.equal(summary.plans[0].remainingCount, 7);
});

test('time budget stops before starting another batch', async () => {
    let time = 0;
    let calls = 0;
    const summary = await runRefreshBatches(
        {},
        {
            ...defaults,
            maxDurationMs: 100,
            elapsed: () => time,
            refresh: async () => {
                calls++;
                time = 100;
                return result({ hasMore: true, remainingCount: 1 });
            }
        }
    );
    assert.equal(calls, 1);
    assert.equal(summary.status, 'PARTIAL');
});

test('a blocked batch does not spin or falsely report completion', async () => {
    let calls = 0;
    const summary = await runRefreshBatches(
        {},
        {
            ...defaults,
            refresh: async () => {
                calls++;
                return result({
                    processedCount: 0,
                    updatedCount: 0,
                    requestCount: 0,
                    hasMore: true
                });
            }
        }
    );
    assert.equal(calls, 1);
    assert.equal(summary.reason, 'batch_made_no_progress');
});

test('a crash retains previous completed batch counters and hides provider details', async () => {
    let calls = 0;
    const summary = await runRefreshBatches(
        {},
        {
            ...defaults,
            refresh: async () => {
                if (++calls === 2) throw new Error('mongodb://secret:password@host/database');
                return result({ hasMore: true, remainingCount: 1 });
            }
        }
    );
    assert.equal(summary.status, 'ERROR');
    assert.equal(summary.requestCount, 1);
    assert.equal(summary.reason, 'registered_refresh_failed');
    assert.ok(!JSON.stringify(summary).includes('password'));
});

test('dry run does not load or drain persisted backlog', async () => {
    let calls = 0;
    const summary = await runRefreshBatches(
        {},
        {
            ...defaults,
            apply: false,
            prepare: async () => assert.fail('dry run must not persist a plan'),
            pending: async () => assert.fail('dry run must not load previous plans'),
            refresh: async (_, options) => {
                calls++;
                assert.equal(options.apply, false);
                return result({ hasMore: true, requestCount: 0 });
            }
        }
    );
    assert.equal(calls, 1);
    assert.equal(summary.status, 'DRY_RUN');
});

test('crossing midnight during drain keeps the original region and date', async () => {
    let calls = 0;
    let currentTime = new Date('2026-12-01T14:59:59Z');
    await runRefreshBatches(
        {},
        {
            ...defaults,
            clock: () => currentTime,
            refresh: async (_, options) => {
                assert.equal(options.day, 'tuesday');
                assert.equal(options.scheduledDate, '2026-12-01');
                calls++;
                currentTime = new Date('2026-12-01T15:00:02Z');
                return result({ hasMore: calls === 1 });
            }
        }
    );
    assert.equal(calls, 2);
});

function checkpointDatabase(plans, records) {
    const all = [...plans, ...records];
    const runs = {
        findOne: async (query) => query._id === 'hospital-registered-storage-v2'
            ? { phase: 'FINAL', collection: 'hospitals' }
            : all.find((row) => row._id === query._id) ?? null,
        find: (query) => {
            const cursor = {
                project: () => cursor,
                toArray: async () => all.filter((row) => query._id.$in.includes(row._id))
            };
            return cursor;
        },
        createIndex: async () => 'existing-index',
        updateOne: async () => ({ matchedCount: 1, modifiedCount: 1 })
    };
    return { collection: (name) => name === 'hospitalImportRuns' ? runs : { findOne: async () => null } };
}

test('persisted failures remain partial through a no-op weekday rerun and history reconciliation', async () => {
    const record = {
        _id: 'failed-hospital',
        initialDate: MONDAY.scheduledDate,
        status: 'FAILED',
        requests: { initial_1: { pageNo: 1, status: 'FAILED' } }
    };
    const dayRun = {
        _id: `registered-basic-refresh-run:${MONDAY.scheduledDate}`,
        ...MONDAY,
        targetIds: [record._id],
        status: 'COMPLETE'
    };
    const db = checkpointDatabase([dayRun], [record]);
    const summary = await runRefreshBatches(db, {
        ...defaults,
        ...MONDAY,
        inspect: inspectRefreshPlans,
        refresh: (db, options) => refreshRegisteredHospitals(db, {
            ...options,
            fetchPage: async () => assert.fail('weekday rerun must wait for Sunday')
        })
    });
    assert.equal(summary.status, 'PARTIAL');
    assert.equal(summary.failedCount, 0, 'failure counters describe this invocation only');
    assert.equal(summary.requestCount, 0);
    assert.equal(summary.unresolvedCount, 1);
    assert.equal(summary.pendingRetryCount, 1);
    const progress = refreshProgressFields(summary, clock());
    assert.equal(progress.status, 'PARTIAL');
    assert.equal(progress.reason, 'hospital_failures_pending');
    const history = reconcileRefreshHistory({
        ...progress,
        runId: '12345',
        attempt: 2,
        event: 'workflow_dispatch',
        startedAt: clock(),
        scheduledDate: MONDAY.scheduledDate
    }, {
        id: 12345,
        run_attempt: 2,
        event: 'workflow_dispatch',
        run_started_at: clock().toISOString(),
        conclusion: 'failure'
    }, [], clock());
    assert.equal(history.status, 'PARTIAL');
    assert.equal(history.unresolvedCount, 1);
    assert.equal(history.pendingRetryCount, 1);
});

test('checkpoint state deduplicates overlapping weekday/Sunday targets and handles old/missing records', async () => {
    const plans = [MONDAY, { day: 'sunday', scheduledDate: '2026-12-06' }];
    const saved = plans.map((plan) => ({
        _id: `registered-basic-refresh-run:${plan.scheduledDate}`,
        ...plan,
        targetIds: ['failed', 'exhausted', 'missing', 'updated', 'skipped', 'legacy']
    }));
    const db = checkpointDatabase(saved, [
        { _id: 'failed', status: 'FAILED', requests: { initial_1: { status: 'CLAIMED' } } },
        { _id: 'exhausted', status: 'EXHAUSTED', requests: { initial_1: { status: 'FAILED' } } },
        { _id: 'updated', status: 'UPDATED' },
        { _id: 'skipped', status: 'SKIPPED' },
        { _id: 'legacy', status: 'FAILED' }
    ]);
    const state = await inspectRefreshPlans(db, plans);
    assert.equal(state.unresolvedCount, 4);
    assert.equal(state.pendingRetryCount, 1);
    assert.deepEqual(state.plans.map((plan) => plan.unresolvedCount), [4, 4]);
    assert.equal((await inspectRefreshPlans(db, [TUESDAY])).unresolvedCount, null);
});

test('repeated batches replace persisted plan state rather than accumulating it', async () => {
    let calls = 0;
    const summary = await runRefreshBatches({}, {
        ...defaults,
        refresh: async () => result({ hasMore: ++calls < 3 }),
        inspect: async (_, plans) => ({
            unresolvedCount: 2,
            pendingRetryCount: 1,
            plans: plans.map((plan) => ({ ...plan, unresolvedCount: 2, pendingRetryCount: 1 }))
        })
    });
    assert.equal(summary.batchCount, 3);
    assert.equal(summary.requestCount, 3);
    assert.equal(summary.unresolvedCount, 2);
    assert.equal(summary.pendingRetryCount, 1);
    assert.equal(summary.plans[0].unresolvedCount, 2);
    assert.equal(summary.status, 'PARTIAL');
});
