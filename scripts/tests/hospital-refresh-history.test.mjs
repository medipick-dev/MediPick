import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import {
    historyIdentity,
    historyScheduledTime,
    normalizeRefreshHistory,
    refreshProgressFields,
    reconcileRefreshHistory,
    requireHistoryRun
} from '../hospital-refresh-history.mjs';

const NOW = new Date('2026-12-05T09:30:00Z');
const INPUT = {
    runId: '12345',
    runNumber: 16,
    attempt: 1,
    event: 'schedule',
    status: 'RUNNING',
    startedAt: new Date('2026-12-05T09:01:00Z'),
    scheduledDate: '2026-12-05',
    scheduledTime: '18:00',
    day: 'saturday',
    regions: ['330000', '320000', '260000', '390000', '410000', '240000'],
    apply: true,
    stage: 'PLAN'
};
const ENV = {
    GITHUB_REPOSITORY: 'medipick-dev/MediPick',
    GITHUB_REPOSITORY_ID: '1465066975',
    GITHUB_REF: 'refs/heads/main',
    GITHUB_RUN_ID: '12345',
    GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'schedule'
};
const RUN = {
    id: 12345,
    run_number: 16,
    run_attempt: 1,
    event: 'schedule',
    run_started_at: '2026-12-05T09:01:00Z',
    updated_at: '2026-12-05T09:30:00Z',
    repository: { id: 1465066975 },
    head_repository: { id: 1465066975 },
    head_branch: 'main',
    path: '.github/workflows/hospital-catalog-sync.yml',
    status: 'completed',
    conclusion: 'success'
};
const PLAN_STEP = 'Select original KST run date and weekday group';
const REFRESH_STEP = 'Resume registered hospital refresh in batches of 50 requests';
const jobs = (...steps) => [
    {
        name: 'Refresh registered hospital basics',
        completed_at: RUN.updated_at,
        steps: steps.map(([name, conclusion]) => ({ name, conclusion }))
    }
];

test('current midnight runs and queued legacy runs retain their actual scheduled time', () => {
    for (let day = 0; day < 7; day++) {
        assert.equal(historyScheduledTime('schedule', { schedule: `0 15 * * ${day}` }), '00:00');
        assert.equal(historyScheduledTime('schedule', { schedule: `0 16 * * ${day}` }), '01:00');
        assert.equal(historyScheduledTime('schedule', { schedule: `0 9 * * ${day}` }), '18:00');
    }
    assert.equal(historyScheduledTime('workflow_dispatch', { inputs: { day: 'today' } }), '00:00');
    assert.equal(historyScheduledTime('workflow_dispatch', { schedule: '0 9 * * 6' }), '00:00');
    for (const scheduledTime of ['00:00', '01:00', '18:00']) {
        const previous = normalizeRefreshHistory({ ...INPUT, scheduledTime }, NOW);
        assert.equal(previous.scheduledTime, scheduledTime);
        const reconciled = reconcileRefreshHistory(previous, RUN, jobs([REFRESH_STEP, 'success']), NOW);
        assert.equal(reconciled.scheduledTime, scheduledTime);
    }
    const current = normalizeRefreshHistory({ ...INPUT, scheduledTime: undefined }, NOW);
    assert.equal(current.scheduledTime, '00:00');
});

test('normalization selects compact fields, BSON dates, exact KST expiry and trusted URL', () => {
    const value = normalizeRefreshHistory(
        {
            ...INPUT,
            targets: ['hospital-secret'],
            queries: [{ serviceKey: 'api-secret' }],
            apiFields: { ykiho: 'provider-secret' },
            reason: 'mongodb://secret@host/db',
            runUrl: 'https://evil.invalid/',
            regions: ['330000', '330000', 'secret'],
            updatedCount: -1,
            requestCount: Infinity
        },
        NOW
    );
    assert.equal(value._id, 'github:12345:1');
    assert.equal(value.expiresAt.toISOString(), '2026-12-11T15:00:00.000Z');
    assert.equal(
        value.runUrl,
        'https://github.com/medipick-dev/MediPick/actions/runs/12345/attempts/1'
    );
    assert.deepEqual(value.regions, ['330000']);
    assert.equal(value.reason, null);
    assert.equal(value.updatedCount, null);
    assert.equal(value.requestCount, null);
    assert.equal(value.completedAt, null);
    assert.ok(value.startedAt instanceof Date);
    assert.ok(value.updatedAt instanceof Date);
    assert.ok(value.expiresAt instanceof Date);
    assert.doesNotMatch(JSON.stringify(value), /secret|targets|queries|apiFields/);
    assert.ok(Buffer.byteLength(JSON.stringify(value)) < 1500);
});

test('before planning, the actual start KST day and unknown counters are preserved', () => {
    const value = normalizeRefreshHistory(
        {
            ...INPUT,
            scheduledDate: null,
            startedAt: '2026-12-04T15:01:00Z',
            scheduledTime: '01:00',
            day: null,
            regions: [],
            apply: null
        },
        NOW
    );
    assert.equal(value.displayDate, '2026-12-05');
    assert.equal(value.scheduledDate, null);
    assert.equal(value.scheduledTime, '01:00');
    assert.equal(value.targetCount, null);
    assert.equal(value.apply, null);
    const selected = normalizeRefreshHistory({ ...value, scheduledDate: '2026-12-04' }, NOW);
    assert.equal(selected.displayDate, '2026-12-04');
    assert.equal(selected.expiresAt.toISOString(), '2026-12-10T15:00:00.000Z');
});

test('cumulative progress aggregates each logical plan once and leaves unseen totals unknown', () => {
    const summary = {
        status: 'RUNNING',
        apply: true,
        updatedCount: 45,
        failedCount: 5,
        requestCount: 50,
        batchCount: 1,
        plans: [
            { day: 'monday', targetCount: 100, remainingCount: 50 },
            { day: 'tuesday', targetCount: null, remainingCount: null }
        ]
    };
    const partial = refreshProgressFields(summary, NOW);
    assert.equal(partial.targetCount, null);
    assert.equal(partial.remainingCount, null);
    assert.equal(partial.updatedCount, 45);
    assert.equal(partial.requestCount, 50);
    assert.equal(partial.completedAt, null);
    assert.deepEqual(partial.regions, ['110000', '310000']);
    summary.plans[1] = { day: 'tuesday', targetCount: 20, remainingCount: 10 };
    const all = refreshProgressFields(summary, NOW);
    assert.equal(all.targetCount, 120);
    assert.equal(all.remainingCount, 60);
});

test('completion status distinguishes failed requests, remaining work, dry runs and quota', () => {
    for (const [summary, expected] of [
        [{ status: 'COMPLETED', failedCount: 1 }, 'PARTIAL'],
        [{ status: 'COMPLETED', remainingCount: 1 }, 'PARTIAL'],
        [{ status: 'COMPLETED', failedCount: 0, remainingCount: 0, unresolvedCount: 1 }, 'PARTIAL'],
        [{ status: 'COMPLETED', pendingRetryCount: 1 }, 'PARTIAL'],
        [{ status: 'COMPLETED', failedCount: 0, remainingCount: 0 }, 'COMPLETED'],
        [{ status: 'ERROR' }, 'FAILED'],
        [{ status: 'DRY_RUN', remainingCount: 10 }, 'DRY_RUN'],
        [{ status: 'QUOTA_STOPPED' }, 'QUOTA_STOPPED']
    ]) {
        const value = refreshProgressFields(summary, NOW);
        assert.equal(value.status, expected);
        assert.equal(value.completedAt, NOW);
    }
});

test('persisted state totals stay distinct from execution counts and old records remain unknown', () => {
    const value = refreshProgressFields({
        status: 'PARTIAL',
        failedCount: 0,
        unresolvedCount: 1,
        pendingRetryCount: 1,
        plans: [
            { day: 'monday', targetCount: 1, unresolvedCount: 1, pendingRetryCount: 1 },
            { day: 'sunday', targetCount: 1, unresolvedCount: 1, pendingRetryCount: 1 }
        ]
    }, NOW);
    assert.equal(value.failedCount, 0);
    assert.equal(value.unresolvedCount, 1, 'overlapping checkpoints have already been deduplicated');
    assert.equal(value.pendingRetryCount, 1);
    const legacy = normalizeRefreshHistory({ ...INPUT, status: 'COMPLETED' }, NOW);
    assert.equal(legacy.unresolvedCount, null);
    assert.equal(legacy.pendingRetryCount, null);
});

test('selection failure is retained even when no history or runner result exists', () => {
    const value = reconcileRefreshHistory(
        null,
        { ...RUN, conclusion: 'failure' },
        jobs([PLAN_STEP, 'failure'], [REFRESH_STEP, 'skipped']),
        NOW
    );
    assert.equal(value.status, 'FAILED');
    assert.equal(value.reason, 'plan_selection_failed');
    assert.equal(value.stage, 'PLAN');
    assert.equal(value.scheduledDate, null);
    assert.equal(value.day, null);
    assert.deepEqual(value.regions, []);
    assert.equal(value.targetCount, null);
    assert.equal(value.updatedCount, 0);
    assert.equal(value.requestCount, 0);
    assert.equal(value.apply, null);
});

test('setup failure produces a dated history row without inventing a completed plan', () => {
    const value = reconcileRefreshHistory(
        null,
        { ...RUN, conclusion: 'failure' },
        jobs(
            ['Install MongoDB client', 'failure'],
            [PLAN_STEP, 'skipped'],
            [REFRESH_STEP, 'skipped']
        ),
        NOW
    );
    assert.equal(value.status, 'FAILED');
    assert.equal(value.stage, 'INSTALL');
    assert.equal(value.reason, 'workflow_setup_failed');
    assert.equal(value.displayDate, '2026-12-05');
});

test('cancellation preserves known counters and does not overwrite them with inferred zeros', () => {
    const previous = normalizeRefreshHistory(
        { ...INPUT, updatedCount: 99, requestCount: 100 },
        NOW
    );
    const value = reconcileRefreshHistory(
        previous,
        { ...RUN, conclusion: 'cancelled' },
        jobs([PLAN_STEP, 'success'], [REFRESH_STEP, 'cancelled']),
        NOW
    );
    assert.equal(value.status, 'CANCELED');
    assert.equal(value.reason, 'workflow_canceled');
    assert.equal(value.updatedCount, 99);
    assert.equal(value.requestCount, 100);
    assert.ok(value.completedAt instanceof Date);
});

test('Actions success without a persisted final summary never becomes false completion', () => {
    for (const previous of [null, normalizeRefreshHistory(INPUT, NOW)]) {
        const value = reconcileRefreshHistory(previous, RUN, jobs([REFRESH_STEP, 'success']), NOW);
        assert.equal(value.status, 'FAILED');
        assert.equal(value.reason, 'refresh_result_unavailable');
    }
});

test('a terminal partial summary retains reason and counters when its step fails intentionally', () => {
    const previous = normalizeRefreshHistory(
        {
            ...INPUT,
            status: 'PARTIAL',
            stage: 'FINISHED',
            requestCount: 50,
            reason: 'execution_budget_reached',
            completedAt: NOW
        },
        NOW
    );
    const value = reconcileRefreshHistory(
        previous,
        { ...RUN, conclusion: 'failure' },
        jobs([REFRESH_STEP, 'failure']),
        NOW
    );
    assert.equal(value.status, 'PARTIAL');
    assert.equal(value.reason, 'execution_budget_reached');
    assert.equal(value.requestCount, 50);
});

test('trusted context rejects forks, PR events, another workflow, branch and malformed attempt', () => {
    assert.equal(historyIdentity(ENV), 'github:12345:1');
    assert.equal(requireHistoryRun(ENV, RUN), RUN);
    for (const change of [
        { head_repository: { id: 99 } },
        { repository: { id: 99 } },
        { head_branch: 'feature' },
        { event: 'pull_request' },
        { path: '.github/workflows/untrusted.yml' },
        { run_attempt: 0 }
    ])
        assert.throws(() => requireHistoryRun(ENV, { ...RUN, ...change }));
    for (const change of [
        { GITHUB_REPOSITORY_ID: '99' },
        { GITHUB_REF: 'refs/heads/feature' },
        { GITHUB_EVENT_NAME: 'pull_request_target' },
        { GITHUB_RUN_ATTEMPT: 'not-a-number' }
    ])
        assert.throws(() => historyIdentity({ ...ENV, ...change }));
});

test('workflow installs and records before planning; reconciliation checks out trusted main only', async () => {
    const workflow = await readFile(
        new URL('../../.github/workflows/hospital-catalog-sync.yml', import.meta.url),
        'utf8'
    );
    assert.ok(
        workflow.indexOf('Install MongoDB client') <
            workflow.indexOf('run: node scripts/hospital-refresh-history.mjs start')
    );
    assert.ok(
        workflow.indexOf('run: node scripts/hospital-refresh-history.mjs start') <
            workflow.indexOf('id: plan')
    );
    assert.match(workflow, /REFRESH_HISTORY_ENABLED: 'true'/);
    const companion = await readFile(
        new URL('../../.github/workflows/hospital-refresh-history.yml', import.meta.url),
        'utf8'
    );
    assert.match(companion, /types: \[completed\]/);
    assert.match(companion, /ref: main/);
    assert.match(companion, /head_repository\.id == 1465066975/);
    assert.doesNotMatch(companion, /workflow_run\.event == 'schedule'/);
    assert.match(companion, /workflow_run\.event == 'workflow_dispatch'/);
    assert.doesNotMatch(companion, /download-artifact|ref:.*head_sha|pull_request_target/);
});
