import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';
import { trustedRepository, isTrustedRepository } from './github-repository.mjs';
import { PLANS, fetchRefreshRun } from './registered-hospital-schedule.mjs';

export const HISTORY_COLLECTION = 'hospitalRefreshHistory';
export const HISTORY_TTL_INDEX = 'hospital_refresh_history_ttl_v1';
const REFRESH_WORKFLOW = '.github/workflows/hospital-catalog-sync.yml';
const REPOSITORY = 'medipick-dev/MediPick';
const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;
const STATUSES = new Set([
    'RUNNING',
    'COMPLETED',
    'PARTIAL',
    'FAILED',
    'CANCELED',
    'QUOTA_STOPPED',
    'DRY_RUN'
]);
const COUNTERS = [
    'targetCount',
    'updatedCount',
    'failedCount',
    'skippedCount',
    'remainingCount',
    'unresolvedCount',
    'pendingRetryCount',
    'requestCount',
    'retryCount',
    'batchCount'
];
const STAGES = new Set(['PLAN', 'INSTALL', 'REFRESH', 'FINISHED']);
const REGION_CODES = new Set(Object.values(PLANS).flatMap((plan) => plan.regions));

function instant(value) {
    const date = value instanceof Date ? new Date(value) : new Date(value ?? NaN);
    return Number.isFinite(date.getTime()) ? date : null;
}

function calendarDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = instant(`${value}T00:00:00Z`);
    return date?.toISOString().slice(0, 10) === value ? value : null;
}

function count(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
}

export function historyScheduledTime(eventName, event) {
    if (eventName === 'schedule') {
        if (/^0 16 \* \* [0-6]$/.test(event?.schedule ?? '')) return '01:00';
        if (/^0 9 \* \* [0-6]$/.test(event?.schedule ?? '')) return '18:00';
    }
    return '00:00';
}

/** Explicitly select compact fields; never retain targets, provider data or raw errors. */
export function normalizeRefreshHistory(input, now = new Date()) {
    const runId = String(input.runId ?? '');
    if (!/^\d+$/.test(runId) || !Number.isSafeInteger(input.attempt) || input.attempt < 1)
        throw new Error('invalid_history_identity');
    if (!['schedule', 'workflow_dispatch'].includes(input.event))
        throw new Error('invalid_history_event');
    const startedAt = instant(input.startedAt);
    if (!startedAt || !instant(now)) throw new Error('invalid_history_time');
    const scheduledDate = calendarDate(input.scheduledDate);
    const displayDate =
        scheduledDate ?? new Date(startedAt.getTime() + KST_MS).toISOString().slice(0, 10);
    const status = STATUSES.has(input.status) ? input.status : 'FAILED';
    const record = {
        _id: `github:${runId}:${input.attempt}`,
        runId,
        runNumber: count(input.runNumber),
        attempt: input.attempt,
        event: input.event,
        status,
        displayDate,
        scheduledDate,
        scheduledTime: ['00:00', '01:00', '18:00'].includes(input.scheduledTime)
            ? input.scheduledTime
            : '00:00',
        day: Object.hasOwn(PLANS, input.day ?? '') ? input.day : null,
        regions: [...new Set(Array.isArray(input.regions) ? input.regions : [])].filter((region) =>
            REGION_CODES.has(region)
        ),
        ...Object.fromEntries(COUNTERS.map((key) => [key, count(input[key])])),
        apply: typeof input.apply === 'boolean' ? input.apply : null,
        reason:
            typeof input.reason === 'string' && /^[a-z][a-z0-9_]{0,79}$/.test(input.reason)
                ? input.reason
                : null,
        stage: STAGES.has(input.stage) ? input.stage : 'PLAN',
        source: 'GITHUB_ACTIONS',
        runUrl: `https://github.com/${REPOSITORY}/actions/runs/${runId}/attempts/${input.attempt}`,
        startedAt,
        completedAt: status === 'RUNNING' ? null : instant(input.completedAt),
        updatedAt: instant(now),
        expiresAt: new Date(Date.parse(`${displayDate}T00:00:00+09:00`) + 7 * DAY_MS)
    };
    return record;
}

export async function ensureRefreshHistoryIndex(db) {
    await db
        .collection(HISTORY_COLLECTION)
        .createIndex({ expiresAt: 1 }, { name: HISTORY_TTL_INDEX, expireAfterSeconds: 0 });
}

/** One document per attempt; retrying the reporter never appends another history row. */
export async function saveRefreshHistory(db, input, { now = new Date(), insertOnly = false } = {}) {
    const record = normalizeRefreshHistory(input, now);
    const { _id, ...fields } = record;
    await db
        .collection(HISTORY_COLLECTION)
        .updateOne({ _id }, { [insertOnly ? '$setOnInsert' : '$set']: fields }, { upsert: true });
    return record;
}

export function historyIdentity(env) {
    trustedRepository(env);
    const attempt = Number(env.GITHUB_RUN_ATTEMPT);
    if (
        env.GITHUB_REF !== 'refs/heads/main' ||
        !/^\d+$/.test(env.GITHUB_RUN_ID ?? '') ||
        !Number.isSafeInteger(attempt) ||
        attempt < 1 ||
        !['schedule', 'workflow_dispatch'].includes(env.GITHUB_EVENT_NAME)
    )
        throw new Error('invalid_history_workflow_context');
    return `github:${env.GITHUB_RUN_ID}:${attempt}`;
}

function totalPlans(summary, field) {
    if (!Array.isArray(summary.plans) || summary.plans.length === 0) return count(summary[field]);
    if (summary.plans.some((plan) => count(plan[field]) === null)) return null;
    return summary.plans.reduce((total, plan) => total + plan[field], 0);
}

export function refreshProgressFields(summary, now = new Date()) {
    let status = summary.status === 'ERROR' ? 'FAILED' : summary.status;
    let reason = summary.reason ?? null;
    const remainingCount = totalPlans(summary, 'remainingCount');
    if (
        status === 'COMPLETED' &&
        (summary.failedCount > 0 || remainingCount > 0 || summary.unresolvedCount > 0 || summary.pendingRetryCount > 0)
    ) {
        status = 'PARTIAL';
        reason ??= summary.pendingRetryCount > 0
            ? 'hospital_failures_pending'
            : summary.failedCount > 0 ? 'hospital_requests_failed' : 'refresh_incomplete';
    }
    if (!STATUSES.has(status)) status = 'FAILED';
    const terminal = status !== 'RUNNING';
    const plans = Array.isArray(summary.plans)
        ? summary.plans.filter((plan) => Object.hasOwn(PLANS, plan.day ?? ''))
        : [];
    return {
        ...Object.fromEntries(COUNTERS.map((key) => [key, count(summary[key])])),
        targetCount: totalPlans(summary, 'targetCount'),
        remainingCount,
        status,
        reason,
        stage: terminal ? 'FINISHED' : 'REFRESH',
        completedAt: terminal ? now : null,
        apply: typeof summary.apply === 'boolean' ? summary.apply : null,
        ...(plans.length > 0
            ? {
                  regions: [...new Set(plans.flatMap((plan) => PLANS[plan.day].regions))]
              }
            : {})
    };
}

export async function recordRefreshProgress(db, identity, summary, now = new Date()) {
    const collection = db.collection(HISTORY_COLLECTION);
    const previous = await collection.findOne({ _id: identity });
    if (!previous) throw new Error('refresh_history_not_initialized');
    // A completion reconciliation wins over late/repeated progress callbacks.
    if (previous.completedAt) return previous;
    const progress = refreshProgressFields(summary, now);
    for (const key of [...COUNTERS, 'apply']) {
        if (progress[key] === null) progress[key] = previous[key];
    }
    const record = normalizeRefreshHistory({ ...previous, ...progress }, now);
    const { _id, ...fields } = record;
    const result = await collection.updateOne({ _id, completedAt: null }, { $set: fields });
    return result.matchedCount ? record : collection.findOne({ _id });
}

export function requireHistoryRun(env, run) {
    const repository = trustedRepository(env);
    if (
        env.GITHUB_REF !== 'refs/heads/main' ||
        repository !== REPOSITORY ||
        !isTrustedRepository(run?.repository) ||
        !isTrustedRepository(run?.head_repository) ||
        run.head_branch !== 'main' ||
        run.path !== REFRESH_WORKFLOW ||
        !['schedule', 'workflow_dispatch'].includes(run.event) ||
        !/^\d+$/.test(String(run.id ?? '')) ||
        !Number.isSafeInteger(run.run_attempt) ||
        run.run_attempt < 1
    )
        throw new Error('untrusted_history_run');
    return run;
}

export function historyMetadata(run) {
    return {
        runId: String(run.id),
        runNumber: run.run_number,
        attempt: run.run_attempt,
        event: run.event,
        startedAt: run.run_started_at ?? run.created_at
    };
}

/** Actions conclusions are authoritative even when no runner or plan result exists. */
export function reconcileRefreshHistory(previous, run, jobs, now = new Date()) {
    const metadata = historyMetadata(run);
    const job = jobs.find((item) => item.name === 'Refresh registered hospital basics');
    const steps = job?.steps ?? [];
    const failedStep = steps.find((step) =>
        ['failure', 'timed_out', 'cancelled'].includes(step.conclusion)
    );
    const refresh = steps.find(
        (step) => step.name === 'Resume registered hospital refresh in batches of 50 requests'
    );
    const planned = steps.find(
        (step) => step.name === 'Select original KST run date and weekday group'
    );
    const completedAt = instant(job?.completed_at) ?? instant(run.updated_at) ?? now;
    const value = {
        ...metadata,
        ...previous,
        completedAt,
        status: 'FAILED',
        reason: 'refresh_result_unavailable',
        stage: refresh && refresh.conclusion !== 'skipped' ? 'REFRESH' : 'INSTALL'
    };
    if (planned && ['failure', 'cancelled'].includes(planned.conclusion)) {
        value.stage = 'PLAN';
        value.reason = 'plan_selection_failed';
    } else if (refresh?.conclusion === 'failure') {
        value.reason = 'registered_refresh_failed';
    } else if (failedStep) {
        value.reason = 'workflow_setup_failed';
    }
    if (run.conclusion === 'cancelled') {
        value.status = 'CANCELED';
        value.reason = 'workflow_canceled';
    } else if (run.conclusion === 'timed_out') {
        value.reason = 'workflow_timed_out';
    } else if (previous && previous.status !== 'RUNNING') {
        // PARTIAL/FAILED may deliberately fail the refresh step; keep its safe reason/counts.
        if (
            run.conclusion === 'success' ||
            ['PARTIAL', 'FAILED', 'QUOTA_STOPPED'].includes(previous.status)
        ) {
            value.status = previous.status;
            value.reason = previous.reason;
            value.stage = previous.stage;
        } else {
            value.reason = 'workflow_failed';
        }
    }
    if (refresh?.conclusion === 'skipped') {
        for (const field of [
            'updatedCount',
            'failedCount',
            'skippedCount',
            'requestCount',
            'retryCount',
            'batchCount'
        ])
            value[field] = 0;
    }
    return normalizeRefreshHistory(value, now);
}

async function githubJson(env, endpoint) {
    const repository = trustedRepository(env);
    if (!env.GITHUB_TOKEN) throw new Error('missing_history_github_token');
    const response = await fetch(`https://api.github.com/repos/${repository}/${endpoint}`, {
        headers: {
            Authorization: `Bearer ${env.GITHUB_TOKEN}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'User-Agent': 'MediPick-refresh-history'
        },
        redirect: 'error',
        signal: AbortSignal.timeout(30_000)
    });
    if (!response.ok) throw new Error('history_metadata_unavailable');
    return response.json();
}

async function main() {
    const mode = process.argv[2];
    const env = process.env;
    let client;
    try {
        let run, event, identity;
        if (mode === 'reconcile') {
            if (env.GITHUB_EVENT_NAME !== 'workflow_run') throw new Error('invalid_history_event');
            event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
            requireHistoryRun(env, { ...event.workflow_run, repository: event.repository });
            const target = event.workflow_run;
            run = await githubJson(env, `actions/runs/${target.id}/attempts/${target.run_attempt}`);
            requireHistoryRun(env, run);
            if (
                run.id !== target.id ||
                run.run_attempt !== target.run_attempt ||
                run.head_sha !== target.head_sha ||
                run.status !== 'completed'
            )
                throw new Error('history_run_metadata_mismatch');
            identity = `github:${run.id}:${run.run_attempt}`;
        } else if (['start', 'plan'].includes(mode)) {
            identity = historyIdentity(env);
            if (mode === 'start') {
                run = await fetchRefreshRun(env);
                requireHistoryRun(env, run);
                if (run.run_attempt !== Number(env.GITHUB_RUN_ATTEMPT))
                    throw new Error('history_run_metadata_mismatch');
                event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
            }
        } else throw new Error('invalid_history_arguments');
        if (!env.MONGODB_URI) throw new Error('missing_history_database');
        client = new MongoClient(env.MONGODB_URI, { serverSelectionTimeoutMS: 15_000 });
        await client.connect();
        const db = client.db();
        await ensureRefreshHistoryIndex(db);
        const previous = await db.collection(HISTORY_COLLECTION).findOne({ _id: identity });
        if (mode === 'start') {
            await saveRefreshHistory(
                db,
                {
                    ...historyMetadata(run),
                    status: 'RUNNING',
                    stage: 'PLAN',
                    scheduledTime: historyScheduledTime(env.GITHUB_EVENT_NAME, event),
                    apply:
                        env.GITHUB_EVENT_NAME === 'schedule' ||
                        ![true, 'true'].includes(event.inputs?.dry_run)
                },
                { insertOnly: true }
            );
        } else if (mode === 'plan') {
            if (
                !previous ||
                !Object.hasOwn(PLANS, env.REFRESH_DAY ?? '') ||
                !calendarDate(env.REFRESH_DATE)
            )
                throw new Error('invalid_history_plan');
            await saveRefreshHistory(db, {
                ...previous,
                day: env.REFRESH_DAY,
                scheduledDate: env.REFRESH_DATE,
                regions: PLANS[env.REFRESH_DAY].regions,
                stage: 'REFRESH'
            });
        } else {
            const result = await githubJson(
                env,
                `actions/runs/${run.id}/attempts/${run.run_attempt}/jobs?per_page=100`
            );
            if (!Array.isArray(result.jobs)) throw new Error('history_jobs_unavailable');
            await saveRefreshHistory(db, reconcileRefreshHistory(previous, run, result.jobs));
        }
        console.log(
            JSON.stringify({ event: 'hospital_refresh_history_saved', mode, id: identity })
        );
    } catch {
        // Raw exceptions can include Mongo credentials, Actions URLs or response bodies.
        console.error('hospital_refresh_history_failed');
        process.exitCode = 1;
    } finally {
        if (client) await client.close();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
    main().catch(() => {
        console.error('hospital_refresh_history_failed');
        process.exitCode = 1;
    });
