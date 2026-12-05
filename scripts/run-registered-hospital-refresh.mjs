import { mkdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';
import { historyIdentity, recordRefreshProgress } from './hospital-refresh-history.mjs';
import {
    RefreshError,
    inspectRefreshPlans,
    pendingRefreshPlans,
    prepareRefreshPlan,
    refreshPlan,
    refreshRegisteredHospitals
} from './refresh-registered-hospitals.mjs';

const COUNTERS = [
    'processedCount',
    'updatedCount',
    'failedCount',
    'skippedCount',
    'requestCount',
    'retryCount'
];

export async function runRefreshBatches(
    db,
    {
        day,
        scheduledDate,
        apply = false,
        batchSize = 50,
        maxBatches = 200,
        maxDurationMs = 90 * 60_000,
        clock = () => new Date(),
        elapsed = () => performance.now(),
        pending = pendingRefreshPlans,
        prepare = prepareRefreshPlan,
        refresh = refreshRegisteredHospitals,
        inspect = inspectRefreshPlans,
        onProgress = async () => {}
    }
) {
    const now = clock();
    const current = refreshPlan(day, scheduledDate, now);
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 50)
        throw new RefreshError('invalid_batch_size');
    if (!Number.isInteger(maxBatches) || maxBatches < 1 || maxBatches > 200)
        throw new RefreshError('invalid_batch_limit');
    if (!Number.isFinite(maxDurationMs) || maxDurationMs <= 0)
        throw new RefreshError('invalid_duration_limit');
    // Freeze today's targets even when earlier work later consumes the quota or time budget.
    if (apply) await prepare(db, { day, scheduledDate, now, apply: true });
    // Sunday makes only the recorded retry requests. Weekday runs also recover saved plans.
    const previous = apply && !current.sunday ? await pending(db, now) : [];
    const unique = new Map();
    for (const plan of [...previous, current]) {
        refreshPlan(plan.day, plan.scheduledDate, now);
        unique.set(plan.scheduledDate, { day: plan.day, scheduledDate: plan.scheduledDate });
    }
    const plans = [...unique.values()].sort((a, b) =>
        a.scheduledDate.localeCompare(b.scheduledDate)
    );
    const summary = {
        day,
        scheduledDate,
        weekStartKst: current.weekStartKst,
        apply,
        batchSize,
        batchCount: 0,
        status: apply ? 'RUNNING' : 'DRY_RUN',
        ...Object.fromEntries(COUNTERS.map((key) => [key, 0])),
        quotaStopped: false,
        unresolvedCount: null,
        pendingRetryCount: null,
        plans: plans.map((plan) => ({
            ...plan,
            batchCount: 0,
            targetCount: null,
            remainingCount: null,
            unresolvedCount: null,
            pendingRetryCount: null,
            hasMore: true
        }))
    };
    const started = elapsed();
    for (const progress of summary.plans) {
        const plan = { day: progress.day, scheduledDate: progress.scheduledDate };
        let result;
        do {
            if (summary.batchCount >= maxBatches || elapsed() - started >= maxDurationMs) {
                summary.status = 'PARTIAL';
                summary.reason = 'execution_budget_reached';
                await onProgress(summary);
                return summary;
            }
            try {
                result = await refresh(db, {
                    ...plan,
                    apply,
                    batchSize,
                    now: clock(),
                    clock
                });
            } catch (error) {
                summary.status = 'ERROR';
                summary.reason =
                    error instanceof RefreshError ? error.code : 'registered_refresh_failed';
                await onProgress(summary);
                return summary;
            }
            summary.batchCount++;
            progress.batchCount++;
            for (const key of COUNTERS) summary[key] += result[key] ?? 0;
            Object.assign(progress, {
                targetCount: result.targetCount,
                remainingCount: result.remainingCount,
                hasMore: result.hasMore,
                missingRegionCount: result.missingRegionCount
            });
            if (apply) {
                const state = await inspect(db, plans);
                summary.unresolvedCount = state.unresolvedCount;
                summary.pendingRetryCount = state.pendingRetryCount;
                for (const saved of state.plans) {
                    const item = summary.plans.find((plan) => plan.scheduledDate === saved.scheduledDate);
                    if (item) Object.assign(item, saved);
                }
            }
            summary.quotaStopped ||= result.quotaStopped;
            if (summary.quotaStopped) {
                summary.status = 'QUOTA_STOPPED';
                await onProgress(summary);
                return summary;
            }
            if (
                apply &&
                result.hasMore &&
                !(result.processedCount || result.requestCount || result.updatedCount)
            ) {
                summary.status = 'PARTIAL';
                summary.reason = 'batch_made_no_progress';
                await onProgress(summary);
                return summary;
            }
            await onProgress(summary);
        } while (apply && result.hasMore);
    }
    summary.status = apply ? 'COMPLETED' : 'DRY_RUN';
    if (apply && summary.unresolvedCount !== 0) {
        summary.status = 'PARTIAL';
        summary.reason = summary.pendingRetryCount > 0 ? 'hospital_failures_pending' : 'refresh_incomplete';
    }
    await onProgress(summary);
    return summary;
}

async function saveSummary(file, summary) {
    if (!file) return;
    const target = path.resolve(file);
    await mkdir(path.dirname(target), { recursive: true });
    const temporary = `${target}.tmp`;
    await writeFile(temporary, JSON.stringify(summary, null, 2) + '\n');
    await rename(temporary, target);
}

async function main() {
    const args = process.argv.slice(2);
    const options = {};
    let client;
    let summary;
    let history;
    try {
        for (let index = 0; index < args.length; index++) {
            const arg = args[index];
            if (arg === '--apply') options.apply = true;
            else if (
                ['--day', '--scheduled-date', '--batch-size', '--result-file'].includes(arg) &&
                args[index + 1]
            )
                options[arg.slice(2)] = args[++index];
            else throw new RefreshError('invalid_arguments');
        }
        refreshPlan(options.day, options['scheduled-date']);
        if (!process.env.MONGODB_URI || (options.apply && !process.env.HIRA_HOSPITAL_KEY))
            throw new RefreshError('missing_refresh_configuration');
        client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15_000 });
        await client.connect();
        if (process.env.REFRESH_HISTORY_ENABLED === 'true') history = historyIdentity(process.env);
        summary = await runRefreshBatches(client.db(), {
            day: options.day,
            scheduledDate: options['scheduled-date'],
            apply: options.apply,
            batchSize: options['batch-size'] === undefined ? 50 : Number(options['batch-size']),
            onProgress: async (progress) => {
                summary = progress;
                await saveSummary(options['result-file'], progress);
                if (history) await recordRefreshProgress(client.db(), history, progress);
                console.log(JSON.stringify({ event: 'registered_refresh_progress', ...progress }));
            }
        });
    } catch (error) {
        summary = {
            ...summary,
            day: options.day ?? null,
            scheduledDate: options['scheduled-date'] ?? null,
            status: 'ERROR',
            reason: error instanceof RefreshError ? error.code : 'registered_refresh_failed'
        };
        if (client && history) {
            try {
                await recordRefreshProgress(client.db(), history, summary);
            } catch {
                console.error('hospital_refresh_history_failed');
            }
        }
    } finally {
        if (client) await client.close();
    }
    if (['ERROR', 'PARTIAL'].includes(summary.status)) process.exitCode = 1;
    await saveSummary(options['result-file'], summary);
    console.log(JSON.stringify(summary));
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
    main().catch(() => {
        console.error('registered_refresh_runner_failed');
        process.exitCode = 1;
    });
