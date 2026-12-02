import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { MongoClient } from 'mongodb';
import { buildBulkHospitalPlan, RECEIPTS } from './seed-bulk-hospitals.mjs';

function fail(reason) {
    throw new Error(reason);
}
function canonical(value) {
    if (value instanceof Date) return { $date: value.toISOString() };
    if (Array.isArray(value)) return value.map(canonical);
    if (value !== null && typeof value === 'object')
        return Object.fromEntries(
            Object.keys(value)
                .sort()
                .map((key) => [key, canonical(value[key])])
        );
    return value;
}
function hash(value) {
    return createHash('sha256')
        .update(JSON.stringify(canonical(value)))
        .digest('hex');
}
function uuid(...parts) {
    const bytes = createHash('md5').update(parts.join('\n')).digest();
    bytes[6] = (bytes[6] & 15) | 48;
    bytes[8] = (bytes[8] & 63) | 128;
    const value = bytes.toString('hex');
    return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}
function validId(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
}
function expectedUser(plan, hospital) {
    return uuid('temporary-hospital-user', plan.batchId, hospital.hospitalId);
}
function expectedReceipt(plan, hospital) {
    return uuid('hospital-seed-receipt', plan.batchId, hospital.hospitalId);
}
function expectedDoctors(plan, hospital) {
    return hospital.departments
        .flatMap((department) =>
            [1, 2, 3, 4].map((ordinal) =>
                uuid(
                    'temporary-hospital-doctor',
                    plan.batchId,
                    hospital.hospitalId,
                    department.code,
                    String(ordinal)
                )
            )
        )
        .sort();
}
function sameIds(a, b) {
    return (
        Array.isArray(a) &&
        a.length === b.length &&
        [...a].sort().every((id, index) => id === b[index])
    );
}
function entryHash(plan, hospital) {
    return hash({ batchId: plan.batchId, schedulePlan: plan.originalPlan.schedulePlan, hospital });
}

export function buildHospitalPrunePlan(
    originalInput,
    { keepHospitalIds, quota = 20, reason = 'regional-quota-20' } = {}
) {
    const originalPlan = buildBulkHospitalPlan(originalInput);
    if (originalInput.planHash && originalInput.planHash !== originalPlan.planHash)
        fail('original_plan_hash_mismatch');
    if (
        !Array.isArray(keepHospitalIds) ||
        !keepHospitalIds.length ||
        keepHospitalIds.length > 20000 ||
        keepHospitalIds.some((id) => !validId(id)) ||
        new Set(keepHospitalIds).size !== keepHospitalIds.length
    )
        fail('explicit_unique_keep_hospital_ids_required');
    if (quota !== 20 || reason !== 'regional-quota-20')
        fail('only_authorized_regional_quota_20_pruning_is_supported');
    const keepIds = [...keepHospitalIds].sort(),
        keep = new Set(keepIds);
    const hospitals = originalPlan.hospitals.filter(
        (hospital) => !hospital.existingRegistration && !keep.has(hospital.hospitalId)
    );
    const identity = {
        schemaVersion: 1,
        batchId: originalPlan.batchId,
        originalPlanHash: originalPlan.planHash,
        keepHospitalIds: keepIds,
        quota,
        reason,
        hospitalIds: hospitals.map((hospital) => hospital.hospitalId)
    };
    return { ...identity, prunePlanHash: hash(identity), originalPlan, hospitals };
}
function trustedPlan(input) {
    const plan = buildHospitalPrunePlan(input.originalPlan, input);
    if (input.prunePlanHash !== plan.prunePlanHash) fail('prune_plan_hash_mismatch');
    return plan;
}
async function workers(items, count, operation) {
    if (!Number.isInteger(count) || count < 1 || count > 4) fail('workers_must_be_between_1_and_4');
    let index = 0;
    const results = new Array(items.length);
    await Promise.all(
        Array.from({ length: Math.min(count, items.length) }, async () => {
            while (index < items.length) {
                const current = index++;
                results[current] = await operation(items[current]);
            }
        })
    );
    return results;
}

async function presentHospitals(db, plan) {
    const ids = plan.hospitalIds;
    if (!ids.length) return new Set();
    const [receipts, accounts, registrations, doctors] = await Promise.all([
        db
            .collection(RECEIPTS)
            .find(
                { batchId: plan.batchId, hospitalId: { $in: ids } },
                { projection: { hospitalId: 1 } }
            )
            .toArray(),
        db
            .collection('users')
            .find(
                { seedBatchId: plan.batchId, hospitalId: { $in: ids } },
                { projection: { hospitalId: 1 } }
            )
            .toArray(),
        db
            .collection('hospitalRegistrations')
            .find({ seedBatchId: plan.batchId, _id: { $in: ids } }, { projection: { _id: 1 } })
            .toArray(),
        db
            .collection('doctors')
            .distinct('hospitalId', { seedBatchId: plan.batchId, hospitalId: { $in: ids } })
    ]);
    return new Set([
        ...receipts.map((row) => row.hospitalId),
        ...accounts.map((row) => row.hospitalId),
        ...registrations.map((row) => row._id),
        ...doctors
    ]);
}

function equalValue(first, second) {
    return (
        first === second ||
        (first !== null &&
            typeof first === 'object' &&
            typeof first.equals === 'function' &&
            first.equals(second))
    );
}
function cacheFilter(query) {
    const predicates = Object.entries(query).map(([field, value]) => {
        if (field === '$or' && Array.isArray(value)) {
            const alternatives = value.map(cacheFilter);
            return (row) => alternatives.some((match) => match(row));
        }
        if (field.startsWith('$')) fail('unsupported_preflight_cache_filter');
        if (value !== null && typeof value === 'object') {
            if (Object.keys(value).length !== 1 || !Array.isArray(value.$in))
                fail('unsupported_preflight_cache_filter');
            const primitives = new Set(
                value.$in.filter((item) => item === null || typeof item !== 'object')
            );
            const objects = value.$in.filter((item) => item !== null && typeof item === 'object');
            return (row) =>
                primitives.has(row[field]) || objects.some((item) => equalValue(item, row[field]));
        }
        return (row) => equalValue(row[field], value);
    });
    return (row) => predicates.every((match) => match(row));
}

/** A read-only adapter for the unchanged per-hospital checks; never used by a write transaction. */
async function preflightCache(db, plan, hospitals) {
    const hospitalIds = hospitals.map((hospital) => hospital.hospitalId),
        userIds = hospitals.map((hospital) => expectedUser(plan, hospital));
    const receiptIds = hospitals.map((hospital) => expectedReceipt(plan, hospital));
    const plannedDoctorIds = hospitals.flatMap((hospital) => expectedDoctors(plan, hospital));
    const [receipts, registrations, users, doctors] = await Promise.all([
        db
            .collection(RECEIPTS)
            .find({ _id: { $in: receiptIds } })
            .toArray(),
        db
            .collection('hospitalRegistrations')
            .find({ _id: { $in: hospitalIds } })
            .toArray(),
        db
            .collection('users')
            .find({ _id: { $in: userIds } })
            .toArray(),
        db
            .collection('doctors')
            .find({
                $or: [{ hospitalId: { $in: hospitalIds } }, { _id: { $in: plannedDoctorIds } }]
            })
            .toArray()
    ]);
    const doctorIds = [...new Set([...plannedDoctorIds, ...doctors.map((doctor) => doctor._id)])];
    const slots = await db
        .collection('timeSlots')
        .find({ doctorId: { $in: doctorIds } })
        .toArray();
    const reservations = await db
        .collection('reservations')
        .find(
            {
                $or: [
                    { hospitalId: { $in: hospitalIds } },
                    { doctorId: { $in: doctorIds } },
                    { slotId: { $in: slots.map((slot) => slot._id) } },
                    { userId: { $in: userIds } }
                ]
            },
            { projection: { _id: 1, hospitalId: 1, doctorId: 1, slotId: 1, userId: 1 } }
        )
        .toArray();
    const rows = {
        [RECEIPTS]: receipts,
        hospitalRegistrations: registrations,
        users,
        doctors,
        timeSlots: slots,
        reservations
    };
    return {
        collection(name) {
            if (!Object.hasOwn(rows, name)) fail('unsupported_preflight_cache_collection');
            const find = (query, options) => {
                if (options?.session) fail('preflight_cache_cannot_use_a_transaction');
                return rows[name].filter(cacheFilter(query));
            };
            return {
                async findOne(query, options) {
                    return find(query, options)[0] ?? null;
                },
                find(query, options) {
                    const result = find(query, options);
                    return {
                        sort(order) {
                            if (Object.keys(order).length !== 1 || order._id !== 1)
                                fail('unsupported_preflight_cache_sort');
                            result.sort((a, b) => (a._id < b._id ? -1 : a._id > b._id ? 1 : 0));
                            return this;
                        },
                        async toArray() {
                            return result;
                        }
                    };
                }
            };
        }
    };
}

/** Reads full documents only for hashing; no passwords or private document bodies are returned. */
async function inspectHospital(db, plan, hospital, session) {
    const options = { session },
        userId = expectedUser(plan, hospital),
        receiptId = expectedReceipt(plan, hospital),
        expectedDoctorIds = expectedDoctors(plan, hospital);
    const receipt = await db.collection(RECEIPTS).findOne({ _id: receiptId }, options);
    const registration = await db
        .collection('hospitalRegistrations')
        .findOne({ _id: hospital.hospitalId }, options);
    const user = await db.collection('users').findOne({ _id: userId }, options);
    const doctors = await db
        .collection('doctors')
        .find(
            { $or: [{ hospitalId: hospital.hospitalId }, { _id: { $in: expectedDoctorIds } }] },
            options
        )
        .sort({ _id: 1 })
        .toArray();
    const doctorIds = [...new Set([...expectedDoctorIds, ...doctors.map((row) => row._id)])].sort();
    const slots = await db
        .collection('timeSlots')
        .find({ doctorId: { $in: doctorIds } }, options)
        .sort({ _id: 1 })
        .toArray();
    const reservation = await db.collection('reservations').findOne(
        {
            $or: [
                { hospitalId: hospital.hospitalId },
                { doctorId: { $in: doctorIds } },
                { slotId: { $in: slots.map((row) => row._id) } },
                { userId }
            ]
        },
        { ...options, projection: { _id: 1 } }
    );
    if (reservation) fail('reservation_or_history_exists');
    if (
        !receipt ||
        receipt.batchId !== plan.batchId ||
        receipt.hospitalId !== hospital.hospitalId ||
        receipt.userId !== userId ||
        receipt.existingRegistration !== false ||
        receipt.entryHash !== entryHash(plan, hospital) ||
        !sameIds(receipt.doctorIds, expectedDoctorIds)
    )
        fail('seed_receipt_identity_mismatch');
    if (receipt.removedAt) {
        if (registration || user || doctors.length || slots.length)
            fail('removed_receipt_has_remaining_records');
        return { hospitalId: hospital.hospitalId, status: 'alreadyRemoved', receiptId };
    }
    if (
        !registration ||
        registration.status !== 'ACTIVE' ||
        registration.userId !== userId ||
        registration.businessNumber !== hospital.businessNumber ||
        registration.temporary !== true ||
        registration.seedBatchId !== plan.batchId
    )
        fail('registration_owner_or_seed_scope_changed');
    if (
        !user ||
        user.role !== 'HOSPITAL' ||
        user.authProvider !== 'LOCAL' ||
        user.profileComplete !== true ||
        user.hospitalId !== hospital.hospitalId ||
        user.businessNumber !== hospital.businessNumber ||
        user.temporary !== true ||
        user.seedBatchId !== plan.batchId ||
        user.loginId !== `hospital:${hospital.businessNumber}:${hospital.hospitalId}`
    )
        fail('account_owner_or_seed_scope_changed');
    if (
        !sameIds(
            doctors.map((row) => row._id),
            expectedDoctorIds
        ) ||
        doctors.some(
            (row) =>
                row.hospitalId !== hospital.hospitalId ||
                row.temporary !== true ||
                row.seedBatchId !== plan.batchId
        )
    )
        fail('nonbatch_added_or_missing_doctors');
    if (
        slots.some(
            (row) =>
                row.seedBatchId !== plan.batchId ||
                row.reservedCount !== 0 ||
                row.isVirtual !== false
        )
    )
        fail('manual_or_nonempty_time_slots');
    const counts = {
        users: 1,
        registrations: 1,
        doctors: doctors.length,
        slots: slots.length,
        receiptsToTombstone: 1
    };
    const snapshotHash = hash({
        hospitalId: hospital.hospitalId,
        receipt,
        registration,
        user,
        doctors,
        slots
    });
    return {
        hospitalId: hospital.hospitalId,
        status: 'candidate',
        userId,
        receiptId,
        doctorIds: doctors.map((row) => row._id),
        slotIds: slots.map((row) => row._id),
        counts,
        snapshotHash
    };
}

function snapshotIdentity(snapshot) {
    return {
        batchId: snapshot.batchId,
        prunePlanHash: snapshot.prunePlanHash,
        candidates: snapshot.candidates,
        protected: snapshot.protected,
        absent: snapshot.absent,
        alreadyRemoved: snapshot.alreadyRemoved,
        totals: snapshot.totals
    };
}
export async function preflightHospitalPrune(db, planInput, { workers: concurrency = 4 } = {}) {
    await (await import('./hospital-storage-guard.mjs')).requireLegacyHospitalStorage(db);
    const plan = trustedPlan(planInput),
        present = await presentHospitals(db, plan);
    const existing = plan.hospitals.filter((hospital) => present.has(hospital.hospitalId)),
        groups = [];
    for (let index = 0; index < existing.length; index += 100)
        groups.push(existing.slice(index, index + 100));
    const grouped = await workers(groups, concurrency, async (group) => {
        const cache = await preflightCache(db, plan, group),
            results = [];
        for (const hospital of group) {
            try {
                results.push(await inspectHospital(cache, plan, hospital));
            } catch (error) {
                if (error?.name?.startsWith('Mongo')) throw error;
                results.push({
                    hospitalId: hospital.hospitalId,
                    status: 'protected',
                    reason: error.message
                });
            }
        }
        return results;
    });
    const inspect = grouped.flat();
    const candidates = inspect.filter((row) => row.status === 'candidate'),
        protectedHospitals = inspect.filter((row) => row.status === 'protected');
    const alreadyRemoved = inspect.filter((row) => row.status === 'alreadyRemoved'),
        absent = plan.hospitals
            .filter((hospital) => !present.has(hospital.hospitalId))
            .map((hospital) => hospital.hospitalId);
    const totals = {
        hospitals: candidates.length,
        users: 0,
        registrations: 0,
        doctors: 0,
        slots: 0,
        receiptsToTombstone: 0
    };
    for (const candidate of candidates)
        for (const [key, count] of Object.entries(candidate.counts)) totals[key] += count;
    const snapshot = {
        batchId: plan.batchId,
        prunePlanHash: plan.prunePlanHash,
        candidates,
        protected: protectedHospitals,
        absent,
        alreadyRemoved,
        totals
    };
    return {
        ...snapshot,
        snapshotHash: hash(snapshotIdentity(snapshot)),
        checkedAt: new Date().toISOString()
    };
}

async function removeHospital(client, db, plan, hospital, expected) {
    const session = client.startSession();
    try {
        return await session.withTransaction(
            async () => {
                const current = await inspectHospital(db, plan, hospital, session);
                if (
                    current.status !== 'candidate' ||
                    current.snapshotHash !== expected.snapshotHash ||
                    hash(current) !== hash(expected)
                )
                    fail('hospital_snapshot_changed');
                const options = { session },
                    batch = plan.batchId,
                    userId = current.userId;
                const registrationFilter = {
                    _id: hospital.hospitalId,
                    userId,
                    businessNumber: hospital.businessNumber,
                    status: 'ACTIVE',
                    temporary: true,
                    seedBatchId: batch
                };
                const userFilter = {
                    _id: userId,
                    hospitalId: hospital.hospitalId,
                    businessNumber: hospital.businessNumber,
                    role: 'HOSPITAL',
                    temporary: true,
                    seedBatchId: batch
                };
                const doctorFilter = {
                    _id: { $in: current.doctorIds },
                    hospitalId: hospital.hospitalId,
                    temporary: true,
                    seedBatchId: batch
                };
                // These are the same documents written by hospital management and reservation transactions.
                if (
                    (
                        await db
                            .collection('hospitalRegistrations')
                            .updateOne(
                                registrationFilter,
                                { $inc: { managementVersion: 1 } },
                                options
                            )
                    ).matchedCount !== 1
                )
                    fail('registration_changed_during_prune');
                if (
                    (
                        await db
                            .collection('users')
                            .updateOne(userFilter, { $inc: { pruningVersion: 1 } }, options)
                    ).matchedCount !== 1
                )
                    fail('account_changed_during_prune');
                if (
                    (
                        await db
                            .collection('doctors')
                            .updateMany(doctorFilter, { $inc: { bookingVersion: 1 } }, options)
                    ).matchedCount !== current.doctorIds.length
                )
                    fail('doctors_changed_during_prune');
                const slotFilter = {
                    _id: { $in: current.slotIds },
                    doctorId: { $in: current.doctorIds },
                    seedBatchId: batch,
                    reservedCount: 0,
                    isVirtual: false
                };
                if (
                    (await db.collection('timeSlots').deleteMany(slotFilter, options))
                        .deletedCount !== current.slotIds.length
                )
                    fail('slots_changed_during_prune');
                if (
                    (await db.collection('doctors').deleteMany(doctorFilter, options))
                        .deletedCount !== current.doctorIds.length
                )
                    fail('doctors_changed_during_prune');
                if (
                    (await db.collection('users').deleteOne(userFilter, options)).deletedCount !== 1
                )
                    fail('account_changed_during_prune');
                if (
                    (
                        await db
                            .collection('hospitalRegistrations')
                            .deleteOne(registrationFilter, options)
                    ).deletedCount !== 1
                )
                    fail('registration_changed_during_prune');
                const receiptFilter = {
                    _id: current.receiptId,
                    batchId: batch,
                    hospitalId: hospital.hospitalId,
                    userId,
                    existingRegistration: false,
                    entryHash: entryHash(plan, hospital),
                    removedAt: { $exists: false }
                };
                const removedAt = new Date();
                if (
                    (
                        await db.collection(RECEIPTS).updateOne(
                            receiptFilter,
                            {
                                $set: {
                                    status: 'REMOVED',
                                    removedAt,
                                    removalReason: plan.reason,
                                    retainedRegionalQuota: plan.quota,
                                    removalSnapshotHash: current.snapshotHash,
                                    removalPlanHash: plan.prunePlanHash,
                                    removedCounts: current.counts
                                }
                            },
                            options
                        )
                    ).matchedCount !== 1
                )
                    fail('receipt_changed_during_prune');
                return {
                    hospitalId: hospital.hospitalId,
                    status: 'removed',
                    counts: current.counts
                };
            },
            {
                readConcern: { level: 'snapshot' },
                writeConcern: { w: 'majority' },
                maxCommitTimeMS: 30000
            }
        );
    } finally {
        await session.endSession();
    }
}

export async function applyHospitalPrune(
    client,
    db,
    planInput,
    { confirmationToken, preflightSnapshot, workers: concurrency = 4, onProgress } = {}
) {
    const plan = trustedPlan(planInput);
    if (
        !preflightSnapshot ||
        preflightSnapshot.prunePlanHash !== plan.prunePlanHash ||
        preflightSnapshot.batchId !== plan.batchId ||
        typeof confirmationToken !== 'string' ||
        !/^[a-f0-9]{64}$/.test(confirmationToken) ||
        confirmationToken !== preflightSnapshot.snapshotHash ||
        confirmationToken !== hash(snapshotIdentity(preflightSnapshot))
    )
        fail('exact_preflight_confirmation_required');
    if (preflightSnapshot.protected.length) fail('protected_hospitals_must_be_retained');
    await (await import('./hospital-storage-guard.mjs')).requireLegacyHospitalStorage(db);
    const current = await preflightHospitalPrune(db, plan, { workers: concurrency });
    if (current.snapshotHash !== confirmationToken) fail('preflight_snapshot_changed_no_deletions');
    const byId = new Map(plan.hospitals.map((hospital) => [hospital.hospitalId, hospital]));
    let completed = 0;
    const results = await workers(current.candidates, concurrency, async (candidate) => {
        let result;
        try {
            result = await removeHospital(
                client,
                db,
                plan,
                byId.get(candidate.hospitalId),
                candidate
            );
        } catch (error) {
            result = {
                hospitalId: candidate.hospitalId,
                status: 'protected',
                reason: error?.name?.startsWith('Mongo')
                    ? 'database_transaction_failed'
                    : error.message
            };
        }
        completed++;
        if (onProgress)
            await onProgress({ completed, total: current.candidates.length, ...result });
        return result;
    });
    const removed = results.filter((row) => row.status === 'removed');
    const totals = {
        hospitals: removed.length,
        users: 0,
        registrations: 0,
        doctors: 0,
        slots: 0,
        receiptsToTombstone: 0
    };
    for (const result of removed)
        for (const [key, count] of Object.entries(result.counts)) totals[key] += count;
    return {
        batchId: plan.batchId,
        prunePlanHash: plan.prunePlanHash,
        confirmedSnapshotHash: confirmationToken,
        removed: removed.length,
        protected: results.length - removed.length,
        alreadyRemoved: current.alreadyRemoved.length,
        totals,
        results
    };
}

export async function verifyHospitalPrune(db, planInput, options) {
    const snapshot = await preflightHospitalPrune(db, planInput, options);
    return {
        batchId: snapshot.batchId,
        prunePlanHash: snapshot.prunePlanHash,
        verified: !snapshot.candidates.length && !snapshot.protected.length,
        removed: snapshot.alreadyRemoved.length,
        neverSeeded: snapshot.absent.length,
        remainingCandidates: snapshot.candidates.length,
        protected: snapshot.protected,
        tombstones: snapshot.alreadyRemoved,
        snapshotHash: snapshot.snapshotHash
    };
}

async function main() {
    const { values } = parseArgs({
        options: {
            help: { type: 'boolean' },
            apply: { type: 'boolean', default: false },
            verify: { type: 'boolean', default: false },
            'original-plan': { type: 'string' },
            'keep-ids-file': { type: 'string' },
            'preflight-file': { type: 'string' },
            'confirmation-token': { type: 'string' },
            'expected-database': { type: 'string' },
            output: { type: 'string' },
            workers: { type: 'string', default: '4' }
        }
    });
    if (values.help) {
        console.log(
            'Prune only unused batch-created hospitals outside the final keep list. Default: read-only preflight.\nRequired: --original-plan FILE --keep-ids-file FILE --expected-database NAME\nApply: --apply --preflight-file FILE --confirmation-token SHA256\nVerify: --verify\nOptional: --output FILE --workers 1..4\nConnection: MONGODB_URI environment variable. Back up exact preflight documents privately before apply.'
        );
        return;
    }
    if (
        !process.env.MONGODB_URI ||
        !values['original-plan'] ||
        !values['keep-ids-file'] ||
        !values['expected-database']
    )
        fail('connection_original_plan_keep_ids_and_expected_database_required');
    if (values.apply && values.verify) fail('choose_apply_or_verify');
    const original = JSON.parse(fs.readFileSync(values['original-plan'], 'utf8')),
        keep = JSON.parse(fs.readFileSync(values['keep-ids-file'], 'utf8'));
    const plan = buildHospitalPrunePlan(original, keep),
        options = { workers: Number(values.workers) };
    if (values.apply) {
        options.preflightSnapshot = JSON.parse(fs.readFileSync(values['preflight-file'], 'utf8'));
        options.confirmationToken = values['confirmation-token'];
    }
    const client = new MongoClient(process.env.MONGODB_URI, {
        serverSelectionTimeoutMS: 15000,
        connectTimeoutMS: 15000
    });
    try {
        await client.connect();
        const db = client.db();
        if (db.databaseName !== values['expected-database'])
            fail('database_does_not_match_explicit_target');
        const result = values.apply
            ? await applyHospitalPrune(client, db, plan, options)
            : values.verify
              ? await verifyHospitalPrune(db, plan, options)
              : await preflightHospitalPrune(db, plan, options);
        const evidence = {
            ...result,
            database: db.databaseName,
            mode: values.apply ? 'apply' : values.verify ? 'verify' : 'preflight',
            checkedAt: new Date().toISOString()
        };
        if (values.output)
            fs.writeFileSync(values.output, JSON.stringify(evidence, null, 2), { mode: 0o600 });
        console.log(
            JSON.stringify({
                mode: evidence.mode,
                batchId: result.batchId,
                prunePlanHash: result.prunePlanHash,
                snapshotHash: result.snapshotHash,
                totals: result.totals,
                removed: result.removed,
                protected: Array.isArray(result.protected)
                    ? result.protected.length
                    : result.protected,
                verified: result.verified
            })
        );
        if (
            (Array.isArray(result.protected) ? result.protected.length : result.protected) ||
            result.verified === false
        )
            process.exitCode = 1;
    } finally {
        await client.close();
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main().catch((error) => {
        console.error(
            error?.name?.startsWith('Mongo')
                ? 'Database operation failed; protected hospital data was retained.'
                : error.message
        );
        process.exitCode = 1;
    });
}
