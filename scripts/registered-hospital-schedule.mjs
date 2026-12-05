import { readFile, appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { trustedRepository, isTrustedRepository } from './github-repository.mjs';

export const PLANS = Object.freeze({
    monday: { label: '월요일 · 서울', regions: ['110000'] },
    tuesday: { label: '화요일 · 경기', regions: ['310000'] },
    wednesday: {
        label: '수요일 · 부산·전남광주·경남',
        regions: ['210000', '360000', '380000']
    },
    thursday: {
        label: '목요일 · 대구·인천·경북',
        regions: ['230000', '220000', '370000']
    },
    friday: {
        label: '금요일 · 전북·충남·대전',
        regions: ['350000', '340000', '250000']
    },
    saturday: {
        label: '토요일 · 충북·강원·울산·제주·세종·광주 별도',
        regions: ['330000', '320000', '260000', '390000', '410000', '240000']
    },
    sunday: { label: '일요일 · 이번 주 실패 요청 1회 재처리', regions: [] }
});

const DAYS = Object.keys(PLANS);
const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;
const WEEK_MS = 7 * DAY_MS;
const SCHEDULES = new Map(
    DAYS.map((day, index) => [`0 15 * * ${index}`, { day, hourKst: 0 }])
);
// Already queued events retain their original 01:00 or 18:00 KST schedule.
for (const [index, day] of DAYS.entries()) {
    SCHEDULES.set(`0 16 * * ${index}`, { day, hourKst: 1 });
    SCHEDULES.set(`0 9 * * ${(index + 1) % 7}`, { day, hourKst: 18 });
}
const ERROR_CODES = new Set([
    'invalid_refresh_event',
    'invalid_refresh_run_time',
    'unsupported_refresh_event',
    'invalid_refresh_day',
    'invalid_refresh_date',
    'refresh_day_date_mismatch',
    'future_refresh_date',
    'stale_refresh_date',
    'invalid_refresh_workflow_context',
    'refresh_run_metadata_mismatch',
    'refresh_run_metadata_unavailable',
    'refresh_run_metadata_invalid',
    'refresh_event_unavailable',
    'refresh_output_unavailable'
]);

function runInstant(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)
    ) {
        throw new Error('invalid_refresh_run_time');
    }
    const instant = Date.parse(value);
    if (
        !Number.isFinite(instant) ||
        new Date(instant).toISOString().slice(0, 19) !== value.slice(0, 19)
    ) {
        throw new Error('invalid_refresh_run_time');
    }
    return instant;
}

/** A persisted logical date remains usable across midnight, for less than one week. */
export function validateScheduledDate(day, scheduledDate, now = new Date()) {
    if (!Object.hasOwn(PLANS, day ?? '')) throw new Error('invalid_refresh_day');
    if (typeof scheduledDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate))
        throw new Error('invalid_refresh_date');
    const date = new Date(`${scheduledDate}T00:00:00Z`);
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== scheduledDate)
        throw new Error('invalid_refresh_date');
    const weekday = (date.getUTCDay() + 6) % 7;
    if (DAYS[weekday] !== day) throw new Error('refresh_day_date_mismatch');
    if (!(now instanceof Date) || !Number.isFinite(now.getTime()))
        throw new Error('invalid_refresh_run_time');
    const today = new Date(now.getTime() + KST_MS).toISOString().slice(0, 10);
    const age = Date.parse(`${today}T00:00:00Z`) - date.getTime();
    if (age < 0) throw new Error('future_refresh_date');
    if (age >= WEEK_MS) throw new Error('stale_refresh_date');
    return {
        day,
        scheduledDate,
        weekStartKst: new Date(date.getTime() - weekday * DAY_MS).toISOString().slice(0, 10)
    };
}

function latestSlot(day, instant, hourKst) {
    const local = new Date(instant + KST_MS);
    const weekday = (local.getUTCDay() + 6) % 7;
    const daysBack = (weekday - DAYS.indexOf(day) + 7) % 7;
    const slot =
        Date.UTC(
            local.getUTCFullYear(),
            local.getUTCMonth(),
            local.getUTCDate() - daysBack,
            hourKst
        ) - KST_MS;
    return slot > instant ? slot - WEEK_MS : slot;
}

/** Use the original Actions run's creation time, not the current retrying runner's clock. */
export function selectPlan(eventName, event, runCreatedAt) {
    if (!event || typeof event !== 'object' || Array.isArray(event))
        throw new Error('invalid_refresh_event');
    const instant = runInstant(runCreatedAt);
    let day, scheduledDate, scheduledAt;
    let hourKst = 0;
    if (eventName === 'schedule') {
        const schedule = SCHEDULES.get(event.schedule);
        if (!schedule) throw new Error('invalid_refresh_day');
        ({ day, hourKst } = schedule);
    } else if (eventName === 'workflow_dispatch') {
        day = event.inputs?.day;
        scheduledDate = event.inputs?.scheduled_date || undefined;
        if (day === 'today') {
            if (scheduledDate) {
                const explicitDate = new Date(`${scheduledDate}T00:00:00Z`);
                day = DAYS[(explicitDate.getUTCDay() + 6) % 7];
            } else {
                // At KST midnight, today's regional group becomes the latest due batch.
                const dueDate = new Date(instant + KST_MS - hourKst * 3_600_000);
                day = DAYS[(dueDate.getUTCDay() + 6) % 7];
            }
        }
    } else throw new Error('unsupported_refresh_event');
    if (!Object.hasOwn(PLANS, day ?? '')) throw new Error('invalid_refresh_day');
    if (scheduledDate) {
        validateScheduledDate(day, scheduledDate, new Date(instant));
        scheduledAt = Date.parse(
            `${scheduledDate}T${String(hourKst).padStart(2, '0')}:00:00+09:00`
        );
        if (scheduledAt > instant) throw new Error('future_refresh_date');
    } else {
        // GitHub's payload has no scheduled timestamp. A cron identifies only its latest
        // occurrence within seven days of the ORIGINAL run creation time, never the runner clock.
        scheduledAt = latestSlot(day, instant, hourKst);
        scheduledDate = new Date(scheduledAt + KST_MS).toISOString().slice(0, 10);
    }
    const logicalDate = validateScheduledDate(day, scheduledDate, new Date(instant));
    return {
        ...logicalDate,
        label: PLANS[day].label,
        regions: [...PLANS[day].regions],
        scheduledAt: new Date(scheduledAt).toISOString(),
        hourKst,
        mode: day === 'sunday' ? 'retry' : 'refresh'
    };
}

export function refreshWorkflowRepository(env) {
    let repository;
    try {
        repository = trustedRepository(env);
    } catch {
        throw new Error('invalid_refresh_workflow_context');
    }
    if (
        env.GITHUB_REF !== 'refs/heads/main' ||
        !/^\d+$/.test(env.GITHUB_RUN_ID ?? '') ||
        !env.GITHUB_TOKEN
    )
        throw new Error('invalid_refresh_workflow_context');
    return repository;
}

export function requireRefreshRun(env, run) {
    refreshWorkflowRepository(env);
    if (
        String(run?.id) !== env.GITHUB_RUN_ID ||
        run.head_branch !== 'main' ||
        run.head_sha !== env.GITHUB_SHA ||
        !isTrustedRepository(run.head_repository) ||
        run.event !== env.GITHUB_EVENT_NAME
    ) {
        throw new Error('refresh_run_metadata_mismatch');
    }
}

/** Retry only this read-only metadata request; do not retry provider requests here. */
export async function fetchRefreshRun(
    env,
    { fetchImpl = fetch, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}
) {
    const repository = refreshWorkflowRepository(env);
    for (let attempt = 0; attempt < 3; attempt++) {
        let response;
        try {
            response = await fetchImpl(
                `https://api.github.com/repos/${repository}/actions/runs/${env.GITHUB_RUN_ID}`,
                {
                    headers: {
                        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
                        Accept: 'application/vnd.github+json',
                        'X-GitHub-Api-Version': '2022-11-28',
                        'User-Agent': 'MediPick-registered-hospital-refresh'
                    },
                    redirect: 'error',
                    signal: AbortSignal.timeout(30_000)
                }
            );
        } catch {
            if (attempt === 2) throw new Error('refresh_run_metadata_unavailable');
            await sleep(1000 * (attempt + 1));
            continue;
        }
        if (response.ok) {
            let run;
            try {
                run = await response.json();
            } catch {
                throw new Error('refresh_run_metadata_invalid');
            }
            requireRefreshRun(env, run);
            return run;
        }
        if (attempt < 2 && (response.status === 429 || response.status >= 500)) {
            await sleep(1000 * (attempt + 1));
            continue;
        }
        const error = new Error('refresh_run_metadata_unavailable');
        error.httpStatus = response.status;
        throw error;
    }
}

/** Never print raw exceptions, event input, URLs, headers, or credentials. */
export function safePlanFailure(error, context = {}) {
    const result = {
        event: 'registered_hospital_refresh_plan_failed',
        reason: ERROR_CODES.has(error?.message) ? error.message : 'refresh_plan_failed'
    };
    if (['schedule', 'workflow_dispatch'].includes(context.eventName))
        result.event_name = context.eventName;
    if (
        typeof context.schedule === 'string' &&
        /^0 (?:[01]?\d|2[0-3]) \* \* [0-6]$/.test(context.schedule)
    )
        result.cron = context.schedule;
    try {
        runInstant(context.runCreatedAt);
        result.run_created_at = context.runCreatedAt;
    } catch {
        // Missing or malformed metadata is represented by the error code only.
    }
    if (Number.isInteger(error?.httpStatus) && error.httpStatus >= 100 && error.httpStatus <= 599)
        result.http_status = error.httpStatus;
    return result;
}

async function main() {
    const env = process.env;
    const context = { eventName: env.GITHUB_EVENT_NAME };
    try {
        refreshWorkflowRepository(env);
        let event;
        try {
            event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
        } catch {
            throw new Error('refresh_event_unavailable');
        }
        context.schedule = event?.schedule;
        const run = await fetchRefreshRun(env);
        context.runCreatedAt = run.created_at;
        const plan = selectPlan(env.GITHUB_EVENT_NAME, event, run.created_at);
        try {
            await appendFile(
                env.GITHUB_OUTPUT,
                [
                    `day=${plan.day}`,
                    `scheduled_date=${plan.scheduledDate}`,
                    `week_start_kst=${plan.weekStartKst}`,
                    `regions=${plan.regions.join(',')}`,
                    `mode=${plan.mode}`
                ].join('\n') + '\n'
            );
        } catch {
            throw new Error('refresh_output_unavailable');
        }
        console.log(
            JSON.stringify({
                event: 'registered_hospital_refresh_plan',
                ...plan
            })
        );
    } catch (error) {
        console.error(JSON.stringify(safePlanFailure(error, context)));
        process.exitCode = 1;
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch((error) => {
        console.error(JSON.stringify(safePlanFailure(error)));
        process.exitCode = 1;
    });
}
