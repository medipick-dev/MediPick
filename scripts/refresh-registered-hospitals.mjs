import { createHash, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';
import { PLANS } from './registered-hospital-schedule.mjs';
import { hospitalFacilityName } from './hospital-name.mjs';

const KIND = 'REGISTERED_BASIC_REFRESH',
    RUN_KIND = 'REGISTERED_BASIC_REFRESH_RUN';
const MARKER = 'hospital-registered-storage-v2',
    DAY = 86_400_000,
    KST = 9 * 3_600_000;
const SOURCE = 'https://www.data.go.kr/data/15001698/openapi.do';
const MAX_PAGES = 5,
    MAX_TARGETS = 10_000,
    MAX_BATCH_SIZE = 50;
const TERMINAL = ['UPDATED', 'SKIPPED', 'EXHAUSTED'];
const BASIC_KEYS = new Set([
    'name',
    'address',
    'tel',
    'postalCode',
    'location',
    'latitude',
    'longitude',
    'apiFields',
    'basicSourceHash',
    'basicFetchedAt',
    'source',
    'sourceUrl'
]);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PROVINCES = new Map([
    ['110000', ['서울', '서울시', '서울특별시']],
    ['210000', ['부산', '부산시', '부산광역시']],
    ['220000', ['인천', '인천시', '인천광역시']],
    ['230000', ['대구', '대구시', '대구광역시']],
    ['240000', ['광주', '광주시', '광주광역시']],
    ['250000', ['대전', '대전시', '대전광역시']],
    ['260000', ['울산', '울산시', '울산광역시']],
    ['310000', ['경기', '경기도']],
    ['320000', ['강원', '강원도', '강원특별자치도']],
    ['330000', ['충북', '충청북도']],
    ['340000', ['충남', '충청남도']],
    ['350000', ['전북', '전라북도', '전북특별자치도']],
    ['360000', ['전남', '전라남도']],
    ['370000', ['경북', '경상북도']],
    ['380000', ['경남', '경상남도']],
    ['390000', ['제주', '제주도', '제주특별자치도']],
    ['410000', ['세종', '세종시', '세종특별자치시']]
]);
const DISTRICTS = new Map();
for (const line of readFileSync(
    path.join(ROOT, 'backend/src/main/resources/hira-signup-districts.tsv'),
    'utf8'
).split(/\r?\n/)) {
    if (!line.trim() || line.startsWith('#')) continue;
    const [province, name, code] = line.split('\t'),
        key = `${province} ${name}`;
    if (!DISTRICTS.has(key)) DISTRICTS.set(key, new Set());
    DISTRICTS.get(key).add(code);
}
const WORKER_REASONS = new Set([
    'upstream_redirect_rejected',
    'invalid_request',
    'invalid_hospital_name',
    'invalid_hospital_identity',
    'invalid_province_code',
    'invalid_district_code',
    'invalid_page_number',
    'invalid_page_size',
    'invalid_xml_size',
    'invalid_xml_encoding',
    'invalid_xml_declaration',
    'invalid_xml',
    'upstream_call_limit',
    'upstream_service_unavailable',
    'upstream_result_not_success',
    'missing_body',
    'invalid_response_page',
    'invalid_response_total',
    'invalid_response_page_size',
    'page_number_mismatch',
    'page_out_of_range',
    'page_size_mismatch',
    'page_row_count_mismatch',
    'invalid_raw_field',
    'missing_hospital_identity',
    'duplicate_hospital_identity',
    'hospital_region_mismatch',
    'hospital_district_mismatch',
    'missing_hospital_address',
    'missing_hira_key',
    'unexpected_http_status',
    'upstream_http_rejected',
    'upstream_transport_failed',
    'upstream_timeout',
    'invalid_request_size',
    'invalid_request_json',
    'worker_failed',
    'worker_timeout',
    'worker_start_failed',
    'worker_response_too_large',
    'invalid_worker_response'
]);
export class RefreshError extends Error {
    constructor(code) {
        super(code);
        this.code = code;
    }
}
const fail = (code) => {
    throw new RefreshError(code);
};
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const digest = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function refreshPlan(day, scheduledDate, now = new Date()) {
    if (!Object.hasOwn(PLANS, day) || !/^\d{4}-\d{2}-\d{2}$/.test(scheduledDate ?? ''))
        fail('invalid_refresh_plan');
    const date = new Date(`${scheduledDate}T00:00:00Z`);
    if (
        !Number.isFinite(date.getTime()) ||
        date.toISOString().slice(0, 10) !== scheduledDate ||
        ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'][
            date.getUTCDay()
        ] !== day
    )
        fail('refresh_day_date_mismatch');
    if (
        !(now instanceof Date) ||
        !Number.isFinite(now.getTime()) ||
        new Date(now.getTime() + KST).toISOString().slice(0, 10) < scheduledDate ||
        Math.floor((now.getTime() + KST) / DAY) - Math.floor(date.getTime() / DAY) >= 7
    )
        fail('stale_refresh_date');
    const weekStartKst = new Date(date.getTime() - ((date.getUTCDay() + 6) % 7) * DAY)
        .toISOString()
        .slice(0, 10);
    return {
        day,
        scheduledDate,
        weekStartKst,
        regions: PLANS[day].regions,
        sunday: day === 'sunday'
    };
}

export async function requireRegisteredStorage(db, options = {}) {
    const marker = await db.collection('hospitalImportRuns').findOne({ _id: MARKER }, options);
    if (marker && (marker.phase !== 'FINAL' || marker.collection !== 'hospitals'))
        fail('registered_storage_not_final');
    if (
        await db
            .collection('hospitals')
            .findOne({ storageVersion: { $ne: 2 } }, { ...options, projection: { _id: 1 } })
    )
        fail('registered_storage_schema_mismatch');
    if (
        !marker &&
        ((await db
            .collection('hospitalRegistrations')
            .findOne({}, { ...options, projection: { _id: 1 } })) ||
            (await db
                .collection('hospitalBasicCatalog')
                .findOne({}, { ...options, projection: { _id: 1 } })))
    )
        fail('registered_storage_legacy_collections');
}

function identity(row) {
    if (
        ![row._id, row.userId, row.externalId, row.businessNumber, row.name].every(text) ||
        !(row.createdAt instanceof Date) ||
        !Number.isFinite(row.createdAt.getTime())
    )
        return null;
    return {
        hospitalId: row._id,
        userId: row.userId,
        externalId: row.externalId,
        businessNumber: row.businessNumber,
        createdAt: row.createdAt
    };
}
function hospitalFilter(snapshot) {
    const { hospitalId, ...fields } = snapshot;
    return { _id: hospitalId, ...fields, storageVersion: 2, provider: 'HIRA', status: 'ACTIVE' };
}
function ownerFilter(snapshot) {
    return {
        _id: snapshot.userId,
        hospitalId: snapshot.hospitalId,
        businessNumber: snapshot.businessNumber,
        role: 'HOSPITAL'
    };
}
async function stillOwned(db, snapshot, options = {}) {
    return Boolean(
        (await db
            .collection('hospitals')
            .findOne(hospitalFilter(snapshot), { ...options, projection: { _id: 1 } })) &&
        (await db
            .collection('users')
            .findOne(ownerFilter(snapshot), { ...options, projection: { _id: 1 } }))
    );
}

export function basicUpdate(raw, snapshot, query, fetchedAt) {
    if (
        !raw ||
        Array.isArray(raw) ||
        typeof raw !== 'object' ||
        raw.ykiho !== snapshot.externalId ||
        !text(raw.yadmNm) ||
        !text(raw.addr) ||
        raw.sidoCd !== query.provinceCode ||
        (query.districtCode && raw.sgguCd !== query.districtCode)
    )
        fail('invalid_matched_identity');
    const keys = Object.keys(raw);
    if (
        keys.length > 80 ||
        JSON.stringify(raw).length > 32_000 ||
        keys.some(
            (key) =>
                !/^[A-Za-z][A-Za-z0-9_]*$/.test(key) ||
                typeof raw[key] !== 'string' ||
                raw[key].length > 4_000
        )
    )
        fail('invalid_basic_fields');
    const observed = new Date(fetchedAt);
    if (!Number.isFinite(observed.getTime())) fail('invalid_fetch_time');
    const values = {
        name: hospitalFacilityName(raw.yadmNm),
        address: raw.addr,
        apiFields: raw,
        basicSourceHash: digest(Object.fromEntries(keys.sort().map((key) => [key, raw[key]]))),
        basicFetchedAt: observed,
        source: 'LIVE',
        sourceUrl: SOURCE
    };
    // Missing optional values are unknown, not evidence that an existing contact/location was deleted.
    if (text(raw.telno)) values.tel = raw.telno;
    if (text(raw.postNo)) values.postalCode = raw.postNo;
    const latitude = text(raw.YPos) ? Number(raw.YPos) : NaN,
        longitude = text(raw.XPos) ? Number(raw.XPos) : NaN;
    if (
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        Math.abs(latitude) <= 90 &&
        Math.abs(longitude) <= 180
    ) {
        values.location = { latitude, longitude };
        values.latitude = latitude;
        values.longitude = longitude;
    }
    if (Object.keys(values).some((key) => !BASIC_KEYS.has(key))) fail('unsafe_basic_update');
    return values;
}

async function selectedTargets(db, plan) {
    const rows = await db
        .collection('hospitals')
        .find(
            { storageVersion: 2, provider: 'HIRA', status: 'ACTIVE' },
            {
                projection: {
                    _id: 1,
                    userId: 1,
                    externalId: 1,
                    businessNumber: 1,
                    address: 1,
                    createdAt: 1,
                    name: 1,
                    basicFetchedAt: 1,
                    'apiFields.sidoCd': 1,
                    'apiFields.sgguCd': 1
                }
            }
        )
        .limit(MAX_TARGETS + 1)
        .toArray();
    if (rows.length > MAX_TARGETS) fail('too_many_refresh_targets');
    const targets = [];
    let missingRegionCount = 0;
    for (const row of rows) {
        const snapshot = identity(row);
        if (
            !snapshot ||
            !(await db
                .collection('users')
                .findOne(ownerFilter(snapshot), { projection: { _id: 1 } }))
        )
            continue;
        const parts =
            typeof row.address === 'string'
                ? row.address.normalize('NFKC').trim().split(/\s+/u)
                : [];
        const provinceCode = PROVINCES.has(row.apiFields?.sidoCd)
            ? row.apiFields.sidoCd
            : [...PROVINCES].find(([, aliases]) => aliases.includes(parts[0]))?.[0];
        if (!provinceCode) {
            missingRegionCount++;
            continue;
        }
        if (!plan.regions.includes(provinceCode)) continue;
        let districtName = parts[1] ?? '';
        if (districtName.endsWith('시') && parts[2]?.endsWith('구')) districtName += ' ' + parts[2];
        const districtCandidates = DISTRICTS.get(`${provinceCode} ${districtName}`);
        const rawDistrict = row.apiFields?.sgguCd;
        const districtCode =
            typeof rawDistrict === 'string' &&
            /^\d{6}$/.test(rawDistrict) &&
            rawDistrict.startsWith(provinceCode.slice(0, 2))
                ? rawDistrict
                : districtCandidates?.size === 1
                  ? [...districtCandidates][0]
                  : '';
        const query = { name: row.name, provinceCode, districtCode };
        targets.push({
            snapshot,
            query,
            baseline: Object.hasOwn(row, 'basicFetchedAt')
                ? { basicFetchedAt: row.basicFetchedAt }
                : { missing: true }
        });
    }
    return { targets, missingRegionCount };
}

async function finish(runs, record, status, reason = null) {
    await runs.updateOne(
        {
            _id: record._id,
            status: { $nin: TERMINAL },
            token: record.token ?? { $exists: false }
        },
        {
            $set: { status, ...(reason ? { reason } : {}) },
            $unset: { prepared: '', snapshot: '', query: '', requests: '', token: '', baseline: '' }
        }
    );
}

async function applyPrepared(db, record) {
    const session = db.client.startSession();
    let updated = false;
    try {
        await session.withTransaction(
            async () => {
                updated = false;
                const recordFilter = {
                    _id: record._id,
                    status: 'MATCHED',
                    token: record.token ?? { $exists: false }
                };
                if (!(await db.collection('hospitalImportRuns').findOne(recordFilter, { session })))
                    return;
                await requireRegisteredStorage(db, { session });
                if (!(await stillOwned(db, record.snapshot, { session }))) {
                    await db.collection('hospitalImportRuns').updateOne(
                        recordFilter,
                        {
                            $set: { status: 'SKIPPED', reason: 'ownership_changed' },
                            $unset: {
                                prepared: '',
                                snapshot: '',
                                query: '',
                                requests: '',
                                token: '',
                                baseline: ''
                            }
                        },
                        { session }
                    );
                    return;
                }
                if (
                    !record.prepared ||
                    Object.keys(record.prepared).some((key) => !BASIC_KEYS.has(key))
                )
                    fail('unsafe_prepared_update');
                const filter = {
                    ...hospitalFilter(record.snapshot),
                    basicFetchedAt: record.baseline?.missing
                        ? { $exists: false }
                        : record.baseline?.basicFetchedAt
                };
                if (
                    record.baseline?.basicFetchedAt instanceof Date &&
                    record.prepared.basicFetchedAt < record.baseline.basicFetchedAt
                )
                    fail('stale_basic_response');
                const changed = await db
                    .collection('hospitals')
                    .updateOne(filter, { $set: record.prepared }, { session });
                updated = changed.matchedCount === 1;
                await db.collection('hospitalImportRuns').updateOne(
                    recordFilter,
                    {
                        $set: { status: updated ? 'UPDATED' : 'SKIPPED' },
                        $unset: {
                            prepared: '',
                            snapshot: '',
                            query: '',
                            requests: '',
                            token: '',
                            baseline: ''
                        }
                    },
                    { session }
                );
            },
            { readConcern: { level: 'snapshot' }, writeConcern: { w: 'majority' } }
        );
    } finally {
        await session.endSession();
    }
    return updated;
}

function checkedResponse(response, pageNo) {
    if (response?.ok === false)
        return {
            ok: false,
            reason: WORKER_REASONS.has(response.reason) ? response.reason : 'worker_failed',
            ...(/^\d{2}$/.test(response.resultCode ?? '')
                ? { resultCode: response.resultCode }
                : {})
        };
    if (
        response?.ok !== true ||
        response.pageNo !== pageNo ||
        response.numOfRows !== 100 ||
        !Number.isSafeInteger(response.totalCount) ||
        response.totalCount < 0 ||
        !text(response.fetchedAt)
    )
        return { ok: false, reason: 'invalid_worker_response' };
    if (response.totalCount > MAX_PAGES * 100) return { ok: false, reason: 'page_budget_exceeded' };
    return response;
}

function nextAction(record, sunday, scheduledDate) {
    if (!sunday && scheduledDate && record.initialDate !== scheduledDate) return null;
    if (TERMINAL.includes(record.status)) return null;
    if (record.status === 'MATCHED' && record.prepared) return { apply: true };
    const requests = Object.entries(record.requests ?? {});
    const failed = requests.find(
        ([key, request]) =>
            key.startsWith('initial_') && ['FAILED', 'CLAIMED'].includes(request.status)
    );
    if (sunday) return !record.retryClaimedAt && failed ? { pageNo: failed[1].pageNo } : null;
    if (record.retryClaimedAt || failed || record.status === 'FAILED') return null;
    for (let pageNo = 1; pageNo <= MAX_PAGES; pageNo++) {
        const request = record.requests?.[`initial_${pageNo}`];
        if (!request) return { pageNo };
        if (request.status !== 'OK') return null;
    }
    return null;
}

async function planRecords(runs, dayRun) {
    if (!dayRun.targetIds?.length) return [];
    const records = await runs.find({ _id: { $in: dayRun.targetIds } }).toArray();
    const byId = new Map(records.map((record) => [record._id, record]));
    return dayRun.targetIds.map((id) => byId.get(id)).filter(Boolean);
}

/** Count persisted outcomes separately from this invocation's request counters. */
export async function inspectRefreshPlans(db, plans) {
    const runs = db.collection('hospitalImportRuns');
    const saved = await runs
        .find({
            _id: { $in: plans.map((plan) => `registered-basic-refresh-run:${plan.scheduledDate}`) }
        })
        .project({ scheduledDate: 1, targetIds: 1 })
        .toArray();
    const byDate = new Map(saved.map((plan) => [plan.scheduledDate, plan]));
    const targetIds = new Set(
        saved.flatMap((plan) => Array.isArray(plan.targetIds) ? plan.targetIds : [])
    );
    const records = targetIds.size
        ? await runs.find({ _id: { $in: [...targetIds] } })
            .project({ status: 1, retryClaimedAt: 1, requests: 1 })
            .toArray()
        : [];
    const byId = new Map(records.map((record) => [record._id, record]));
    function counts(ids) {
        let unresolvedCount = 0;
        let pendingRetryCount = 0;
        for (const id of new Set(ids)) {
            const record = byId.get(id);
            if (record && ['UPDATED', 'SKIPPED'].includes(record.status)) continue;
            // A missing/legacy checkpoint must not silently become a completed hospital.
            unresolvedCount++;
            if (
                record &&
                !TERMINAL.includes(record.status) &&
                record.status !== 'MATCHED' &&
                !record.retryClaimedAt &&
                Object.entries(record.requests ?? {}).some(
                    ([key, request]) =>
                        key.startsWith('initial_') && ['FAILED', 'CLAIMED'].includes(request.status)
                )
            )
                pendingRetryCount++;
        }
        return { unresolvedCount, pendingRetryCount };
    }
    const unknown = { unresolvedCount: null, pendingRetryCount: null };
    const states = plans.map((plan) => {
        const savedPlan = byDate.get(plan.scheduledDate);
        return {
            ...plan,
            ...(Array.isArray(savedPlan?.targetIds) ? counts(savedPlan.targetIds) : unknown)
        };
    });
    return {
        // Sunday and an unfinished weekday can reference the same checkpoint.
        ...(states.some((plan) => plan.unresolvedCount === null) ? unknown : counts(targetIds)),
        plans: states
    };
}

/** Discover the original logical dates; never derive their region/week from today's clock. */
export async function pendingRefreshPlans(db, now = new Date()) {
    const runs = db.collection('hospitalImportRuns');
    const saved = await runs
        .find({ kind: RUN_KIND, scheduledDate: { $exists: true } })
        .sort({ scheduledDate: 1 })
        .toArray();
    const pending = [];
    for (const dayRun of saved) {
        let plan;
        try {
            plan = refreshPlan(dayRun.day, dayRun.scheduledDate, now);
        } catch (error) {
            if (error instanceof RefreshError) continue;
            throw error;
        }
        const records = await planRecords(runs, dayRun);
        if (
            dayRun.plannedTargets ||
            records.some((record) => nextAction(record, plan.sunday, plan.scheduledDate))
        )
            pending.push({ day: plan.day, scheduledDate: plan.scheduledDate });
    }
    return pending;
}

async function prepareDayRun(db, plan, expiresAt, apply) {
    const runs = db.collection('hospitalImportRuns');
    const dayId = `registered-basic-refresh-run:${plan.scheduledDate}`;
    let dayRun = await runs.findOne({ _id: dayId });
    if (!dayRun?.targetIds) {
        let targets,
            missingRegionCount = 0;
        if (plan.sunday) {
            const candidates = await runs
                .find({ kind: KIND, weekStartKst: plan.weekStartKst, status: { $nin: TERMINAL } })
                .limit(MAX_TARGETS + 1)
                .toArray();
            if (candidates.length > MAX_TARGETS) fail('too_many_refresh_targets');
            targets = candidates.filter((record) => nextAction(record, true));
        } else {
            const selection = await selectedTargets(db, plan);
            missingRegionCount = selection.missingRegionCount;
            targets = selection.targets.map((target) => ({
                _id: `registered-basic-refresh:${plan.weekStartKst}:${digest(target.snapshot)}`,
                kind: KIND,
                weekStartKst: plan.weekStartKst,
                initialDate: plan.scheduledDate,
                status: 'PENDING',
                snapshot: target.snapshot,
                query: target.query,
                baseline: target.baseline,
                requests: {},
                registeredRefreshExpiresAt: expiresAt
            }));
        }
        const savedPlan = {
            kind: RUN_KIND,
            day: plan.day,
            scheduledDate: plan.scheduledDate,
            weekStartKst: plan.weekStartKst,
            status: 'PLANNING',
            targetIds: targets.map((target) => target._id),
            plannedTargets: plan.sunday ? [] : targets,
            missingRegionCount,
            registeredRefreshExpiresAt: expiresAt
        };
        if (!apply) return { ...savedPlan, records: targets };
        try {
            await runs.updateOne(
                { _id: dayId, targetIds: { $exists: false } },
                { $set: savedPlan },
                { upsert: true }
            );
        } catch (error) {
            if (error.code !== 11000) throw error;
        }
        dayRun = await runs.findOne({ _id: dayId });
    }
    if (apply && dayRun.plannedTargets) {
        if (dayRun.plannedTargets.length) {
            try {
                await runs.bulkWrite(
                    dayRun.plannedTargets.map((record) => ({
                        updateOne: {
                            filter: { _id: record._id },
                            update: { $setOnInsert: record },
                            upsert: true
                        }
                    })),
                    { ordered: false }
                );
            } catch (error) {
                if (
                    !error.writeErrors?.length ||
                    error.writeErrors.some((item) => item.code !== 11000)
                )
                    throw error;
            }
        }
        await runs.updateOne(
            { _id: dayId, status: 'PLANNING' },
            { $set: { status: 'READY' }, $unset: { plannedTargets: '' } }
        );
        dayRun = await runs.findOne({ _id: dayId });
    }
    return { ...dayRun, records: await planRecords(runs, dayRun) };
}

/** Freeze today's selection before an older plan can stop the outer runner. No API requests. */
export async function prepareRefreshPlan(
    db,
    { day, scheduledDate, now = new Date(), apply = false }
) {
    const plan = refreshPlan(day, scheduledDate, now);
    await requireRegisteredStorage(db);
    const expiresAt = new Date(
        new Date(`${plan.weekStartKst}T00:00:00+09:00`).getTime() + 21 * DAY
    );
    if (apply)
        await db
            .collection('hospitalImportRuns')
            .createIndex(
                { registeredRefreshExpiresAt: 1 },
                { expireAfterSeconds: 0, name: 'registered_basic_refresh_ttl_v1' }
            );
    const dayRun = await prepareDayRun(db, plan, expiresAt, apply);
    return { day, scheduledDate, targetCount: dayRun.targetIds.length };
}

export async function refreshRegisteredHospitals(
    db,
    {
        day,
        scheduledDate,
        now = new Date(),
        apply = false,
        batchSize = MAX_BATCH_SIZE,
        fetchPage = pythonPage,
        onStep = async () => {},
        clock = () => new Date()
    }
) {
    const plan = refreshPlan(day, scheduledDate, now);
    if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_BATCH_SIZE)
        fail('invalid_refresh_batch_size');
    await requireRegisteredStorage(db);
    const runs = db.collection('hospitalImportRuns');
    const expiresAt = new Date(
        new Date(`${plan.weekStartKst}T00:00:00+09:00`).getTime() + 21 * DAY
    );
    if (apply)
        await runs.createIndex(
            { registeredRefreshExpiresAt: 1 },
            { expireAfterSeconds: 0, name: 'registered_basic_refresh_ttl_v1' }
        );
    const dayRun = await prepareDayRun(db, plan, expiresAt, apply);
    const targets = dayRun.records.filter((record) =>
        nextAction(record, plan.sunday, plan.scheduledDate)
    );
    const summary = {
        day,
        scheduledDate,
        weekStartKst: plan.weekStartKst,
        apply,
        batchSize,
        targetCount: dayRun.targetIds.length,
        processedCount: 0,
        updatedCount: 0,
        failedCount: 0,
        skippedCount: 0,
        requestCount: 0,
        retryCount: 0,
        quotaStopped: false,
        remainingCount: targets.length,
        hasMore: targets.length > 0,
        missingRegionCount: dayRun.missingRegionCount
    };
    if (!apply) return summary;
    await onStep('plan_saved', dayRun);
    let quotaStopped = false;
    const quotaFor = async (instant) => {
        const date = new Date(instant.getTime() + KST).toISOString().slice(0, 10);
        const id = `registered-basic-refresh-quota:${date}`;
        const stopped =
            Boolean((await runs.findOne({ _id: id }))?.quotaStopped) ||
            (dayRun.quotaStopped && (dayRun.quotaStoppedOn ?? scheduledDate) === date);
        return { id, date, stopped };
    };
    for (const target of targets) {
        if (summary.processedCount >= batchSize || summary.requestCount >= batchSize) break;
        refreshPlan(day, scheduledDate, clock());
        let record = await runs.findOne({ _id: target._id });
        const action = record && nextAction(record, plan.sunday, plan.scheduledDate);
        if (!action) continue;
        summary.processedCount++;
        await onStep('target_claimed', record);
        if (!record.snapshot || !(await stillOwned(db, record.snapshot))) {
            await finish(runs, record, 'SKIPPED', 'ownership_changed');
            summary.skippedCount++;
            continue;
        }
        if (action.apply) {
            refreshPlan(day, scheduledDate, clock());
            if (await applyPrepared(db, record)) summary.updatedCount++;
            else summary.skippedCount++;
            continue;
        }
        let expectedTotal = record.totalCount;
        for (let pageNo = action.pageNo; pageNo <= MAX_PAGES; pageNo++) {
            if (summary.requestCount >= batchSize) break;
            const instant = clock();
            refreshPlan(day, scheduledDate, instant);
            if (!(await stillOwned(db, record.snapshot))) {
                await finish(runs, record, 'SKIPPED', 'ownership_changed');
                summary.skippedCount++;
                break;
            }
            let quota = await quotaFor(instant);
            if (quota.stopped) {
                quotaStopped = true;
                break;
            }
            const key = `${plan.sunday ? 'sunday' : 'initial'}_${pageNo}`;
            const token = randomUUID();
            const previousToken = record.token;
            const claimed = await runs.updateOne(
                {
                    _id: record._id,
                    status: { $nin: [...TERMINAL, 'MATCHED'] },
                    [`requests.${key}`]: { $exists: false },
                    ...(plan.sunday ? { retryClaimedAt: { $exists: false } } : {})
                },
                {
                    $set: {
                        [`requests.${key}`]: {
                            pageNo,
                            status: 'CLAIMED',
                            requestedDate: quota.date
                        },
                        status: 'RUNNING',
                        token,
                        ...(plan.sunday ? { retryClaimedAt: instant } : {})
                    }
                }
            );
            if (!claimed.modifiedCount) break;
            record.token = token;
            await onStep('request_claimed', record);
            const requestInstant = clock();
            refreshPlan(day, scheduledDate, requestInstant);
            const requestQuota = await quotaFor(requestInstant);
            if (requestQuota.stopped) {
                // No HTTP call occurred: release only this claim without consuming a Sunday retry.
                await runs.updateOne(
                    { _id: record._id, token, [`requests.${key}.status`]: 'CLAIMED' },
                    {
                        $set: {
                            status: record.status,
                            ...(previousToken ? { token: previousToken } : {})
                        },
                        $unset: {
                            [`requests.${key}`]: '',
                            ...(!previousToken ? { token: '' } : {}),
                            ...(plan.sunday ? { retryClaimedAt: '' } : {})
                        }
                    }
                );
                quotaStopped = true;
                break;
            }
            if (requestQuota.date !== quota.date)
                await runs.updateOne(
                    { _id: record._id, token },
                    { $set: { [`requests.${key}.requestedDate`]: requestQuota.date } }
                );
            quota = requestQuota;
            summary.requestCount++;
            if (plan.sunday) summary.retryCount++;
            let response;
            try {
                response = checkedResponse(
                    await fetchPage({
                        ...record.query,
                        externalId: record.snapshot.externalId,
                        pageNo,
                        numOfRows: 100
                    }),
                    pageNo
                );
            } catch {
                response = { ok: false, reason: 'worker_failed' };
            }
            if (response.ok && expectedTotal != null && response.totalCount !== expectedTotal)
                response = { ok: false, reason: 'page_total_changed' };
            let prepared;
            if (response.ok && response.matched) {
                try {
                    prepared = basicUpdate(
                        response.matched,
                        record.snapshot,
                        record.query,
                        response.fetchedAt
                    );
                } catch (error) {
                    response = {
                        ok: false,
                        reason: error instanceof RefreshError ? error.code : 'invalid_basic_fields'
                    };
                }
            }
            if (response.ok && !prepared && (pageNo * 100 >= response.totalCount || plan.sunday))
                response = {
                    ok: false,
                    reason:
                        pageNo * 100 < response.totalCount
                            ? 'continuation_deferred'
                            : 'identity_not_found'
                };
            if (!response.ok) {
                const quotaFailure =
                    response.reason === 'upstream_call_limit' ||
                    ['22', '23'].includes(response.resultCode);
                const saveFailure = async (session) => {
                    const options = session ? { session } : {};
                    await runs.updateOne(
                        { _id: record._id, token },
                        {
                            $set: {
                                status: 'FAILED',
                                reason: response.reason,
                                [`requests.${key}`]: {
                                    pageNo,
                                    status: 'FAILED',
                                    reason: response.reason,
                                    requestedDate: quota.date,
                                    ...(response.resultCode
                                        ? { resultCode: response.resultCode }
                                        : {})
                                }
                            }
                        },
                        options
                    );
                    if (quotaFailure) {
                        await runs.updateOne(
                            { _id: quota.id },
                            {
                                $set: {
                                    kind: 'REGISTERED_BASIC_REFRESH_QUOTA',
                                    quotaStopped: true,
                                    registeredRefreshExpiresAt: expiresAt
                                }
                            },
                            { ...options, upsert: true }
                        );
                        await runs.updateOne(
                            { _id: dayRun._id },
                            { $set: { quotaStopped: true, quotaStoppedOn: quota.date } },
                            options
                        );
                    }
                };
                if (quotaFailure) {
                    const session = db.client.startSession();
                    try {
                        await session.withTransaction(() => saveFailure(session), {
                            readConcern: { level: 'snapshot' },
                            writeConcern: { w: 'majority' }
                        });
                    } finally {
                        await session.endSession();
                    }
                    quotaStopped = true;
                } else await saveFailure();
                if (plan.sunday) await finish(runs, record, 'EXHAUSTED', response.reason);
                summary.failedCount++;
                break;
            }
            expectedTotal ??= response.totalCount;
            await runs.updateOne(
                { _id: record._id, token },
                {
                    $set: {
                        status: prepared ? 'MATCHED' : 'RUNNING',
                        totalCount: expectedTotal,
                        [`requests.${key}`]: { pageNo, status: 'OK', requestedDate: quota.date },
                        ...(prepared ? { prepared } : {})
                    }
                }
            );
            await onStep('response_saved', record);
            refreshPlan(day, scheduledDate, clock());
            if (prepared) {
                record.prepared = prepared;
                if (await applyPrepared(db, record)) summary.updatedCount++;
                else summary.skippedCount++;
                break;
            }
        }
        if (quotaStopped) break;
    }
    const remaining = (await planRecords(runs, dayRun)).filter((record) =>
        nextAction(record, plan.sunday, plan.scheduledDate)
    );
    summary.remainingCount = remaining.length;
    summary.quotaStopped = quotaStopped || (await quotaFor(clock())).stopped;
    summary.hasMore = remaining.length > 0 && !summary.quotaStopped;
    await runs.updateOne(
        { _id: dayRun._id },
        {
            $set: {
                status:
                    remaining.length === 0
                        ? 'COMPLETE'
                        : summary.quotaStopped
                          ? 'PAUSED_QUOTA'
                          : 'READY',
                remainingCount: remaining.length,
                lastBatchAt: clock()
            }
        }
    );
    return summary;
}

export function pythonPage(request) {
    return new Promise((resolve) => {
        const env = {};
        for (const [key, value] of Object.entries(process.env))
            if (/^(PATH|SystemRoot|SystemDrive|TEMP|TMP|HOME|USERPROFILE|LANG|LC_ALL)$/i.test(key))
                env[key] = value;
        env.HIRA_HOSPITAL_KEY = process.env.HIRA_HOSPITAL_KEY ?? '';
        env.PYTHONIOENCODING = 'utf-8';
        const child = spawn(
            process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3'),
            [path.join(ROOT, 'scripts/fetch-registered-hospital-basics.py')],
            { env, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }
        );
        let output = '',
            settled = false;
        const done = (result) => {
            if (!settled) {
                settled = true;
                clearTimeout(timer);
                resolve(result);
            }
        };
        const timer = setTimeout(() => {
            child.kill();
            done({ ok: false, reason: 'worker_timeout' });
        }, 25_000);
        child.stdout.setEncoding('utf8');
        child.stdout.on('data', (data) => {
            output += data;
            if (output.length > 64_000) {
                child.kill();
                done({ ok: false, reason: 'worker_response_too_large' });
            }
        });
        child.on('error', () => done({ ok: false, reason: 'worker_start_failed' }));
        child.on('close', (code) => {
            try {
                done(code === 0 ? JSON.parse(output) : { ok: false, reason: 'worker_failed' });
            } catch {
                done({ ok: false, reason: 'invalid_worker_response' });
            }
        });
        child.stdin.on('error', () => {});
        child.stdin.end(JSON.stringify(request));
    });
}

async function main() {
    const args = process.argv.slice(2),
        options = {};
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--apply') options.apply = true;
        else if (
            ['--day', '--scheduled-date', '--result-file', '--batch-size'].includes(arg) &&
            args[i + 1]
        )
            options[arg.slice(2)] = args[++i];
        else fail('invalid_arguments');
    }
    let client, summary;
    try {
        refreshPlan(options.day, options['scheduled-date']);
        if (!process.env.MONGODB_URI || (options.apply && !process.env.HIRA_HOSPITAL_KEY))
            fail('missing_refresh_configuration');
        client = new MongoClient(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15_000 });
        await client.connect();
        summary = await refreshRegisteredHospitals(client.db(), {
            day: options.day,
            scheduledDate: options['scheduled-date'],
            apply: options.apply,
            batchSize:
                options['batch-size'] == null ? MAX_BATCH_SIZE : Number(options['batch-size'])
        });
    } catch (error) {
        summary = {
            day: options.day ?? null,
            scheduledDate: options['scheduled-date'] ?? null,
            status: 'ERROR',
            reason: error instanceof RefreshError ? error.code : 'registered_refresh_failed'
        };
        process.exitCode = 1;
    } finally {
        if (client) await client.close();
    }
    if (options['result-file']) {
        const file = path.resolve(options['result-file']);
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, JSON.stringify(summary, null, 2) + '\n');
    }
    console.log(JSON.stringify(summary));
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
    main().catch(() => {
        console.error('registered_refresh_failed');
        process.exitCode = 1;
    });
