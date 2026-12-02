import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
    PLANS,
    selectPlan,
    refreshWorkflowRepository,
    requireRefreshRun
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

test('each UTC16 trigger selects the same original KST01 weekday and exact old regional allocation', () => {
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
        const at = new Date(Date.parse('2026-11-29T16:00:00Z') + index * 86_400_000).toISOString();
        const plan = selectPlan('schedule', { schedule: `0 16 * * ${index}` }, at);
        assert.equal(plan.day, days[index]);
        assert.equal(plan.weekStartKst, '2026-11-30');
        assert.deepEqual(plan.regions, expected[index]);
        assert.equal(plan.mode, index === 6 ? 'retry' : 'refresh');
    }
    const regions = expected.flat();
    assert.equal(regions.length, 17);
    assert.equal(new Set(regions).size, 17);
});

test('delayed same-day schedules keep their day and stale cross-day contexts fail instead of moving regions', () => {
    const event = { schedule: '0 16 * * 0' };
    assert.equal(selectPlan('schedule', event, '2026-11-30T14:59:00Z').scheduledDate, '2026-11-30');
    assert.throws(() => selectPlan('schedule', event, '2026-11-30T15:01:00Z'), /day_mismatch/);
    assert.throws(
        () => selectPlan('schedule', { schedule: '0 15 * * 0' }, '2026-11-29T16:00:00Z'),
        /invalid_refresh_day/
    );
});

test('manual selection uses the original run date and Sunday cannot run a fresh weekday batch', () => {
    const at = '2026-12-05T16:00:00Z';
    assert.deepEqual(
        selectPlan('workflow_dispatch', { inputs: { day: 'today' } }, at),
        selectPlan('workflow_dispatch', { inputs: { day: 'sunday' } }, at)
    );
    assert.equal(selectPlan('workflow_dispatch', { inputs: { day: 'today' } }, at).mode, 'retry');
    assert.throws(
        () => selectPlan('workflow_dispatch', { inputs: { day: 'monday' } }, at),
        /day_mismatch/
    );
    for (const day of ['all', '../sunday', '', null]) {
        assert.throws(
            () => selectPlan('workflow_dispatch', { inputs: { day } }, at),
            /invalid_refresh_day/
        );
    }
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
    for (const at of [undefined, '', '2026-11-30', 'not-a-date', '2026-13-30T16:00:00Z']) {
        assert.throws(
            () => selectPlan('schedule', { schedule: '0 16 * * 0' }, at),
            /invalid_refresh_run_time/
        );
    }
});

test('workflow only schedules registered refresh at 01KST and never invokes retired nationwide sync', async () => {
    const workflow = await readFile(
        new URL('../../.github/workflows/hospital-catalog-sync.yml', import.meta.url),
        'utf8'
    );
    const crons = [...workflow.matchAll(/cron: '([^']+)'/g)].map((match) => match[1]);
    assert.deepEqual(
        crons,
        Array.from({ length: 7 }, (_, index) => `0 16 * * ${index}`)
    );
    assert.match(workflow, /refresh-registered-hospitals\.mjs/);
    assert.doesNotMatch(workflow, /(?:run|collect|sync)-hospital-catalog\.(?:py|mjs)/);
    assert.doesNotMatch(workflow, /^  (?:push|pull_request):/m);
    assert.match(workflow, /github\.repository_id == '1465066975'/);
    assert.doesNotMatch(workflow, /github\.repository ==/);
});
