import { readFile, appendFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { trustedRepository, isTrustedRepository } from './github-repository.mjs';

export const PLANS = Object.freeze({
    monday: { label: '월요일 · 서울', regions: ['110000'] },
    tuesday: { label: '화요일 · 경기', regions: ['310000'] },
    wednesday: { label: '수요일 · 부산·전남광주·경남', regions: ['210000', '360000', '380000'] },
    thursday: { label: '목요일 · 대구·인천·경북', regions: ['230000', '220000', '370000'] },
    friday: { label: '금요일 · 전북·충남·대전', regions: ['350000', '340000', '250000'] },
    saturday: {
        label: '토요일 · 충북·강원·울산·제주·세종·광주 별도',
        regions: ['330000', '320000', '260000', '390000', '410000', '240000']
    },
    sunday: { label: '일요일 · 이번 주 실패 요청 1회 재처리', regions: [] }
});

const DAYS = Object.keys(PLANS);
const SCHEDULES = new Map(DAYS.map((day, index) => [`0 16 * * ${index}`, day]));
const DAY_MS = 86_400_000;
const KST_MS = 9 * 3_600_000;

/** Use the original Actions run's creation time, not the current retrying runner's clock. */
export function selectPlan(eventName, event, runCreatedAt) {
    if (!event || typeof event !== 'object' || Array.isArray(event))
        throw new Error('invalid_refresh_event');
    if (
        typeof runCreatedAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(runCreatedAt)
    ) {
        throw new Error('invalid_refresh_run_time');
    }
    const instant = Date.parse(runCreatedAt);
    if (!Number.isFinite(instant)) throw new Error('invalid_refresh_run_time');
    const local = new Date(instant + KST_MS);
    const weekday = (local.getUTCDay() + 6) % 7;
    let day;
    if (eventName === 'schedule') day = SCHEDULES.get(event.schedule);
    else if (eventName === 'workflow_dispatch') {
        day = event.inputs?.day;
        if (day === 'today') day = DAYS[weekday];
    } else throw new Error('unsupported_refresh_event');
    if (!Object.hasOwn(PLANS, day ?? '')) throw new Error('invalid_refresh_day');
    // A delayed run must never silently borrow another weekday or a different week's retry queue.
    if (DAYS[weekday] !== day) throw new Error('refresh_run_day_mismatch');
    return {
        day,
        label: PLANS[day].label,
        regions: [...PLANS[day].regions],
        scheduledDate: local.toISOString().slice(0, 10),
        weekStartKst: new Date(local.getTime() - weekday * DAY_MS).toISOString().slice(0, 10),
        mode: day === 'sunday' ? 'retry' : 'refresh'
    };
}

export function refreshWorkflowRepository(env) {
    const repository = trustedRepository(env);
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

async function main() {
    const env = process.env;
    const repository = refreshWorkflowRepository(env);
    const response = await fetch(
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
    if (!response.ok) throw new Error('refresh_run_metadata_unavailable');
    const run = await response.json();
    requireRefreshRun(env, run);
    const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
    const plan = selectPlan(env.GITHUB_EVENT_NAME, event, run.created_at);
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
    console.log(JSON.stringify({ event: 'registered_hospital_refresh_plan', ...plan }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main().catch(() => {
        // Provider/GitHub exceptions may include authenticated request URLs. Do not print them.
        console.error(
            'Unable to select a registered-hospital refresh plan from this original workflow run.'
        );
        process.exitCode = 1;
    });
}
