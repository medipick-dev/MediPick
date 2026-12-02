import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { MongoClient } from 'mongodb';
import { hospitalFacilityName } from './hospital-name.mjs';
export { hospitalFacilityName } from './hospital-name.mjs';

export const RECEIPTS = 'hospitalSeedReceipts';
const BCRYPT = /^\$2[aby]\$1[0-6]\$[./A-Za-z0-9]{53}$/;
const ID = /^[A-Za-z0-9_-]{1,100}$/;
const SECRET = /password|secret|token|api.?key|service.?key|authorization|credential|cookie/i;
export const DEPARTMENT_NAMES = Object.freeze({
    '01': '내과',
    '02': '신경과',
    '03': '정신건강의학과',
    '04': '외과',
    '05': '정형외과',
    '06': '신경외과',
    '07': '심장혈관흉부외과',
    '08': '성형외과',
    '09': '마취통증의학과',
    '10': '산부인과',
    '11': '소아청소년과',
    '12': '안과',
    '13': '이비인후과',
    '14': '피부과',
    '15': '비뇨의학과',
    '16': '영상의학과',
    '17': '방사선종양학과',
    '18': '병리과',
    '19': '진단검사의학과',
    '20': '결핵과',
    '21': '재활의학과',
    '22': '핵의학과',
    '23': '가정의학과',
    '24': '응급의학과',
    '25': '직업환경의학과',
    '26': '예방의학과',
    '49': '치과',
    '50': '구강악안면외과',
    '51': '치과보철과',
    '52': '치과교정과',
    '53': '소아치과',
    '54': '치주과',
    '55': '치과보존과',
    '56': '구강내과',
    '57': '영상치의학과',
    '58': '구강병리과',
    '59': '예방치과',
    '61': '통합치의학과',
    '80': '한방내과',
    '81': '한방부인과',
    '82': '한방소아과',
    '83': '한방안·이비인후·피부과',
    '84': '한방신경정신과',
    '85': '침구과',
    '86': '한방재활의학과',
    '87': '사상체질과',
    '88': '한방응급'
});
const CODES = new Set(Object.keys(DEPARTMENT_NAMES));
const NAME_DEPARTMENTS = [...CODES].sort();
const FAMILY_NAMES =
    '김 이 박 최 정 강 조 윤 장 임 한 오 서 신 권 황 안 송 전 홍 유 고 문 양 손 배 백 허 남 심 노 하'.split(
        ' '
    );
const MALE_GIVEN_NAMES = (
    '민준 서준 도윤 예준 태준 하준 지호 지후 준우 준서 건우 현우 우진 민재 유준 선우 ' +
    '정우 승우 승현 지훈 수호 지환 준혁 은우 도현 태윤 유찬 성민 지한 태오 성준 재현'
).split(' ');
const FEMALE_GIVEN_NAMES = (
    '서연 서윤 서현 민서 하은 하윤 윤서 채원 수아 지아 지윤 은서 다은 예은 수빈 소율 ' +
    '예린 예원 소은 나은 하린 유나 아린 소민 다인 세아 예나 가은 서아 지은 소영 혜진'
).split(' ');

function fail(code) {
    throw new Error(code);
}
function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
function validId(value) {
    return typeof value === 'string' && ID.test(value);
}
function validHash(value) {
    return typeof value === 'string' && BCRYPT.test(value);
}
function text(value, max = 500, empty = false) {
    if (
        typeof value !== 'string' ||
        value.length > max ||
        (!empty && !value.trim()) ||
        /[\u0000-\u001f\u007f]/u.test(value)
    )
        fail('invalid_plan_text');
    return value.trim();
}
function canonical(value) {
    if (Array.isArray(value)) return value.map(canonical);
    if (object(value))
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
    const hex = bytes.toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function isoDate(value) {
    if (
        typeof value !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(Date.parse(value)) ||
        new Date(value).toISOString().slice(0, 10) !== value
    )
        fail('invalid_schedule_date');
    return value;
}
function integer(value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) fail('invalid_schedule_number');
    return value;
}

/** Synthetic names use no real doctor profiles; the same hospital's 188 possible assignments are distinct. */
export function syntheticDoctorName(seedBatchId, hospitalId, departmentCode, ordinal) {
    if (
        typeof seedBatchId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(seedBatchId) ||
        !validId(hospitalId) ||
        !CODES.has(departmentCode) ||
        !Number.isInteger(ordinal) ||
        ordinal < 1 ||
        ordinal > 4
    )
        fail('invalid_synthetic_doctor_identity');
    const femaleName = ordinal % 2 === 1;
    const givenNames = femaleName ? FEMALE_GIVEN_NAMES : MALE_GIVEN_NAMES;
    const digest = createHash('sha256')
        .update(
            [
                'synthetic-doctor-name-v2',
                seedBatchId,
                hospitalId,
                femaleName ? 'female-name' : 'male-name'
            ].join('\n')
        )
        .digest();
    const poolSize = FAMILY_NAMES.length * givenNames.length;
    // Each name group has 1,024 combinations; an odd step gives distinct assignments within that group.
    const offset = digest.readUInt32BE(0) % poolSize,
        step = 2 * (digest.readUInt32BE(4) % (poolSize / 2)) + 1;
    const index = NAME_DEPARTMENTS.indexOf(departmentCode) * 2 + Math.floor((ordinal - 1) / 2);
    const selected = (offset + step * index) % poolSize;
    return (
        FAMILY_NAMES[Math.floor(selected / givenNames.length)] +
        givenNames[selected % givenNames.length]
    );
}

function provenance(value) {
    if (!object(value)) fail('missing_public_provenance');
    text(value.type, 100);
    publicUrl(value.sourceUrl);
    if (typeof value.checkedAt !== 'string' || !Number.isFinite(Date.parse(value.checkedAt)))
        fail('invalid_provenance_time');
    function check(item, depth = 0) {
        if (depth > 8) fail('invalid_public_provenance');
        if (Array.isArray(item)) {
            if (item.length > 500) fail('invalid_public_provenance');
            item.forEach((child) => check(child, depth + 1));
        } else if (object(item))
            for (const [key, child] of Object.entries(item)) {
                if (
                    SECRET.test(key) ||
                    key.startsWith('$') ||
                    key.includes('.') ||
                    key === '__proto__'
                )
                    fail('private_provenance_not_allowed');
                check(child, depth + 1);
            }
        else if (typeof item === 'string') {
            text(item, 10000, true);
            if (/^https?:\/\//i.test(item)) publicUrl(item);
        } else if (
            item !== null &&
            typeof item !== 'boolean' &&
            !(typeof item === 'number' && Number.isFinite(item))
        )
            fail('invalid_public_provenance');
    }
    check(value);
    if (JSON.stringify(value).length > 30000) fail('invalid_public_provenance');
    return structuredClone(value);
}
function publicUrl(value) {
    let url;
    try {
        url = new URL(value);
    } catch {
        fail('invalid_public_source_url');
    }
    if (
        !['https:', 'http:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        !url.hostname.includes('.') ||
        /^(localhost|127\.|10\.|192\.168\.|169\.254\.|0\.|\[)/i.test(url.hostname) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(url.hostname) ||
        [...url.searchParams.keys()].some((key) => SECRET.test(key))
    )
        fail('invalid_public_source_url');
}

function schedule(value) {
    if (!object(value) || value.zoneId !== 'Asia/Seoul') fail('invalid_schedule_zone');
    const dateFrom = isoDate(value.dateFrom),
        dateTo = isoDate(value.dateTo),
        days = (Date.parse(dateTo) - Date.parse(dateFrom)) / 86400000;
    if (days < 0 || days > 30) fail('schedule_must_be_bounded_to_31_days');
    const version = integer(value.version, 1, 2147483647),
        intervalMinutes = integer(value.intervalMinutes, 15, 120),
        capacity = integer(value.capacity, 1, 100);
    if (!Array.isArray(value.weekdays) || !value.weekdays.length || value.weekdays.length > 7)
        fail('invalid_schedule_weekdays');
    const weekdays = value.weekdays.map((day) => integer(day, 1, 7)).sort((a, b) => a - b);
    if (new Set(weekdays).size !== weekdays.length) fail('invalid_schedule_weekdays');
    if (!Array.isArray(value.windows) || !value.windows.length || value.windows.length > 8)
        fail('invalid_schedule_windows');
    const windows = value.windows
        .map((window) => {
            const startMinute = integer(window?.startMinute, 0, 1439),
                endMinute = integer(window?.endMinute, 1, 1440);
            if (endMinute <= startMinute || (endMinute - startMinute) % intervalMinutes)
                fail('invalid_schedule_windows');
            return { startMinute, endMinute };
        })
        .sort((a, b) => a.startMinute - b.startMinute);
    if (windows.some((window, index) => index && windows[index - 1].endMinute > window.startMinute))
        fail('overlapping_schedule_windows');
    return {
        version,
        zoneId: 'Asia/Seoul',
        dateFrom,
        dateTo,
        weekdays,
        windows,
        intervalMinutes,
        capacity
    };
}

export function buildBulkHospitalPlan(input) {
    if (
        !object(input) ||
        input.schemaVersion !== 1 ||
        typeof input.batchId !== 'string' ||
        !/^[A-Za-z0-9_-]{1,80}$/.test(input.batchId)
    )
        fail('invalid_batch_identity');
    const schedulePlan = schedule(input.schedulePlan);
    if (
        !Array.isArray(input.hospitals) ||
        !input.hospitals.length ||
        input.hospitals.length > 20000
    )
        fail('invalid_hospital_plan_size');
    const ids = new Set();
    const hospitals = input.hospitals
        .map((row) => {
            if (!object(row) || !validId(row.hospitalId) || ids.has(row.hospitalId))
                fail('invalid_or_duplicate_hospital_id');
            ids.add(row.hospitalId);
            if (typeof row.businessNumber !== 'string' || !/^\d{10}$/.test(row.businessNumber))
                fail('invalid_business_number');
            if (
                typeof row.existingRegistration !== 'boolean' ||
                (row.existingRegistration && !validId(row.existingUserId))
            )
                fail('existing_registration_owner_required');
            if (
                !Array.isArray(row.departments) ||
                !row.departments.length ||
                row.departments.length > CODES.size
            )
                fail('invalid_actual_departments');
            const seen = new Set(),
                departments = row.departments
                    .map((department) => {
                        if (
                            !object(department) ||
                            !CODES.has(department.code) ||
                            seen.has(department.code)
                        )
                            fail('invalid_or_duplicate_department');
                        text(department.name, 30);
                        seen.add(department.code);
                        return { code: department.code, name: DEPARTMENT_NAMES[department.code] };
                    })
                    .sort((a, b) => a.code.localeCompare(b.code));
            return {
                hospitalId: row.hospitalId,
                name: text(row.name, 300),
                address: text(row.address, 500),
                postalCode: text(row.postalCode, 20, true),
                tel: text(row.tel, 60, true),
                businessNumber: row.businessNumber,
                existingRegistration: row.existingRegistration,
                ...(row.existingRegistration ? { existingUserId: row.existingUserId } : {}),
                departments,
                businessSource: provenance(row.businessSource),
                departmentSource: provenance(row.departmentSource)
            };
        })
        .sort((a, b) => a.hospitalId.localeCompare(b.hospitalId));
    const normalized = { schemaVersion: 1, batchId: input.batchId, schedulePlan, hospitals };
    const planHash = hash(normalized),
        doctors = hospitals.reduce((sum, hospital) => sum + hospital.departments.length * 4, 0);
    return {
        ...normalized,
        planHash,
        summary: {
            hospitals: hospitals.length,
            newAccounts: hospitals.filter((row) => !row.existingRegistration).length,
            existingAccounts: hospitals.filter((row) => row.existingRegistration).length,
            doctors,
            materializedSlots: 0
        }
    };
}

function built(input) {
    const result = buildBulkHospitalPlan(input);
    if (input.planHash && input.planHash !== result.planHash) fail('plan_hash_mismatch');
    return result;
}
function receiptId(plan, hospital) {
    return uuid('hospital-seed-receipt', plan.batchId, hospital.hospitalId);
}
function entryHash(plan, hospital) {
    return hash({ batchId: plan.batchId, schedulePlan: plan.schedulePlan, hospital });
}
function userId(plan, hospital) {
    return uuid('temporary-hospital-user', plan.batchId, hospital.hospitalId);
}
function doctorId(plan, hospital, code, ordinal) {
    return uuid(
        'temporary-hospital-doctor',
        plan.batchId,
        hospital.hospitalId,
        code,
        String(ordinal)
    );
}
function doctorIds(plan, hospital) {
    return hospital.departments.flatMap((department) =>
        [1, 2, 3, 4].map((i) => doctorId(plan, hospital, department.code, i))
    );
}
function basic(hospital) {
    return {
        id: hospital.hospitalId,
        name: hospitalFacilityName(hospital.name),
        address: hospital.address,
        postalCode: hospital.postalCode,
        tel: hospital.tel
    };
}

export function buildHospitalDocuments(planInput, hospital, passwordHash, createdAt = new Date()) {
    const plan = planInput;
    if (!hospital.existingRegistration && !validHash(passwordHash))
        fail('bcrypt_hash_required_for_each_new_hospital');
    const information = basic(hospital),
        id = userId(plan, hospital);
    const user = hospital.existingRegistration
        ? null
        : {
              _id: id,
              loginId: `hospital:${hospital.businessNumber}:${hospital.hospitalId}`,
              businessNumber: hospital.businessNumber,
              hospitalId: hospital.hospitalId,
              name: information.name,
              phone: information.tel,
              passwordHash,
              role: 'HOSPITAL',
              authProvider: 'LOCAL',
              profileComplete: true,
              tokenVersion: 0,
              temporary: true,
              seedBatchId: plan.batchId,
              createdAt
          };
    const registration = hospital.existingRegistration
        ? null
        : {
              _id: hospital.hospitalId,
              businessNumber: hospital.businessNumber,
              userId: id,
              status: 'ACTIVE',
              basicInformation: information,
              temporary: true,
              seedBatchId: plan.batchId,
              seedBusinessSource: hospital.businessSource,
              seedDepartmentSource: hospital.departmentSource,
              createdAt
          };
    const doctors = hospital.departments.flatMap((department) =>
        [1, 2, 3, 4].map((ordinal) => ({
            _id: doctorId(plan, hospital, department.code, ordinal),
            hospitalId: hospital.hospitalId,
            departmentCode: department.code,
            departmentName: department.name,
            name: syntheticDoctorName(plan.batchId, hospital.hospitalId, department.code, ordinal),
            displayOrder: ordinal,
            specialty: department.name,
            sampleCode: `seed-${plan.batchId}-${department.code}-${ordinal}`,
            active: true,
            isVirtual: false,
            temporary: true,
            seedBatchId: plan.batchId,
            schedulePlan: structuredClone(plan.schedulePlan),
            createdAt
        }))
    );
    return { user, registration, doctors };
}

async function mapWorkers(items, count, operation) {
    if (!Number.isInteger(count) || count < 1 || count > 4) fail('workers_must_be_between_1_and_4');
    let next = 0;
    const results = new Array(items.length);
    await Promise.all(
        Array.from({ length: Math.min(count, items.length) }, async () => {
            while (next < items.length) {
                const index = next++;
                results[index] = await operation(items[index], index);
            }
        })
    );
    return results;
}

async function checkHospital(db, plan, hospital, session) {
    const options = { session },
        receipt = await db
            .collection(RECEIPTS)
            .findOne({ _id: receiptId(plan, hospital) }, options);
    if (receipt) {
        if (
            receipt.batchId !== plan.batchId ||
            receipt.hospitalId !== hospital.hospitalId ||
            receipt.entryHash !== entryHash(plan, hospital)
        )
            fail('seed_receipt_conflict');
        return 'alreadyApplied';
    }
    const catalog = await db.collection('hospitals').findOne({ _id: hospital.hospitalId }, options);
    if (
        !catalog ||
        catalog.active !== true ||
        catalog.name !== hospital.name ||
        catalog.address !== hospital.address ||
        (catalog.tel || '') !== hospital.tel ||
        (catalog.apiFields?.postNo || '') !== hospital.postalCode
    )
        fail('catalog_snapshot_changed');
    const registration = await db
        .collection('hospitalRegistrations')
        .findOne({ _id: hospital.hospitalId }, options);
    if (hospital.existingRegistration) {
        if (
            !registration ||
            registration.userId !== hospital.existingUserId ||
            registration.businessNumber !== hospital.businessNumber ||
            registration.status !== 'ACTIVE'
        )
            fail('existing_registration_changed');
        const owner = await db
            .collection('users')
            .findOne({ _id: hospital.existingUserId }, options);
        if (
            !owner ||
            owner.role !== 'HOSPITAL' ||
            owner.hospitalId !== hospital.hospitalId ||
            owner.businessNumber !== hospital.businessNumber
        )
            fail('existing_registration_owner_changed');
    } else {
        if (registration) fail('hospital_registration_conflict');
        const collision = await db.collection('users').findOne(
            {
                $or: [
                    { _id: userId(plan, hospital) },
                    { hospitalId: hospital.hospitalId, role: 'HOSPITAL' },
                    { loginId: `hospital:${hospital.businessNumber}:${hospital.hospitalId}` }
                ]
            },
            options
        );
        if (collision) fail('hospital_account_conflict');
    }
    if (
        await db.collection('doctors').findOne({ _id: { $in: doctorIds(plan, hospital) } }, options)
    )
        fail('unreceipted_doctor_conflict');
    return hospital.existingRegistration ? 'existing' : 'new';
}

export async function preflightBulkHospitals(db, planInput, { workers = 4 } = {}) {
    await (await import('./hospital-storage-guard.mjs')).requireLegacyHospitalStorage(db);
    const plan = built(planInput);
    const hospitals = await mapWorkers(plan.hospitals, workers, async (hospital) => {
        try {
            return {
                hospitalId: hospital.hospitalId,
                status: await checkHospital(db, plan, hospital)
            };
        } catch (error) {
            if (error?.name?.startsWith('Mongo')) throw error;
            return { hospitalId: hospital.hospitalId, status: 'conflict', reason: error.message };
        }
    });
    return {
        batchId: plan.batchId,
        planHash: plan.planHash,
        ...plan.summary,
        conflicts: hospitals.filter((row) => row.status === 'conflict').length,
        alreadyApplied: hospitals.filter((row) => row.status === 'alreadyApplied').length,
        results: hospitals
    };
}

function requireCapability(receipt, plan) {
    if (
        !object(receipt) ||
        receipt.capability !== 'planned-schedules-v1' ||
        receipt.verified !== true ||
        typeof receipt.deploymentId !== 'string' ||
        !receipt.deploymentId.trim() ||
        receipt.planHash !== plan.planHash ||
        !Number.isFinite(Date.parse(receipt.verifiedAt)) ||
        Date.now() - Date.parse(receipt.verifiedAt) > 86400000 ||
        Date.parse(receipt.verifiedAt) - Date.now() > 300000
    )
        fail('verified_deployed_schedule_capability_required');
}
async function requireIndexes(db) {
    for (const [collection, name, key] of [
        ['users', 'user_login_id_v1', { loginId: 1 }],
        ['users', 'user_hospital_id_v1', { hospitalId: 1 }],
        ['hospitalRegistrations', 'hospital_registration_owner_v1', { userId: 1 }],
        ['doctors', 'doctor_assignment_v1', { hospitalId: 1, departmentCode: 1, sampleCode: 1 }]
    ]) {
        const index = (await db.collection(collection).listIndexes().toArray()).find(
            (row) => row.name === name
        );
        if (!index?.unique || JSON.stringify(index.key) !== JSON.stringify(key))
            fail('required_unique_indexes_missing');
        if (
            name === 'user_hospital_id_v1' &&
            (index.partialFilterExpression?.role !== 'HOSPITAL' ||
                index.partialFilterExpression?.hospitalId?.$type !== 'string')
        )
            fail('required_unique_indexes_missing');
    }
}

async function applyHospital(client, db, plan, hospital, passwordHash) {
    const session = client.startSession();
    try {
        return await session.withTransaction(
            async () => {
                const state = await checkHospital(db, plan, hospital, session);
                if (state === 'alreadyApplied')
                    return {
                        hospitalId: hospital.hospitalId,
                        status: state,
                        insertedDoctors: 0,
                        insertedAccount: false
                    };
                const options = { session },
                    now = new Date(),
                    documents = buildHospitalDocuments(plan, hospital, passwordHash, now);
                // Shares the real signup lock; claims do not authorize taking over any existing registration.
                await db
                    .collection('hospitalBusinessClaims')
                    .updateOne(
                        { _id: hospital.businessNumber },
                        { $inc: { revision: 1 } },
                        { ...options, upsert: true }
                    );
                if (hospital.existingRegistration) {
                    const locked = await db.collection('hospitalRegistrations').updateOne(
                        {
                            _id: hospital.hospitalId,
                            userId: hospital.existingUserId,
                            businessNumber: hospital.businessNumber,
                            status: 'ACTIVE'
                        },
                        { $inc: { managementVersion: 1 } },
                        options
                    );
                    if (locked.matchedCount !== 1) fail('existing_registration_changed');
                } else {
                    await db
                        .collection('hospitalRegistrations')
                        .insertOne(documents.registration, options);
                    await db.collection('users').insertOne(documents.user, options);
                }
                await db
                    .collection('doctors')
                    .insertMany(documents.doctors, { ...options, ordered: true });
                const active = await db
                    .collection('doctors')
                    .find(
                        {
                            hospitalId: hospital.hospitalId,
                            active: true,
                            isVirtual: false,
                            deleted: { $ne: true }
                        },
                        { ...options, projection: { departmentCode: 1, departmentName: 1 } }
                    )
                    .toArray();
                const departmentCodes = [
                    ...new Set(active.map((doctor) => doctor.departmentCode))
                ].sort();
                if (departmentCodes.some((code) => !CODES.has(code)))
                    fail('unsupported_existing_doctor_department');
                const departments = departmentCodes.map((code) => ({
                    code,
                    name: DEPARTMENT_NAMES[code]
                }));
                await db
                    .collection('hospitalRegistrations')
                    .updateOne(
                        { _id: hospital.hospitalId, status: 'ACTIVE' },
                        { $set: { departments, departmentCodes, updatedAt: now } },
                        options
                    );
                await db.collection(RECEIPTS).insertOne(
                    {
                        _id: receiptId(plan, hospital),
                        batchId: plan.batchId,
                        hospitalId: hospital.hospitalId,
                        entryHash: entryHash(plan, hospital),
                        appliedPlanHash: plan.planHash,
                        createdAt: now,
                        existingRegistration: hospital.existingRegistration,
                        userId: hospital.existingRegistration
                            ? hospital.existingUserId
                            : documents.user._id,
                        doctorIds: documents.doctors.map((doctor) => doctor._id),
                        insertedDoctors: documents.doctors.length,
                        businessSource: hospital.businessSource,
                        departmentSource: hospital.departmentSource
                    },
                    options
                );
                return {
                    hospitalId: hospital.hospitalId,
                    status: 'applied',
                    insertedDoctors: documents.doctors.length,
                    insertedAccount: !hospital.existingRegistration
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

export async function applyBulkHospitals(
    client,
    db,
    planInput,
    { passwordHashes, capabilityReceipt, workers = 4, onProgress } = {}
) {
    const plan = built(planInput);
    requireCapability(capabilityReceipt, plan);
    if (!object(passwordHashes)) fail('password_hash_map_required');
    for (const hospital of plan.hospitals)
        if (!hospital.existingRegistration && !validHash(passwordHashes[hospital.hospitalId]))
            fail('bcrypt_hash_required_for_each_new_hospital');
    await (await import('./hospital-storage-guard.mjs')).requireLegacyHospitalStorage(db);
    await requireIndexes(db);
    for (const name of [RECEIPTS, 'hospitalBusinessClaims']) {
        try {
            await db.createCollection(name);
        } catch (error) {
            if (error.code !== 48) throw error;
        }
    }
    let completed = 0;
    const results = await mapWorkers(plan.hospitals, workers, async (hospital) => {
        let result;
        try {
            result = await applyHospital(
                client,
                db,
                plan,
                hospital,
                passwordHashes[hospital.hospitalId]
            );
        } catch (error) {
            result = {
                hospitalId: hospital.hospitalId,
                status: 'conflict',
                reason: error?.name?.startsWith('Mongo')
                    ? 'database_transaction_failed'
                    : error.message,
                insertedDoctors: 0,
                insertedAccount: false
            };
        }
        completed++;
        if (onProgress) await onProgress({ completed, total: plan.hospitals.length, ...result });
        return result;
    });
    return {
        batchId: plan.batchId,
        planHash: plan.planHash,
        attempted: results.length,
        applied: results.filter((row) => row.status === 'applied').length,
        alreadyApplied: results.filter((row) => row.status === 'alreadyApplied').length,
        conflicts: results.filter((row) => row.status === 'conflict').length,
        insertedDoctors: results.reduce((sum, row) => sum + row.insertedDoctors, 0),
        insertedAccounts: results.filter((row) => row.insertedAccount).length,
        materializedSlots: 0,
        results
    };
}

export async function verifyBulkHospitals(db, planInput, { workers = 4 } = {}) {
    const plan = built(planInput);
    const results = await mapWorkers(plan.hospitals, workers, async (hospital) => {
        const receipt = await db.collection(RECEIPTS).findOne({ _id: receiptId(plan, hospital) });
        if (!receipt || receipt.entryHash !== entryHash(plan, hospital))
            return { hospitalId: hospital.hospitalId, status: 'missingReceipt', doctors: 0 };
        const registration = await db
            .collection('hospitalRegistrations')
            .findOne({ _id: hospital.hospitalId });
        const user = await db
            .collection('users')
            .findOne(
                { _id: receipt.userId },
                { projection: { role: 1, hospitalId: 1, businessNumber: 1 } }
            );
        const doctors = await db
            .collection('doctors')
            .find({ _id: { $in: doctorIds(plan, hospital) } })
            .toArray();
        const changed = doctors.filter(
            (doctor) =>
                doctor.seedBatchId !== plan.batchId ||
                doctor.hospitalId !== hospital.hospitalId ||
                doctor.active !== true ||
                doctor.isVirtual !== false ||
                doctor.deleted === true ||
                doctor.temporary !== true ||
                !hospital.departments.some(
                    (department) =>
                        department.code === doctor.departmentCode &&
                        [1, 2, 3, 4].some(
                            (ordinal) =>
                                doctor._id === doctorId(plan, hospital, department.code, ordinal)
                        )
                ) ||
                hash(doctor.schedulePlan ?? null) !== hash(plan.schedulePlan)
        ).length;
        const validAccount =
            registration?.userId === receipt.userId &&
            registration?.status === 'ACTIVE' &&
            registration?.businessNumber === hospital.businessNumber &&
            user?.role === 'HOSPITAL' &&
            user?.hospitalId === hospital.hospitalId &&
            user?.businessNumber === hospital.businessNumber;
        return {
            hospitalId: hospital.hospitalId,
            status:
                validAccount && doctors.length === hospital.departments.length * 4 && !changed
                    ? 'verified'
                    : 'modifiedOrMissing',
            doctors: doctors.length,
            missingDoctors: hospital.departments.length * 4 - doctors.length,
            changedDoctors: changed,
            accountPresent: validAccount
        };
    });
    return {
        batchId: plan.batchId,
        planHash: plan.planHash,
        verified: results.every((row) => row.status === 'verified'),
        hospitals: results.length,
        doctors: results.reduce((sum, row) => sum + row.doctors, 0),
        results
    };
}

async function main() {
    const { values } = parseArgs({
        options: {
            help: { type: 'boolean', default: false },
            apply: { type: 'boolean', default: false },
            verify: { type: 'boolean', default: false },
            plan: { type: 'string' },
            'expected-database': { type: 'string' },
            'password-hashes-file': { type: 'string' },
            'capability-receipt-file': { type: 'string' },
            output: { type: 'string' },
            workers: { type: 'string', default: '4' }
        }
    });
    if (values.help) {
        console.log(
            'Usage: MONGODB_URI=<private URI> node scripts/seed-bulk-hospitals.mjs --plan <json> --expected-database <name> [--output <json>] [--workers 1..4]\nDefault: read-only preflight.\nApply: --apply --password-hashes-file <private json> --capability-receipt-file <json>\nVerify: --verify (read-only).'
        );
        return;
    }
    if (!process.env.MONGODB_URI || !values.plan || !values['expected-database'])
        fail('MONGODB_URI_plan_and_expected_database_required');
    if (values.apply && values.verify) fail('choose_apply_or_verify');
    const plan = buildBulkHospitalPlan(JSON.parse(fs.readFileSync(values.plan, 'utf8'))),
        workers = Number(values.workers);
    const options = { workers };
    if (values.apply) {
        options.passwordHashes = JSON.parse(
            fs.readFileSync(values['password-hashes-file'], 'utf8')
        ).passwordHashes;
        options.capabilityReceipt = JSON.parse(
            fs.readFileSync(values['capability-receipt-file'], 'utf8')
        );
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
            ? await applyBulkHospitals(client, db, plan, options)
            : values.verify
              ? await verifyBulkHospitals(db, plan, options)
              : await preflightBulkHospitals(db, plan, options);
        const evidence = {
            ...result,
            database: db.databaseName,
            mode: values.apply ? 'apply' : values.verify ? 'verify' : 'preflight',
            checkedAt: new Date().toISOString()
        };
        if (values.output)
            fs.writeFileSync(values.output, JSON.stringify(evidence, null, 2), { mode: 0o600 });
        const { results, ...summary } = evidence;
        console.log(JSON.stringify(summary));
        if (result.conflicts || result.verified === false) process.exitCode = 1;
    } finally {
        await client.close();
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main().catch((error) => {
        console.error(
            error?.name?.startsWith('Mongo')
                ? 'Database operation failed; no existing account was overwritten.'
                : error.message
        );
        process.exitCode = 1;
    });
}
