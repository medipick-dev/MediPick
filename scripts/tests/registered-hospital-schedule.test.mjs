import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
    PLANS,
    selectPlan,
    validateScheduledDate,
    refreshWorkflowRepository,
    requireRefreshRun,
    fetchRefreshRun,
    safePlanFailure
} from '../registered-hospital-schedule.mjs';
import { REPOSITORY_ID } from '../github-repository.mjs';

test('renamed registered refresh keeps original-run checks and rejects different repository identities', () => {
    const env = {
        GITHUB_REPOSITORY: 'medipick-dev/MediPick',
        GITHUB_REPOSITORY_ID: REPOSITORY_ID,
        GITHUB_REF: 'refs/heads/main',
        GITHUB_RUN_ID: '123',
        GITHUB_SHA: 'a'.repeat(40),
        GITHUB_EVENT_NAME: 'schedule',
        GITHUB_TOKEN: 'unit-test-only'
    };
    const run = {
        id: 123,
        head_branch: 'main',
        head_sha: env.GITHUB_SHA,
        event: 'schedule',
        head_repository: {
            id: Number(REPOSITORY_ID),
            full_name: 'medipick-dev/hospital-reservation'
        }
    };
    for (const name of ['medipick-dev/MediPick', 'medipick-dev/MediPick-renamed-again']) {
        assert.equal(refreshWorkflowRepository({ ...env, GITHUB_REPOSITORY: name }), name);
        assert.doesNotThrow(() => requireRefreshRun({ ...env, GITHUB_REPOSITORY: name }, run));
    }
    for (const override of [
        { GITHUB_REPOSITORY_ID: undefined },
        { GITHUB_REPOSITORY_ID: '999' },
        { GITHUB_REPOSITORY: 'owner/..' },
        { GITHUB_REF: 'refs/heads/develop' },
        { GITHUB_RUN_ID: 'bad' },
        { GITHUB_TOKEN: '' }
    ]) {
        assert.throws(() => refreshWorkflowRepository({ ...env, ...override }));
    }
    for (const override of [
        { id: 124 },
        { head_sha: 'b'.repeat(40) },
        { event: 'push' },
        { head_branch: 'develop' },
        { head_repository: { id: 999, full_name: env.GITHUB_REPOSITORY } },
        { head_repository: { full_name: env.GITHUB_REPOSITORY } }
    ]) {
        assert.throws(() => requireRefreshRun(env, { ...run, ...override }), /metadata_mismatch/);
    }
});

test('each preceding-day UTC15 trigger selects KST midnight and preserves the regional allocation', () => {
    const expected = [
        ['110000'],
        ['310000'],
        ['210000', '360000', '380000'],
        ['230000', '220000', '370000'],
        ['350000', '340000', '250000'],
        ['330000', '320000', '260000', '390000', '410000', '240000'],
        []
    ];
    const days = Object.keys(PLANS);
    for (let index = 0; index < 7; index++) {
        const at = new Date(Date.parse('2026-11-29T15:00:00Z') + index * 86_400_000).toISOString();
        const plan = selectPlan('schedule', { schedule: `0 15 * * ${index}` }, at);
        assert.equal(plan.day, days[index]);
        assert.equal(
            plan.scheduledDate,
            new Date(Date.parse(at) + 9 * 3_600_000).toISOString().slice(0, 10)
        );
        assert.equal(plan.weekStartKst, '2026-11-30');
        assert.deepEqual(plan.regions, expected[index]);
        assert.equal(plan.mode, index === 6 ? 'retry' : 'refresh');
        assert.equal(plan.scheduledAt, at);
        assert.equal(plan.hourKst, 0);
    }
    const regions = expected.flat();
    assert.equal(regions.length, 17);
    assert.equal(new Set(regions).size, 17);
});

test('delayed runs keep the original weekday, date and retry week after KST midnight', () => {
    const event = { schedule: '0 15 * * 0' };
    for (const at of ['2026-11-29T15:01:00Z', '2026-11-30T15:01:00Z', '2026-12-02T10:00:00Z']) {
        const plan = selectPlan('schedule', event, at);
        assert.equal(plan.day, 'monday');
        assert.equal(plan.scheduledDate, '2026-11-30');
        assert.equal(plan.weekStartKst, '2026-11-30');
        assert.equal(plan.scheduledAt, '2026-11-29T15:00:00.000Z');
        assert.deepEqual(plan.regions, ['110000']);
    }
    const sunday = selectPlan('schedule', { schedule: '0 15 * * 6' }, '2026-12-06T15:01:00Z');
    assert.equal(sunday.day, 'sunday');
    assert.equal(sunday.scheduledDate, '2026-12-06');
    assert.equal(sunday.weekStartKst, '2026-11-30');
    assert.equal(sunday.mode, 'retry');
    assert.equal(sunday.scheduledAt, '2026-12-05T15:00:00.000Z');
    assert.throws(
        () => selectPlan('schedule', { schedule: '0 14 * * 0' }, '2026-11-29T16:00:00Z'),
        /invalid_refresh_day/
    );
});

test('legacy queued 01KST and 18KST events retain their original date and retry week', () => {
    for (const [index, day] of Object.keys(PLANS).entries()) {
        const date = new Date(Date.parse('2026-11-30T00:00:00Z') + index * 86_400_000)
            .toISOString().slice(0, 10);
        const delayed = `${date}T15:01:00Z`;
        for (const [cron, hourKst] of [
            [`0 16 * * ${index}`, 1],
            [`0 9 * * ${(index + 1) % 7}`, 18]
        ]) {
            const plan = selectPlan('schedule', { schedule: cron }, delayed);
            assert.equal(plan.day, day);
            assert.equal(plan.scheduledDate, date);
            assert.equal(plan.weekStartKst, '2026-11-30');
            assert.equal(
                plan.scheduledAt,
                new Date(`${date}T${String(hourKst).padStart(2, '0')}:00:00+09:00`).toISOString()
            );
            assert.equal(plan.hourKst, hourKst);
            assert.equal(plan.mode, day === 'sunday' ? 'retry' : 'refresh');
        }
    }
});

test('manual today switches regional day exactly at KST midnight and explicit weekdays keep their due date', () => {
    const before = selectPlan(
        'workflow_dispatch',
        { inputs: { day: 'today' } },
        '2026-12-05T14:59:59Z'
    );
    assert.equal(before.day, 'saturday');
    assert.equal(before.scheduledDate, '2026-12-05');
    const after = selectPlan(
        'workflow_dispatch',
        { inputs: { day: 'today' } },
        '2026-12-05T15:00:00Z'
    );
    assert.equal(after.day, 'sunday');
    assert.equal(after.scheduledDate, '2026-12-06');
    assert.equal(after.scheduledAt, '2026-12-05T15:00:00.000Z');
    assert.equal(after.hourKst, 0);
    assert.equal(after.mode, 'retry');
    const monday = selectPlan(
        'workflow_dispatch',
        { inputs: { day: 'monday' } },
        '2026-12-06T10:00:00Z'
    );
    assert.equal(monday.scheduledDate, '2026-11-30');
    assert.deepEqual(monday.regions, ['110000']);
    for (const day of ['all', '../sunday', '', null]) {
        assert.throws(
            () => selectPlan('workflow_dispatch', { inputs: { day } }, '2026-12-06T10:00:00Z'),
            /invalid_refresh_day/
        );
    }
});

test('explicit manual dates resume only the named due batch and reject future or stale dates', () => {
    const at = '2026-12-04T10:00:00Z';
    const plan = selectPlan(
        'workflow_dispatch',
        {
            inputs: { day: 'thursday', scheduled_date: '2026-12-03' }
        },
        at
    );
    assert.equal(plan.day, 'thursday');
    assert.equal(plan.scheduledDate, '2026-12-03');
    assert.equal(plan.weekStartKst, '2026-11-30');
    assert.deepEqual(
        selectPlan(
            'workflow_dispatch',
            {
                inputs: { day: 'today', scheduled_date: '2026-12-03' }
            },
            at
        ),
        plan
    );
    for (const [day, scheduled_date, expected] of [
        ['friday', '2026-12-03', /day_date_mismatch/],
        ['friday', '2026-11-27', /stale_refresh_date/],
        ['saturday', '2026-12-05', /future_refresh_date/],
        ['monday', '2026-02-30', /invalid_refresh_date/],
        ['friday', '../2026-12-04', /invalid_refresh_date/]
    ]) {
        assert.throws(
            () =>
                selectPlan(
                    'workflow_dispatch',
                    {
                        inputs: { day, scheduled_date }
                    },
                    at
                ),
            expected
        );
    }
    assert.throws(
        () =>
            selectPlan(
                'workflow_dispatch',
                {
                    inputs: { day: 'friday', scheduled_date: '2026-12-04' }
                },
                '2026-12-03T14:59:59Z'
            ),
        /future_refresh_date/
    );
    const due = selectPlan(
        'workflow_dispatch',
        { inputs: { day: 'friday', scheduled_date: '2026-12-04' } },
        '2026-12-03T15:00:00Z'
    );
    assert.equal(due.scheduledAt, '2026-12-03T15:00:00.000Z');
});

test('midnight Sunday retry stays in the prior Monday week and Monday starts a new week', () => {
    const sunday = selectPlan('schedule', { schedule: '0 15 * * 6' }, '2027-01-02T15:00:00Z');
    assert.equal(sunday.scheduledDate, '2027-01-03');
    assert.equal(sunday.weekStartKst, '2026-12-28');
    assert.equal(sunday.mode, 'retry');
    const monday = selectPlan(
        'workflow_dispatch',
        { inputs: { day: 'today' } },
        '2027-01-03T15:00:00Z'
    );
    assert.equal(monday.day, 'monday');
    assert.equal(monday.scheduledDate, '2027-01-04');
    assert.equal(monday.weekStartKst, '2027-01-04');
    assert.equal(monday.mode, 'refresh');
});

test('the shared worker date guard accepts midnight continuation without changing its week', () => {
    assert.deepEqual(
        validateScheduledDate('sunday', '2026-12-06', new Date('2026-12-06T16:00:00Z')),
        {
            day: 'sunday',
            scheduledDate: '2026-12-06',
            weekStartKst: '2026-11-30'
        }
    );
    assert.equal(
        validateScheduledDate('friday', '2026-12-04', new Date('2026-12-03T16:00:00Z')).day,
        'friday'
    );
    assert.throws(
        () => validateScheduledDate('friday', '2026-12-04', new Date('2026-12-10T15:00:00Z')),
        /stale_refresh_date/
    );
    assert.throws(
        () => validateScheduledDate('friday', '2026-12-04', new Date('2026-12-03T14:59:59Z')),
        /future_refresh_date/
    );
});

test('invalid events and missing or malformed original timestamps never select a writable plan', () => {
    assert.throws(
        () => selectPlan('push', {}, '2026-11-29T16:00:00Z'),
        /unsupported_refresh_event/
    );
    assert.throws(
        () => selectPlan('schedule', null, '2026-11-29T16:00:00Z'),
        /invalid_refresh_event/
    );
    for (const at of [
        undefined,
        '',
        '2026-11-30',
        'not-a-date',
        '2026-13-30T16:00:00Z',
        '2026-02-30T16:00:00Z'
    ]) {
        assert.throws(
            () => selectPlan('schedule', { schedule: '0 16 * * 0' }, at),
            /invalid_refresh_run_time/
        );
    }
});

function metadataFixture() {
    const env = {
        GITHUB_REPOSITORY: 'medipick-dev/MediPick',
        GITHUB_REPOSITORY_ID: REPOSITORY_ID,
        GITHUB_REF: 'refs/heads/main',
        GITHUB_RUN_ID: '123',
        GITHUB_SHA: 'a'.repeat(40),
        GITHUB_EVENT_NAME: 'schedule',
        GITHUB_TOKEN: 'unit-test-only'
    };
    const run = {
        id: 123,
        head_branch: 'main',
        head_sha: env.GITHUB_SHA,
        event: 'schedule',
        head_repository: { id: Number(REPOSITORY_ID) },
        created_at: '2026-12-04T09:00:00Z'
    };
    return { env, run };
}

test('metadata GET retries transient network and server failures with a strict three-attempt limit', async () => {
    const { env, run } = metadataFixture();
    const waits = [];
    let calls = 0;
    assert.deepEqual(
        await fetchRefreshRun(env, {
            fetchImpl: async () => {
                calls++;
                if (calls === 1) throw new Error('https://secret.example?token=never-print');
                if (calls === 2) return { ok: false, status: 503 };
                return { ok: true, json: async () => run };
            },
            sleep: async (ms) => waits.push(ms)
        }),
        run
    );
    assert.equal(calls, 3);
    assert.deepEqual(waits, [1000, 2000]);
    calls = 0;
    await assert.rejects(
        fetchRefreshRun(env, {
            fetchImpl: async () => {
                calls++;
                return { ok: false, status: 429 };
            },
            sleep: async () => {}
        }),
        /metadata_unavailable/
    );
    assert.equal(calls, 3);
});

test('metadata permission and identity errors are not retried or weakened', async () => {
    const { env, run } = metadataFixture();
    for (const response of [
        { ok: false, status: 403 },
        { ok: true, json: async () => ({ ...run, head_sha: 'b'.repeat(40) }) },
        {
            ok: true,
            json: async () => {
                throw new Error('secret response');
            }
        }
    ]) {
        let calls = 0;
        await assert.rejects(
            fetchRefreshRun(env, {
                fetchImpl: async () => {
                    calls++;
                    return response;
                },
                sleep: async () => assert.fail('must not retry')
            }),
            /metadata_(?:unavailable|mismatch|invalid)/
        );
        assert.equal(calls, 1);
    }
});

test('selection diagnostics expose safe codes and context without leaking raw failures or inputs', () => {
    const error = new Error('refresh_run_metadata_unavailable');
    error.httpStatus = 503;
    assert.deepEqual(
        safePlanFailure(error, {
            eventName: 'schedule',
            schedule: '0 9 * * 5',
            runCreatedAt: '2026-12-04T09:00:00Z'
        }),
        {
            event: 'registered_hospital_refresh_plan_failed',
            reason: 'refresh_run_metadata_unavailable',
            event_name: 'schedule',
            cron: '0 9 * * 5',
            run_created_at: '2026-12-04T09:00:00Z',
            http_status: 503
        }
    );
    assert.deepEqual(
        safePlanFailure(new Error('https://secret.example?token=secret'), {
            eventName: 'secret',
            schedule: 'secret',
            runCreatedAt: 'secret',
            token: 'secret'
        }),
        {
            event: 'registered_hospital_refresh_plan_failed',
            reason: 'refresh_plan_failed'
        }
    );
});

test('workflow only schedules registered refresh at midnight KST and never invokes retired nationwide sync', async () => {
    const workflow = await readFile(
        new URL('../../.github/workflows/hospital-catalog-sync.yml', import.meta.url),
        'utf8'
    );
    const crons = [...workflow.matchAll(/cron: '([^']+)'/g)].map((match) => match[1]);
    assert.deepEqual(
        crons,
        Array.from({ length: 7 }, (_, index) => `0 15 * * ${index}`)
    );
    assert.match(workflow, /run-registered-hospital-refresh\.mjs/);
    assert.match(workflow, /--batch-size 50/);
    assert.match(workflow, /scheduled_date:/);
    assert.match(workflow, /00:00 KST/);
    assert.doesNotMatch(workflow, /18:00 KST/);
    assert.doesNotMatch(workflow, /(?:run|collect|sync)-hospital-catalog\.(?:py|mjs)/);
    assert.doesNotMatch(workflow, /^  (?:push|pull_request):/m);
    assert.match(workflow, /github\.repository_id == '1465066975'/);
    assert.doesNotMatch(workflow, /github\.repository ==/);
});
