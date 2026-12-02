import { createHash } from 'node:crypto';
import { BSON } from 'mongodb';
import { hospitalFacilityName } from './hospital-name.mjs';
import { requireRegisteredStorage } from './refresh-registered-hospitals.mjs';

const KIND = 'REGISTERED_HOSPITAL_DISPLAY_NAMES_V1';
const SCOPE = { storageVersion: 2, provider: 'HIRA', status: 'ACTIVE' };
const MAX_TARGETS = 10_000;
const text = (value) => typeof value === 'string' && value.trim().length > 0;
const digest = (value) => createHash('sha256').update(BSON.serialize(value)).digest('hex');
const fail = (code) => {
    throw new Error(code);
};
const withoutName = ({ name, ...fields }) => fields;
const nameDigest = (name) => digest({ name });
const planDigest = ({ digest: ignored, ...body }) => digest(body);

function ownerMatches(hospital, owner) {
    return (
        owner?._id === hospital.userId &&
        owner.hospitalId === hospital._id &&
        owner.role === 'HOSPITAL'
    );
}

async function snapshot(db, options = {}) {
    await requireRegisteredStorage(db, options);
    const totalCount = await db.collection('hospitals').countDocuments({}, options);
    const hospitals = await db
        .collection('hospitals')
        .find(SCOPE, options)
        .sort({ _id: 1 })
        .limit(MAX_TARGETS + 1)
        .toArray();
    if (hospitals.length > MAX_TARGETS) fail('normalization_target_limit');
    if (hospitals.some((row) => ![row._id, row.userId, row.externalId, row.name].every(text)))
        fail('normalization_invalid_hospital_identity');
    if (new Set(hospitals.map((row) => row.userId)).size !== hospitals.length)
        fail('normalization_duplicate_owner');
    const owners = await db
        .collection('users')
        .find({ _id: { $in: hospitals.map((row) => row.userId) } }, options)
        .toArray();
    const byId = new Map(owners.map((row) => [row._id, row]));
    for (const row of hospitals)
        if (!ownerMatches(row, byId.get(row.userId))) fail('normalization_owner_mismatch');
    return { totalCount, hospitals, byId };
}

// This read-only plan contains public facility names, IDs and hashes only. Raw API
// fields, contact details, business numbers and credentials never leave snapshot().
export async function planRegisteredHospitalNames(db) {
    const { totalCount, hospitals, byId } = await snapshot(db);
    const targets = hospitals.map((row) => {
        const owner = byId.get(row.userId),
            after = hospitalFacilityName(row.name);
        if (!text(after)) fail('normalization_empty_name');
        const ownerIsFacility = text(owner.name) && hospitalFacilityName(owner.name) === after;
        return {
            hospitalId: row._id,
            userId: row.userId,
            externalId: row.externalId,
            status: row.status,
            before: row.name,
            after,
            hospitalProtectedDigest: digest(withoutName(row)),
            ownerProtectedDigest: digest(withoutName(owner)),
            ownerNameDigest: nameDigest(owner.name),
            // An administrator's personal display name is not a facility name and must
            // neither be exported in the plan nor changed.
            ownerUpdate:
                ownerIsFacility && owner.name !== after ? { before: owner.name, after } : null
        };
    });
    const plan = {
        kind: KIND,
        totalCount,
        targetCount: targets.length,
        excludedCount: totalCount - targets.length,
        hospitalChangeCount: targets.filter((row) => row.before !== row.after).length,
        ownerChangeCount: targets.filter((row) => row.ownerUpdate).length,
        targets
    };
    return { ...plan, digest: planDigest(plan) };
}

function checkPlan(plan) {
    if (
        !plan ||
        plan.kind !== KIND ||
        !Array.isArray(plan.targets) ||
        plan.targets.length > MAX_TARGETS ||
        plan.targetCount !== plan.targets.length ||
        plan.excludedCount !== plan.totalCount - plan.targetCount ||
        plan.digest !== planDigest(plan)
    )
        fail('normalization_invalid_plan');
    if (
        new Set(plan.targets.map((row) => row.hospitalId)).size !== plan.targets.length ||
        new Set(plan.targets.map((row) => row.userId)).size !== plan.targets.length
    )
        fail('normalization_duplicate_plan_identity');
    for (const row of plan.targets) {
        if (
            ![row.hospitalId, row.userId, row.externalId, row.before, row.after].every(text) ||
            row.status !== SCOPE.status ||
            hospitalFacilityName(row.before) !== row.after ||
            [row.hospitalProtectedDigest, row.ownerProtectedDigest, row.ownerNameDigest].some(
                (hash) => !/^[a-f0-9]{64}$/.test(hash)
            ) ||
            (row.ownerUpdate &&
                (!text(row.ownerUpdate.before) ||
                    row.ownerUpdate.after !== row.after ||
                    hospitalFacilityName(row.ownerUpdate.before) !== row.after ||
                    nameDigest(row.ownerUpdate.before) !== row.ownerNameDigest))
        )
            fail('normalization_invalid_plan_target');
    }
    if (
        plan.hospitalChangeCount !==
            plan.targets.filter((row) => row.before !== row.after).length ||
        plan.ownerChangeCount !== plan.targets.filter((row) => row.ownerUpdate).length
    )
        fail('normalization_invalid_plan_counts');
}

async function checkCurrent(db, plan, { session, requireAfter = false } = {}) {
    const { totalCount, hospitals, byId } = await snapshot(db, { session });
    if (totalCount !== plan.totalCount || hospitals.length !== plan.targetCount)
        fail('normalization_scope_changed');
    const hospitalById = new Map(hospitals.map((row) => [row._id, row]));
    const pendingHospitals = [],
        pendingOwners = [];
    for (const target of plan.targets) {
        const row = hospitalById.get(target.hospitalId),
            owner = byId.get(target.userId);
        if (
            !row ||
            row.userId !== target.userId ||
            row.externalId !== target.externalId ||
            row.status !== target.status ||
            digest(withoutName(row)) !== target.hospitalProtectedDigest ||
            !ownerMatches(row, owner) ||
            digest(withoutName(owner)) !== target.ownerProtectedDigest
        )
            fail('normalization_protected_fields_changed');
        if (row.name !== target.after) {
            if (requireAfter || row.name !== target.before)
                fail('normalization_hospital_name_changed');
            pendingHospitals.push({
                updateOne: {
                    filter: {
                        _id: target.hospitalId,
                        userId: target.userId,
                        externalId: target.externalId,
                        ...SCOPE,
                        name: target.before
                    },
                    update: { $set: { name: target.after } }
                }
            });
        }
        if (target.ownerUpdate) {
            if (owner.name !== target.ownerUpdate.after) {
                if (requireAfter || owner.name !== target.ownerUpdate.before)
                    fail('normalization_owner_name_changed');
                pendingOwners.push({
                    updateOne: {
                        filter: {
                            _id: target.userId,
                            hospitalId: target.hospitalId,
                            role: 'HOSPITAL',
                            name: target.ownerUpdate.before
                        },
                        update: { $set: { name: target.ownerUpdate.after } }
                    }
                });
            }
        } else if (nameDigest(owner.name) !== target.ownerNameDigest)
            fail('normalization_owner_name_changed');
    }
    return { pendingHospitals, pendingOwners };
}

export async function verifyRegisteredHospitalNames(db, plan) {
    checkPlan(plan);
    await checkCurrent(db, plan, { requireAfter: true });
    return {
        status: 'VERIFIED',
        digest: plan.digest,
        totalCount: plan.totalCount,
        targetCount: plan.targetCount,
        excludedCount: plan.excludedCount,
        hospitalChangeCount: plan.hospitalChangeCount,
        ownerChangeCount: plan.ownerChangeCount
    };
}

export async function applyRegisteredHospitalNames(db, plan) {
    checkPlan(plan);
    const session = db.client.startSession();
    try {
        return await session.withTransaction(
            async () => {
                const { pendingHospitals, pendingOwners } = await checkCurrent(db, plan, {
                    session
                });
                for (const [collection, operations] of [
                    ['hospitals', pendingHospitals],
                    ['users', pendingOwners]
                ]) {
                    if (!operations.length) continue;
                    const result = await db
                        .collection(collection)
                        .bulkWrite(operations, { ordered: true, session });
                    if (
                        result.matchedCount !== operations.length ||
                        result.modifiedCount !== operations.length
                    )
                        fail('normalization_write_conflict');
                }
                await checkCurrent(db, plan, { session, requireAfter: true });
                return {
                    status: 'APPLIED',
                    digest: plan.digest,
                    targetCount: plan.targetCount,
                    hospitalUpdatedCount: pendingHospitals.length,
                    ownerUpdatedCount: pendingOwners.length
                };
            },
            {
                readConcern: { level: 'snapshot' },
                writeConcern: { w: 'majority' },
                maxCommitTimeMS: 30_000
            }
        );
    } finally {
        await session.endSession();
    }
}
