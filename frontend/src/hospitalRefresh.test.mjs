import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    latestAppliedRefresh,
    orderedRefreshRecords,
    refreshCount,
    refreshNeedsPolling,
    refreshReason,
    refreshRegions,
    refreshRunUrl,
    refreshStatus,
    refreshTimestamp
} from './hospitalRefresh.ts';

test('unknown historical counts stay distinct from confirmed zero', () => {
    assert.equal(refreshCount(null), '미확인');
    assert.equal(refreshCount(undefined), '미확인');
    assert.equal(refreshCount(Number.NaN), '미확인');
    assert.equal(refreshCount(-1), '미확인');
    assert.equal(refreshCount(0), '0');
    assert.equal(refreshCount(1234), '1,234');
});

test('run timestamps consistently show KST across the UTC date boundary', () => {
    const label = refreshTimestamp('2026-12-04T16:05:00Z');
    assert.match(label, /12\. 05\./);
    assert.match(label, /01:05/);
    assert.equal(refreshTimestamp(null), '미확인');
    assert.equal(refreshTimestamp('not a time'), '미확인');
});

test('day summary preserves the newest applied run even when a later dry run exists', () => {
    const applied = {
        id: 'real',
        status: 'COMPLETED',
        apply: true,
        scheduledTime: '01:00',
        startedAt: '2026-12-04T16:00:00Z',
        attempt: 1
    };
    const dry = {
        id: 'dry',
        status: 'DRY_RUN',
        apply: false,
        scheduledTime: '00:00',
        startedAt: '2026-12-05T15:00:00Z',
        attempt: 1
    };
    const old = { ...applied, id: 'old', startedAt: '2026-12-04T15:00:00Z' };
    const records = [old, applied, dry];
    assert.equal(latestAppliedRefresh(records), applied);
    assert.equal(latestAppliedRefresh(records).scheduledTime, '01:00');
    assert.deepEqual(
        orderedRefreshRecords(records).map((item) => item.id),
        ['dry', 'real', 'old']
    );
    assert.deepEqual(
        records.map((item) => item.id),
        ['old', 'real', 'dry']
    );
    assert.equal(latestAppliedRefresh([dry]), dry);
    assert.equal(latestAppliedRefresh([]), undefined);
    const evening = { ...applied, id: 'evening', scheduledTime: '18:00' };
    assert.equal(latestAppliedRefresh([evening]).scheduledTime, '18:00');
    const fractional = { ...applied, id: 'fractional', startedAt: '2026-12-04T16:00:00.123Z' };
    const offset = { ...applied, id: 'offset', startedAt: '2026-12-05T00:59:59+09:00' };
    assert.deepEqual(
        orderedRefreshRecords([offset, applied, fractional]).map((item) => item.id),
        ['fractional', 'real', 'offset']
    );
});

test('loaded history keeps polling for scheduled runs, manual reruns and the next KST date', () => {
    assert.equal(refreshNeedsPolling([{ status: 'WAITING', records: [] }]), true);
    assert.equal(
        refreshNeedsPolling([{ status: 'COMPLETED', records: [{ status: 'RUNNING' }] }]),
        true
    );
    assert.equal(
        refreshNeedsPolling([
            { status: 'COMPLETED', records: [{ status: 'COMPLETED' }, { status: 'DRY_RUN' }] }
        ]),
        true
    );
    assert.equal(
        refreshNeedsPolling([{ status: 'DRY_RUN', records: [{ status: 'DRY_RUN' }] }]),
        true
    );
    assert.equal(refreshNeedsPolling([{ status: 'NO_RECORD', records: [] }]), true);
    assert.equal(refreshNeedsPolling([]), false);
});

test('Sunday retry runs are distinguished from unknown target regions', () => {
    assert.equal(refreshRegions([], 'sunday'), '실패 요청 재시도');
    assert.equal(refreshRegions([], '일'), '실패 요청 재시도');
    assert.equal(refreshRegions([], null), '대상 지역 미확인');
    assert.equal(refreshRegions(['서울', '경기'], 'monday'), '서울 · 경기');
});

test('run links allow GitHub Actions pages without credentials, arbitrary destinations or queries', () => {
    assert.equal(
        refreshRunUrl('https://github.com/medipick-dev/MediPick/actions/runs/123?secret=omit'),
        'https://github.com/medipick-dev/MediPick/actions/runs/123'
    );
    assert.equal(
        refreshRunUrl('https://github.com/medipick-dev/MediPick/actions/runs/123/attempts/2'),
        'https://github.com/medipick-dev/MediPick/actions/runs/123/attempts/2'
    );
    for (const url of [
        null,
        'javascript:alert(1)',
        'https://evil.test/team/repo/actions/runs/123',
        'https://github.com.evil.test/team/repo/actions/runs/123',
        'https://token@github.com/team/repo/actions/runs/123',
        'http://github.com/team/repo/actions/runs/123',
        'https://github.com/team/repo/blob/main/secret',
        'https://github.com/team/repo/actions/runs/abc',
        'https://github.com/other-team/MediPick/actions/runs/123'
    ])
        assert.equal(refreshRunUrl(url), null, String(url));
});

test('human status and reasons never expose unknown error text', () => {
    assert.equal(refreshStatus('QUOTA_STOPPED').label, '호출 한도로 중단');
    assert.equal(refreshStatus('UNRECOGNIZED').label, '상태 미확인');
    assert.match(
        refreshReason({ status: 'PARTIAL', apply: true, reason: 'hospital_failures_pending' }),
        /이전 실행.*일요일/
    );
    assert.match(
        refreshReason({ status: 'COMPLETED', apply: false, reason: null }),
        /반영하지 않았어요/
    );
    assert.match(
        refreshReason({ status: 'FAILED', apply: true, reason: 'refresh_plan_failed' }),
        /일정을 준비/
    );
    assert.match(
        refreshReason({ status: 'FAILED', apply: true, reason: 'plan_selection_failed' }),
        /대상을 선택/
    );
    assert.equal(
        refreshReason({
            status: 'FAILED',
            apply: true,
            reason: 'mongodb://sensitive-example'
        }).includes('mongodb'),
        false
    );
});
