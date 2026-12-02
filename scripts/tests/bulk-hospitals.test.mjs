import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import {
    RECEIPTS,
    DEPARTMENT_NAMES,
    hospitalFacilityName,
    syntheticDoctorName,
    buildBulkHospitalPlan,
    buildHospitalDocuments,
    preflightBulkHospitals,
    applyBulkHospitals,
    verifyBulkHospitals
} from '../seed-bulk-hospitals.mjs';

const HASH = '$2a$10$' + 'A'.repeat(53),
    ROTATED_HASH = '$2a$12$' + 'B'.repeat(53);
const source = {
    type: 'PUBLIC_API',
    sourceUrl: 'https://apis.data.go.kr/public/example',
    checkedAt: '2026-11-29T00:00:00.000Z'
};
function fixture(overrides = {}) {
    return {
        schemaVersion: 1,
        batchId: 'temporary-hospitals-test-v1',
        schedulePlan: {
            version: 1,
            zoneId: 'Asia/Seoul',
            dateFrom: '2026-11-30',
            dateTo: '2026-12-27',
            weekdays: [1, 2, 3, 4, 5],
            windows: [
                { startMinute: 540, endMinute: 720 },
                { startMinute: 780, endMinute: 1080 }
            ],
            intervalMinutes: 30,
            capacity: 1
        },
        hospitals: [
            {
                hospitalId: 'hospital-new',
                name: '학교법인 테스트학원 테스트대학교병원',
                address: '서울시 테스트구',
                postalCode: '01234',
                tel: '0212345678',
                businessNumber: '1234567890',
                existingRegistration: false,
                departments: [
                    { code: '01', name: '내과' },
                    { code: '61', name: '통합치의학과' }
                ],
                businessSource: source,
                departmentSource: source
            }
        ],
        ...overrides
    };
}
function capability(plan, overrides = {}) {
    return {
        capability: 'planned-schedules-v1',
        verified: true,
        deploymentId: 'isolated-test-deployment',
        verifiedAt: new Date().toISOString(),
        planHash: plan.planHash,
        ...overrides
    };
}
function options(plan, overrides = {}) {
    return {
        passwordHashes: Object.fromEntries(
            plan.hospitals.filter((h) => !h.existingRegistration).map((h) => [h.hospitalId, HASH])
        ),
        capabilityReceipt: capability(plan),
        ...overrides
    };
}

test('bulk plan supports all actual department codes and uses bounded compact plans with four synthetic doctors', () => {
    const input = fixture();
    input.hospitals[0].departments = Object.entries(DEPARTMENT_NAMES).map(([code, name]) => ({
        code,
        name
    }));
    const plan = buildBulkHospitalPlan(input),
        hospital = plan.hospitals[0];
    const documents = buildHospitalDocuments(plan, hospital, HASH);
    assert.equal(Object.keys(DEPARTMENT_NAMES).length, 47);
    assert.equal(documents.doctors.length, 188);
    assert.equal(new Set(documents.doctors.map((doctor) => doctor._id)).size, 188);
    assert.equal(new Set(documents.doctors.map((doctor) => doctor.sampleCode)).size, 188);
    assert.deepEqual(
        documents.doctors.slice(0, 4).map((doctor) => doctor.displayOrder),
        [1, 2, 3, 4]
    );
    assert(
        documents.doctors.every(
            (doctor) =>
                doctor.active &&
                !doctor.isVirtual &&
                doctor.temporary &&
                /^[가-힣]{3}$/.test(doctor.name) &&
                !doctor.name.includes('임시') &&
                doctor.seedBatchId === plan.batchId &&
                doctor.schedulePlan.capacity === 1
        )
    );
    assert.equal(plan.summary.materializedSlots, 0);
    assert.equal(documents.user.name, '테스트대학교병원');
    assert.equal(documents.user.loginId, 'hospital:1234567890:hospital-new');
    assert.equal(documents.user.role, 'HOSPITAL');
    assert.equal(documents.user.authProvider, 'LOCAL');
    assert.equal(documents.user.profileComplete, true);
    assert.equal(documents.user.passwordHash, HASH);
    assert.equal(Object.hasOwn(documents.user, 'memberIdentityClaimed'), false);
    assert.equal(Object.hasOwn(documents.user, 'emailVerified'), false);
    const backend = fs.readFileSync(
        new URL(
            '../../backend/src/main/java/kr/dmu/hospital/integration/Departments.java',
            import.meta.url
        ),
        'utf8'
    );
    const expected = Object.fromEntries(
        [...backend.matchAll(/NAMES\.put\("(\d{2})", "([^"]+)"\)/g)].map((match) => [
            match[1],
            match[2]
        ])
    );
    assert.deepEqual(DEPARTMENT_NAMES, expected, 'seed department names must match runtime names');
});

test('synthetic Korean names are stable, varied by identity and distinct throughout each hospital', () => {
    const allNames = (batch, hospital) =>
        Object.keys(DEPARTMENT_NAMES)
            .sort()
            .flatMap((code) => {
                const four = [1, 2, 3, 4].map((ordinal) =>
                    syntheticDoctorName(batch, hospital, code, ordinal)
                );
                assert.equal(
                    new Set(four).size,
                    4,
                    'each actual department has four distinct names'
                );
                return four;
            });
    const first = allNames('test-batch-v1', 'hospital-first');
    const female = new Set(
        '서연 서윤 서현 민서 하은 하윤 윤서 채원 수아 지아 지윤 은서 다은 예은 수빈 소율 예린 예원 소은 나은 하린 유나 아린 소민 다인 세아 예나 가은 서아 지은 소영 혜진'.split(
            ' '
        )
    );
    const male = new Set(
        '민준 서준 도윤 예준 태준 하준 지호 지후 준우 준서 건우 현우 우진 민재 유준 선우 정우 승우 승현 지훈 수호 지환 준혁 은우 도현 태윤 유찬 성민 지한 태오 성준 재현'.split(
            ' '
        )
    );
    assert(
        first.every((name, index) => (index % 2 === 0 ? female : male).has(name.slice(1))),
        'each department alternates female, male, female, male names'
    );
    assert.equal(first.length, 188);
    assert.equal(new Set(first).size, 188, 'departments in one hospital do not share names');
    assert(first.every((name) => /^[가-힣]{3}$/.test(name) && !name.includes('임시')));
    assert.deepEqual(allNames('test-batch-v1', 'hospital-first'), first);
    assert.notDeepEqual(allNames('test-batch-v1', 'hospital-second'), first);
    assert.notDeepEqual(allNames('test-batch-v2', 'hospital-first'), first);
    assert.throws(
        () => syntheticDoctorName('test-batch-v1', 'hospital-first', '99', 1),
        /invalid_synthetic_doctor_identity/
    );
    assert.throws(
        () => syntheticDoctorName('test-batch-v1', 'hospital-first', '01', 0),
        /invalid_synthetic_doctor_identity/
    );
    assert.throws(
        () => syntheticDoctorName('test-batch-v1', 'hospital-first', '01', 5),
        /invalid_synthetic_doctor_identity/
    );
});

test('plan identity is stable across input property/department order and rejects tampering', () => {
    const one = fixture(),
        two = fixture();
    two.hospitals[0].departments.reverse();
    two.hospitals[0].businessSource = Object.fromEntries(Object.entries(source).reverse());
    const first = buildBulkHospitalPlan(one),
        second = buildBulkHospitalPlan(two);
    assert.equal(first.planHash, second.planHash);
    const a = buildHospitalDocuments(first, first.hospitals[0], HASH, new Date(0));
    const b = buildHospitalDocuments(second, second.hospitals[0], HASH, new Date(0));
    assert.deepEqual(a, b);
    const otherBatch = buildBulkHospitalPlan({ ...one, batchId: 'another-batch' });
    assert.notEqual(
        a.doctors[0]._id,
        buildHospitalDocuments(otherBatch, otherBatch.hospitals[0], HASH).doctors[0]._id
    );
});

test('facility display parser preserves branch and strips legal owner with runtime-compatible rules', () => {
    for (const [raw, expected] of [
        ['학교법인 연세대학교 세브란스병원', '연세대학교 세브란스병원'],
        ['학교법인 테스트학원 테스트대학교병원', '테스트대학교병원'],
        ['(의료법인 테스트재단) 서울분원병원', '서울분원병원'],
        ['(의) 테스트의료재단 좋은병원', '좋은병원'],
        ['분원병원(의료법인 테스트재단)', '분원병원'],
        ['좋은병원（의료법인 테스트재단）', '좋은병원'],
        ['의료법인 테스트재단 병원', '테스트재단 병원'],
        ['강남세브란스병원', '강남세브란스병원']
    ])
        assert.equal(hospitalFacilityName(raw), expected);
});

test('invalid identity, missing actual departments, private provenance and unbounded schedules fail before database access', () => {
    for (const mutate of [
        (plan) => delete plan.hospitals[0].hospitalId,
        (plan) => (plan.hospitals[0].hospitalId = '../hospital'),
        (plan) => plan.hospitals.push(structuredClone(plan.hospitals[0])),
        (plan) => (plan.hospitals[0].existingRegistration = true),
        (plan) => (plan.hospitals[0].businessNumber = '123'),
        (plan) => (plan.hospitals[0].departments = []),
        (plan) => (plan.hospitals[0].departments = [{ code: '99', name: 'unknown' }]),
        (plan) => plan.hospitals[0].departments.push({ code: '01', name: '내과' }),
        (plan) => (plan.hospitals[0].businessSource = { ...source, apiKey: 'do-not-store' }),
        (plan) =>
            (plan.hospitals[0].businessSource = {
                ...source,
                sourceUrl: 'https://example.com/?serviceKey=private'
            }),
        (plan) =>
            (plan.hospitals[0].departmentSource = {
                ...source,
                sourceUrl: 'http://127.0.0.1/private'
            }),
        (plan) => (plan.hospitals[0].departmentSource = null),
        (plan) => (plan.schedulePlan.dateTo = '2027-01-01'),
        (plan) => (plan.schedulePlan.weekdays = [1, 1]),
        (plan) => (plan.schedulePlan.windows[1].startMinute = 690),
        (plan) => (plan.schedulePlan.capacity = 0)
    ]) {
        const input = structuredClone(fixture());
        mutate(input);
        assert.throws(() => buildBulkHospitalPlan(input));
    }
    const plan = buildBulkHospitalPlan(fixture());
    assert.throws(() => buildHospitalDocuments(plan, plan.hospitals[0], 'plaintext'), /bcrypt/);
});

test('apply requires fresh deployment evidence bound to the exact plan and BCrypt hashes', async () => {
    const plan = buildBulkHospitalPlan(fixture());
    for (const receipt of [
        undefined,
        capability(plan, { verified: false }),
        capability(plan, { planHash: 'other-plan' }),
        capability(plan, { deploymentId: '' }),
        capability(plan, { verifiedAt: '2000-01-01T00:00:00Z' })
    ]) {
        await assert.rejects(
            applyBulkHospitals(null, null, plan, options(plan, { capabilityReceipt: receipt })),
            /verified_deployed/
        );
    }
    await assert.rejects(
        applyBulkHospitals(null, null, plan, options(plan, { passwordHashes: {} })),
        /bcrypt/
    );
});

async function isolated(run) {
    const uri = process.env.MONGODB_TEST_URI;
    assert.match(uri, /^mongodb:\/\/127\.0\.0\.1:/, 'loopback MongoDB required');
    const client = new MongoClient(uri);
    await client.connect();
    const db = client.db('bulk_hospital_seed_test_' + randomUUID().replaceAll('-', ''));
    try {
        await db
            .collection('users')
            .createIndex({ loginId: 1 }, { unique: true, name: 'user_login_id_v1' });
        await db.collection('users').createIndex(
            { hospitalId: 1 },
            {
                unique: true,
                name: 'user_hospital_id_v1',
                partialFilterExpression: { role: 'HOSPITAL', hospitalId: { $type: 'string' } }
            }
        );
        await db
            .collection('hospitalRegistrations')
            .createIndex({ userId: 1 }, { unique: true, name: 'hospital_registration_owner_v1' });
        await db
            .collection('doctors')
            .createIndex(
                { hospitalId: 1, departmentCode: 1, sampleCode: 1 },
                { unique: true, name: 'doctor_assignment_v1' }
            );
        for (const collection of ['hospitals', 'timeSlots', 'reservations'])
            await db.createCollection(collection);
        await run(client, db);
    } finally {
        await db.dropDatabase();
        await client.close();
    }
}
async function catalog(db, plan) {
    await db.collection('hospitals').insertMany(
        plan.hospitals.map((h) => ({
            _id: h.hospitalId,
            active: true,
            name: h.name,
            address: h.address,
            tel: h.tel,
            apiFields: { postNo: h.postalCode }
        }))
    );
}

test(
    'Mongo adds four doctors per actual department while preserving existing account, staff, bookings and slots',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db) => {
            const input = fixture();
            input.hospitals.push({
                ...structuredClone(input.hospitals[0]),
                hospitalId: 'hospital-existing',
                name: '기존병원',
                businessNumber: '2345678901',
                existingRegistration: true,
                existingUserId: 'original-owner',
                departments: [
                    { code: '01', name: '내과' },
                    { code: '49', name: '치과' }
                ]
            });
            const plan = buildBulkHospitalPlan(input);
            await catalog(db, plan);
            const user = {
                _id: 'original-owner',
                loginId: 'original-login',
                role: 'HOSPITAL',
                authProvider: 'LOCAL',
                hospitalId: 'hospital-existing',
                businessNumber: '2345678901',
                passwordHash: ROTATED_HASH,
                tokenVersion: 9,
                name: 'Original account'
            };
            const registration = {
                _id: 'hospital-existing',
                userId: user._id,
                businessNumber: user.businessNumber,
                status: 'ACTIVE',
                basicInformation: { preserved: true }
            };
            const staff = {
                _id: 'original-doctor',
                hospitalId: 'hospital-existing',
                name: 'Original doctor',
                departmentCode: '05',
                departmentName: '정형외과',
                sampleCode: 'original',
                active: true,
                isVirtual: false
            };
            const slot = {
                _id: 'original-slot',
                doctorId: staff._id,
                startAt: new Date('2026-12-01T00:00:00Z'),
                capacity: 2,
                reservedCount: 1,
                closed: false
            };
            const reservation = {
                _id: 'original-booking',
                slotId: slot._id,
                userId: 'patient',
                doctorId: staff._id,
                status: 'RESERVED'
            };
            await db.collection('users').insertOne(user);
            await db.collection('hospitalRegistrations').insertOne(registration);
            await db.collection('doctors').insertOne(staff);
            await db.collection('timeSlots').insertOne(slot);
            await db.collection('reservations').insertOne(reservation);
            const before = await preflightBulkHospitals(db, plan);
            assert.equal(before.conflicts, 0);
            assert.equal(await db.collection(RECEIPTS).countDocuments(), 0);
            assert.equal(
                await db.collection('doctors').countDocuments(),
                1,
                'preflight does not write'
            );
            const first = await applyBulkHospitals(client, db, plan, options(plan));
            assert.equal(first.conflicts, 0);
            assert.equal(first.insertedAccounts, 1);
            assert.equal(first.insertedDoctors, 16);
            assert.equal(await db.collection('timeSlots').countDocuments(), 1);
            assert.deepEqual(await db.collection('users').findOne({ _id: user._id }), user);
            assert.deepEqual(await db.collection('doctors').findOne({ _id: staff._id }), staff);
            assert.deepEqual(await db.collection('timeSlots').findOne({ _id: slot._id }), slot);
            assert.deepEqual(
                await db.collection('reservations').findOne({ _id: reservation._id }),
                reservation
            );
            const updated = await db
                .collection('hospitalRegistrations')
                .findOne({ _id: registration._id });
            assert.deepEqual(updated.basicInformation, registration.basicInformation);
            assert.deepEqual(updated.departmentCodes, ['01', '05', '49']);
            assert.deepEqual(
                updated.departments,
                ['01', '05', '49'].map((code) => ({ code, name: DEPARTMENT_NAMES[code] }))
            );
            assert.equal((await verifyBulkHospitals(db, plan)).verified, true);
            const second = await applyBulkHospitals(client, db, plan, options(plan));
            assert.equal(second.alreadyApplied, 2);
            assert.equal(second.insertedDoctors, 0);
            assert.equal(second.insertedAccounts, 0);
            assert.equal(await db.collection('doctors').countDocuments(), 17);
            assert(!JSON.stringify(second).includes(HASH));
            assert(!JSON.stringify(await db.collection(RECEIPTS).find().toArray()).includes(HASH));
        })
);

test(
    'Mongo receipts prevent resetting edited doctors, passwords or deleted records on rerun',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db) => {
            const plan = buildBulkHospitalPlan(fixture());
            await catalog(db, plan);
            assert.equal((await applyBulkHospitals(client, db, plan, options(plan))).applied, 1);
            const docs = buildHospitalDocuments(plan, plan.hospitals[0], HASH);
            await db
                .collection('users')
                .updateOne(
                    { _id: docs.user._id },
                    { $set: { passwordHash: ROTATED_HASH, tokenVersion: 7 } }
                );
            await db.collection('doctors').updateOne(
                { _id: docs.doctors[0]._id },
                {
                    $set: { name: 'Hospital edited name', active: false, deleted: true },
                    $unset: { schedulePlan: '' }
                }
            );
            await db.collection('doctors').deleteOne({ _id: docs.doctors[1]._id });
            assert.equal(
                (await applyBulkHospitals(client, db, plan, options(plan))).alreadyApplied,
                1
            );
            assert.equal(
                (await db.collection('users').findOne({ _id: docs.user._id })).passwordHash,
                ROTATED_HASH
            );
            const changed = await db.collection('doctors').findOne({ _id: docs.doctors[0]._id });
            assert.equal(changed.name, 'Hospital edited name');
            assert.equal(changed.deleted, true);
            assert.equal(changed.schedulePlan, undefined);
            assert.equal(
                await db.collection('doctors').findOne({ _id: docs.doctors[1]._id }),
                null
            );
            const verification = await verifyBulkHospitals(db, plan);
            assert.equal(verification.verified, false);
            assert.equal(verification.results[0].changedDoctors, 1);
            assert.equal(verification.results[0].missingDoctors, 1);
            await db.collection('users').deleteOne({ _id: docs.user._id });
            await db
                .collection('hospitalRegistrations')
                .deleteOne({ _id: plan.hospitals[0].hospitalId });
            assert.equal(
                (await applyBulkHospitals(client, db, plan, options(plan))).alreadyApplied,
                1
            );
            assert.equal(
                await db.collection('users').countDocuments(),
                0,
                'rerun never resurrects removed accounts'
            );
            assert.equal(await db.collection('hospitalRegistrations').countDocuments(), 0);
        })
);

test(
    'Mongo registration appearing after dry run is a conflict, never a takeover',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db) => {
            const plan = buildBulkHospitalPlan(fixture());
            await catalog(db, plan);
            assert.equal((await preflightBulkHospitals(db, plan)).conflicts, 0);
            const registration = {
                _id: 'hospital-new',
                userId: 'concurrent-owner',
                businessNumber: '1234567890',
                status: 'ACTIVE'
            };
            await db.collection('hospitalRegistrations').insertOne(registration);
            const result = await applyBulkHospitals(client, db, plan, options(plan));
            assert.equal(result.conflicts, 1);
            assert.equal(result.results[0].reason, 'hospital_registration_conflict');
            assert.deepEqual(
                await db.collection('hospitalRegistrations').findOne({ _id: registration._id }),
                registration
            );
            assert.equal(await db.collection('users').countDocuments(), 0);
            assert.equal(await db.collection('doctors').countDocuments(), 0);
            assert.equal(await db.collection(RECEIPTS).countDocuments(), 0);
        })
);

test(
    'Mongo late validation failure rolls back new user, registration, doctors, claim and receipt together',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db) => {
            const plan = buildBulkHospitalPlan(fixture());
            await catalog(db, plan);
            const orphan = {
                _id: 'unknown-existing-doctor',
                hospitalId: 'hospital-new',
                departmentCode: '99',
                sampleCode: 'existing',
                active: true,
                isVirtual: false
            };
            await db.collection('doctors').insertOne(orphan);
            const result = await applyBulkHospitals(client, db, plan, options(plan));
            assert.equal(result.conflicts, 1);
            assert.equal(result.results[0].reason, 'unsupported_existing_doctor_department');
            assert.equal(await db.collection('users').countDocuments(), 0);
            assert.equal(await db.collection('hospitalRegistrations').countDocuments(), 0);
            assert.equal(await db.collection('doctors').countDocuments(), 1);
            assert.equal(await db.collection('hospitalBusinessClaims').countDocuments(), 0);
            assert.equal(await db.collection(RECEIPTS).countDocuments(), 0);
            assert.deepEqual(await db.collection('doctors').findOne({ _id: orphan._id }), orphan);
        })
);

test(
    'Mongo exact existing-owner guard, catalog snapshot and required indexes prevent unsafe writes',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db) => {
            const input = fixture();
            input.hospitals[0].existingRegistration = true;
            input.hospitals[0].existingUserId = 'expected-owner';
            const plan = buildBulkHospitalPlan(input);
            await catalog(db, plan);
            await db.collection('hospitalRegistrations').insertOne({
                _id: 'hospital-new',
                userId: 'different-owner',
                businessNumber: '1234567890',
                status: 'ACTIVE'
            });
            assert.equal(
                (await applyBulkHospitals(client, db, plan, options(plan))).results[0].reason,
                'existing_registration_changed'
            );
            await db
                .collection('hospitals')
                .updateOne({ _id: 'hospital-new' }, { $set: { name: 'Changed catalog name' } });
            assert.equal(
                (await preflightBulkHospitals(db, plan)).results[0].reason,
                'catalog_snapshot_changed'
            );
            await db.collection('users').dropIndex('user_hospital_id_v1');
            await assert.rejects(
                applyBulkHospitals(client, db, plan, options(plan)),
                /required_unique_indexes/
            );
            assert.equal(await db.collection('users').countDocuments(), 0);
            assert.equal(await db.collection('doctors').countDocuments(), 0);
        })
);

test(
    'Mongo concurrent application remains at one account and exactly four doctors per department',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db) => {
            const plan = buildBulkHospitalPlan(fixture());
            await catalog(db, plan);
            const results = await Promise.all([
                applyBulkHospitals(client, db, plan, options(plan)),
                applyBulkHospitals(client, db, plan, options(plan))
            ]);
            assert.equal(
                results.reduce((sum, result) => sum + result.applied, 0),
                1
            );
            assert.equal(await db.collection('users').countDocuments(), 1);
            assert.equal(await db.collection('hospitalRegistrations').countDocuments(), 1);
            assert.equal(await db.collection('doctors').countDocuments(), 8);
            assert.equal(await db.collection(RECEIPTS).countDocuments(), 1);
            assert.equal(await db.collection('timeSlots').countDocuments(), 0);
            assert.equal(
                (await applyBulkHospitals(client, db, plan, options(plan))).alreadyApplied,
                1
            );
        })
);
