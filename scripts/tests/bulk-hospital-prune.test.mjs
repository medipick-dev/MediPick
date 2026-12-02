import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import {
    buildBulkHospitalPlan,
    buildHospitalDocuments,
    applyBulkHospitals,
    RECEIPTS
} from '../seed-bulk-hospitals.mjs';
import {
    buildHospitalPrunePlan,
    preflightHospitalPrune,
    applyHospitalPrune,
    verifyHospitalPrune
} from '../prune-bulk-hospitals.mjs';

const HASH = '$2a$10$' + 'A'.repeat(53);
const SOURCE = {
    type: 'PUBLIC_API',
    sourceUrl: 'https://apis.data.go.kr/public/example',
    checkedAt: '2026-11-29T00:00:00.000Z'
};
function fixture() {
    return buildBulkHospitalPlan({
        schemaVersion: 1,
        batchId: 'temporary-hospitals-prune-test',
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
        hospitals: ['excess-a', 'keep-a', 'original-a'].map((id, index) => ({
            hospitalId: id,
            name: `${id}병원`,
            address: '서울 테스트 주소',
            postalCode: '01234',
            tel: '0212345678',
            businessNumber: `100000000${index + 1}`,
            existingRegistration: id === 'original-a',
            ...(id === 'original-a' ? { existingUserId: 'original-owner' } : {}),
            departments: [
                { code: '01', name: '내과' },
                { code: '49', name: '치과' }
            ],
            businessSource: SOURCE,
            departmentSource: SOURCE
        }))
    });
}
function seedOptions(plan) {
    return {
        passwordHashes: Object.fromEntries(
            plan.hospitals
                .filter((row) => !row.existingRegistration)
                .map((row) => [row.hospitalId, HASH])
        ),
        capabilityReceipt: {
            capability: 'planned-schedules-v1',
            verified: true,
            deploymentId: 'isolated-test-deployment',
            verifiedAt: new Date().toISOString(),
            planHash: plan.planHash
        }
    };
}
function prunePlan(plan) {
    return buildHospitalPrunePlan(plan, {
        keepHospitalIds: ['keep-a', 'new-large-outside-original'],
        quota: 20
    });
}
function applyOptions(snapshot, extras = {}) {
    return { preflightSnapshot: snapshot, confirmationToken: snapshot.snapshotHash, ...extras };
}

test('prune scope excludes kept and preexisting hospitals and accepts additional large hospitals outside the original plan', () => {
    const original = fixture(),
        plan = prunePlan(original);
    assert.deepEqual(plan.hospitalIds, ['excess-a']);
    assert.equal(plan.batchId, original.batchId);
    assert.equal(plan.originalPlanHash, original.planHash);
    const reordered = buildHospitalPrunePlan(original, {
        keepHospitalIds: ['new-large-outside-original', 'keep-a']
    });
    assert.equal(reordered.prunePlanHash, plan.prunePlanHash);
    assert.throws(
        () => buildHospitalPrunePlan(original, { keepHospitalIds: [] }),
        /keep_hospital_ids/
    );
    assert.throws(
        () => buildHospitalPrunePlan(original, { keepHospitalIds: ['keep-a', 'keep-a'] }),
        /keep_hospital_ids/
    );
    assert.throws(
        () => buildHospitalPrunePlan(original, { keepHospitalIds: ['keep-a'], quota: 50 }),
        /quota_20/
    );
    assert.throws(
        () =>
            buildHospitalPrunePlan(
                { ...original, planHash: 'changed' },
                { keepHospitalIds: ['keep-a'] }
            ),
        /original_plan_hash_mismatch/
    );
});

test('apply requires a snapshot-bound confirmation token before any database access', async () => {
    const plan = prunePlan(fixture());
    await assert.rejects(applyHospitalPrune(null, null, plan), /exact_preflight_confirmation/);
    await assert.rejects(
        applyHospitalPrune(null, null, plan, { confirmationToken: 'yes', preflightSnapshot: {} }),
        /exact_preflight_confirmation/
    );
});

async function isolated(run) {
    assert.match(
        process.env.MONGODB_TEST_URI,
        /^mongodb:\/\/127\.0\.0\.1:/,
        'loopback MongoDB required'
    );
    const client = new MongoClient(process.env.MONGODB_TEST_URI);
    await client.connect();
    const db = client.db('bulk_hospital_prune_test_' + randomUUID().replaceAll('-', ''));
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
        const original = fixture();
        await db.collection('hospitals').insertMany(
            original.hospitals.map((row) => ({
                _id: row.hospitalId,
                name: row.name,
                address: row.address,
                tel: row.tel,
                apiFields: { postNo: row.postalCode },
                active: true
            }))
        );
        await db.collection('users').insertOne({
            _id: 'original-owner',
            loginId: 'original-owner-login',
            name: 'Original account',
            role: 'HOSPITAL',
            authProvider: 'LOCAL',
            hospitalId: 'original-a',
            businessNumber: '1000000003',
            passwordHash: HASH,
            tokenVersion: 7
        });
        await db.collection('hospitalRegistrations').insertOne({
            _id: 'original-a',
            userId: 'original-owner',
            businessNumber: '1000000003',
            status: 'ACTIVE',
            basicInformation: { preserved: true }
        });
        await db.collection('doctors').insertMany(
            Array.from({ length: 75 }, (_, index) => ({
                _id: `original-doctor-${index}`,
                hospitalId: 'original-a',
                name: `기존 의료진 ${index}`,
                departmentCode: index % 2 ? '05' : '01',
                sampleCode: `original-${index}`,
                active: true,
                isVirtual: false
            }))
        );
        for (let index = 0; index < 9; index++) {
            await db.collection('timeSlots').insertOne({
                _id: `original-slot-${index}`,
                doctorId: `original-doctor-${index}`,
                startAt: new Date(1800000000000 + index * 1800000),
                capacity: 2,
                reservedCount: index % 2 ? 0 : 1,
                closed: false,
                isVirtual: false
            });
            await db.collection('reservations').insertOne({
                _id: `original-reservation-${index}`,
                hospitalId: 'original-a',
                doctorId: `original-doctor-${index}`,
                slotId: `original-slot-${index}`,
                userId: `original-patient-${index}`,
                status: index % 2 ? 'CANCELED' : 'RESERVED'
            });
        }
        assert.equal(
            (await applyBulkHospitals(client, db, original, seedOptions(original))).conflicts,
            0
        );
        const hospital = original.hospitals.find((row) => row.hospitalId === 'excess-a'),
            documents = buildHospitalDocuments(original, hospital, HASH);
        await db.collection('timeSlots').insertOne({
            _id: 'generated-empty-slot',
            doctorId: documents.doctors[0]._id,
            seedBatchId: original.batchId,
            startAt: new Date('2026-12-01T00:00:00Z'),
            capacity: 1,
            reservedCount: 0,
            closed: false,
            isVirtual: false
        });
        await run(client, db, original, documents);
    } finally {
        await db.dropDatabase();
        await client.close();
    }
}
async function snapshot(db) {
    const names = [
        'users',
        'hospitalRegistrations',
        'doctors',
        'timeSlots',
        'reservations',
        'hospitals',
        RECEIPTS,
        'hospitalBusinessClaims'
    ];
    return Object.fromEntries(
        await Promise.all(
            names.map(async (name) => [
                name,
                await db.collection(name).find().sort({ _id: 1 }).toArray()
            ])
        )
    );
}

test(
    'Mongo prune removes only the confirmed generated excess, preserves original75 doctors/9 reservations and keeps resurrection-blocking receipts',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db, original, documents) => {
            const plan = prunePlan(original),
                before = await snapshot(db),
                preflight = await preflightHospitalPrune(db, plan);
            assert.deepEqual(await snapshot(db), before, 'preflight performs no writes');
            assert.equal(preflight.protected.length, 0);
            assert.equal(preflight.candidates.length, 1);
            assert.deepEqual(preflight.totals, {
                hospitals: 1,
                users: 1,
                registrations: 1,
                doctors: 8,
                slots: 1,
                receiptsToTombstone: 1
            });
            assert.deepEqual(
                preflight.candidates[0].doctorIds,
                documents.doctors.map((row) => row._id).sort()
            );
            assert(
                !JSON.stringify(preflight).includes(HASH),
                'snapshot hashes never expose password hashes'
            );
            const result = await applyHospitalPrune(client, db, plan, applyOptions(preflight));
            assert.equal(result.removed, 1);
            assert.equal(result.protected, 0);
            assert.deepEqual(result.totals, preflight.totals);
            const after = await snapshot(db);
            assert.deepEqual(after.hospitals, before.hospitals);
            assert.deepEqual(after.reservations, before.reservations);
            assert.equal(after.reservations.length, 9);
            assert.equal(after.timeSlots.length, 9);
            assert.deepEqual(
                after.timeSlots,
                before.timeSlots.filter((row) => row._id !== 'generated-empty-slot')
            );
            assert.deepEqual(after.hospitalBusinessClaims, before.hospitalBusinessClaims);
            assert.deepEqual(
                after.doctors,
                before.doctors.filter((row) => row.hospitalId !== 'excess-a')
            );
            assert.equal(
                after.doctors.filter((row) => row._id.startsWith('original-doctor-')).length,
                75
            );
            assert.deepEqual(
                after.users,
                before.users.filter((row) => row.hospitalId !== 'excess-a')
            );
            assert.deepEqual(
                after.hospitalRegistrations,
                before.hospitalRegistrations.filter((row) => row._id !== 'excess-a')
            );
            const receipt = after[RECEIPTS].find((row) => row.hospitalId === 'excess-a');
            assert.equal(receipt.status, 'REMOVED');
            assert(receipt.removedAt instanceof Date);
            assert.equal(receipt.retainedRegionalQuota, 20);
            assert.equal(receipt.removalSnapshotHash, preflight.candidates[0].snapshotHash);
            assert.equal(
                (await applyBulkHospitals(client, db, original, seedOptions(original)))
                    .alreadyApplied,
                3
            );
            assert.equal(
                await db.collection('users').findOne({ _id: documents.user._id }),
                null,
                'old50 seed cannot resurrect a removed account'
            );
            assert.equal(
                await db.collection('doctors').countDocuments({ hospitalId: 'excess-a' }),
                0
            );
            assert.equal((await verifyHospitalPrune(db, plan)).verified, true);
            const repeated = await preflightHospitalPrune(db, plan);
            assert.equal(repeated.alreadyRemoved.length, 1);
            assert.equal(repeated.candidates.length, 0);
            assert.equal(
                (await applyHospitalPrune(client, db, plan, applyOptions(repeated))).removed,
                0
            );
        })
);

test(
    'Mongo changed snapshot or tampered counts are rejected before any deletion',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db, original, documents) => {
            const plan = prunePlan(original),
                preflight = await preflightHospitalPrune(db, plan);
            const tampered = structuredClone(preflight);
            tampered.totals.doctors--;
            await assert.rejects(
                applyHospitalPrune(client, db, plan, applyOptions(tampered)),
                /exact_preflight_confirmation/
            );
            await db
                .collection('users')
                .updateOne({ _id: documents.user._id }, { $set: { name: 'Changed after backup' } });
            const before = await snapshot(db);
            await assert.rejects(
                applyHospitalPrune(client, db, plan, applyOptions(preflight)),
                /preflight_snapshot_changed_no_deletions/
            );
            assert.deepEqual(await snapshot(db), before);
        })
);

test(
    'Mongo any reservation history referenced by hospital, doctor or slot protects the entire hospital',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db, original, documents) => {
            const plan = prunePlan(original);
            for (const reference of [
                { hospitalId: 'excess-a' },
                { doctorId: documents.doctors[0]._id },
                { slotId: 'generated-empty-slot' }
            ]) {
                await db
                    .collection('reservations')
                    .insertOne({ _id: 'protected-history', status: 'CANCELED', ...reference });
                const preflight = await preflightHospitalPrune(db, plan);
                assert.equal(preflight.candidates.length, 0);
                assert.equal(preflight.protected[0].reason, 'reservation_or_history_exists');
                await assert.rejects(
                    applyHospitalPrune(client, db, plan, applyOptions(preflight)),
                    /protected_hospitals_must_be_retained/
                );
                assert.equal(
                    await db.collection('doctors').countDocuments({ hospitalId: 'excess-a' }),
                    8
                );
                await db.collection('reservations').deleteOne({ _id: 'protected-history' });
            }
        })
);

test(
    'Mongo user-added staff, manual slots, nonempty capacity and changed owner or batch scope are protected',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db, original, documents) => {
            const plan = prunePlan(original);
            const protectedReason = async (expected) =>
                assert.equal(
                    (await preflightHospitalPrune(db, plan)).protected[0].reason,
                    expected
                );
            await db.collection('doctors').insertOne({
                _id: 'user-added-doctor',
                hospitalId: 'excess-a',
                departmentCode: '01',
                sampleCode: 'user-added',
                active: true,
                isVirtual: false
            });
            await protectedReason('nonbatch_added_or_missing_doctors');
            await db.collection('doctors').deleteOne({ _id: 'user-added-doctor' });
            await db
                .collection('timeSlots')
                .updateOne({ _id: 'generated-empty-slot' }, { $unset: { seedBatchId: '' } });
            await protectedReason('manual_or_nonempty_time_slots');
            await db
                .collection('timeSlots')
                .updateOne(
                    { _id: 'generated-empty-slot' },
                    { $set: { seedBatchId: original.batchId, reservedCount: 1 } }
                );
            await protectedReason('manual_or_nonempty_time_slots');
            await db
                .collection('timeSlots')
                .updateOne({ _id: 'generated-empty-slot' }, { $set: { reservedCount: 0 } });
            await db
                .collection('hospitalRegistrations')
                .updateOne({ _id: 'excess-a' }, { $set: { userId: 'other-owner' } });
            await protectedReason('registration_owner_or_seed_scope_changed');
            await db
                .collection('hospitalRegistrations')
                .updateOne({ _id: 'excess-a' }, { $set: { userId: documents.user._id } });
            await db
                .collection('users')
                .updateOne({ _id: documents.user._id }, { $set: { seedBatchId: 'another-batch' } });
            await protectedReason('account_owner_or_seed_scope_changed');
            assert.equal(
                await db.collection('doctors').countDocuments({ hospitalId: 'excess-a' }),
                8
            );
        })
);

test(
    'Mongo preflight batches over100 hospitals while retaining cross-reference history protection and stable snapshot hashes',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db, original) => {
            const additions = Array.from({ length: 101 }, (_, index) => ({
                ...original.hospitals.find((row) => row.hospitalId === 'excess-a'),
                hospitalId: `cache-${String(index).padStart(3, '0')}`,
                name: `묶음 테스트 병원 ${index}`,
                businessNumber: String(2000000000 + index),
                departments: [{ code: '01', name: '내과' }]
            }));
            const expanded = buildBulkHospitalPlan({
                ...original,
                hospitals: [...original.hospitals, ...additions]
            });
            await db.collection('hospitals').insertMany(
                additions.map((row) => ({
                    _id: row.hospitalId,
                    name: row.name,
                    address: row.address,
                    tel: row.tel,
                    apiFields: { postNo: row.postalCode },
                    active: true
                }))
            );
            assert.equal(
                (await applyBulkHospitals(client, db, expanded, seedOptions(expanded))).conflicts,
                0
            );
            const plan = prunePlan(expanded),
                initial = await preflightHospitalPrune(db, plan);
            assert.equal(initial.candidates.length, 102);
            const doctor = await db.collection('doctors').findOne({ hospitalId: 'cache-100' });
            await db.collection('reservations').insertOne({
                _id: 'cross-batch-history',
                hospitalId: 'keep-a',
                doctorId: doctor._id,
                status: 'CANCELED'
            });
            let reads = 0;
            const counting = {
                collection(name) {
                    const collection = db.collection(name);
                    return new Proxy(collection, {
                        get(target, property) {
                            const value = Reflect.get(target, property);
                            if (['find', 'findOne', 'distinct'].includes(property))
                                return (...args) => {
                                    reads++;
                                    return value.apply(target, args);
                                };
                            return typeof value === 'function' ? value.bind(target) : value;
                        }
                    });
                }
            };
            const preflight = await preflightHospitalPrune(counting, plan);
            assert.equal(preflight.candidates.length, 101);
            assert.deepEqual(preflight.protected, [
                {
                    hospitalId: 'cache-100',
                    status: 'protected',
                    reason: 'reservation_or_history_exists'
                }
            ]);
            assert(
                reads <= 20,
                '102 hospitals must use batched reads rather than hundreds of per-hospital queries'
            );
            assert.equal(
                (await preflightHospitalPrune(db, plan)).snapshotHash,
                preflight.snapshotHash
            );
            await assert.rejects(
                applyHospitalPrune(client, db, plan, applyOptions(preflight)),
                /protected_hospitals_must_be_retained/
            );
        })
);

function intercept(db, collectionName, method, operation) {
    return {
        collection(name) {
            const collection = db.collection(name);
            if (name !== collectionName) return collection;
            return new Proxy(collection, {
                get(target, property) {
                    if (property === method)
                        return (...args) => operation(target[method].bind(target), ...args);
                    const value = Reflect.get(target, property);
                    return typeof value === 'function' ? value.bind(target) : value;
                }
            });
        }
    };
}

test(
    'Mongo failure after physical deletes rolls back every record and the shared write gates',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db, original) => {
            const plan = prunePlan(original),
                preflight = await preflightHospitalPrune(db, plan),
                before = await snapshot(db);
            const failure = intercept(db, RECEIPTS, 'updateOne', async () => {
                throw new Error('forced_receipt_failure');
            });
            const result = await applyHospitalPrune(client, failure, plan, applyOptions(preflight));
            assert.equal(result.removed, 0);
            assert.equal(result.protected, 1);
            assert.equal(result.results[0].reason, 'forced_receipt_failure');
            assert.deepEqual(await snapshot(db), before);
        })
);

test(
    'Mongo booking committing after preflight conflicts on doctor gates and prevents pruning',
    { skip: !process.env.MONGODB_TEST_URI },
    async () =>
        isolated(async (client, db, original, documents) => {
            const plan = prunePlan(original),
                preflight = await preflightHospitalPrune(db, plan);
            let signal,
                release,
                intercepted = false;
            const entered = new Promise((resolve) => {
                    signal = resolve;
                }),
                gate = new Promise((resolve) => {
                    release = resolve;
                });
            const paused = intercept(db, 'doctors', 'updateMany', async (proceed, ...args) => {
                if (!intercepted) {
                    intercepted = true;
                    signal();
                    await gate;
                }
                return proceed(...args);
            });
            const pruning = applyHospitalPrune(client, paused, plan, applyOptions(preflight));
            let timer;
            try {
                await Promise.race([
                    entered,
                    new Promise((_, reject) => {
                        timer = setTimeout(() => reject(new Error('prune_gate_timeout')), 15000);
                    })
                ]);
                clearTimeout(timer);
                const session = client.startSession();
                try {
                    await session.withTransaction(async () => {
                        assert.equal(
                            (
                                await db
                                    .collection('doctors')
                                    .updateOne(
                                        { _id: documents.doctors[0]._id, active: true },
                                        { $inc: { bookingVersion: 1 } },
                                        { session }
                                    )
                            ).matchedCount,
                            1
                        );
                        await db
                            .collection('timeSlots')
                            .updateOne(
                                { _id: 'generated-empty-slot', reservedCount: 0 },
                                { $inc: { reservedCount: 1 } },
                                { session }
                            );
                        await db.collection('reservations').insertOne(
                            {
                                _id: 'racing-booking',
                                userId: 'patient',
                                hospitalId: 'excess-a',
                                doctorId: documents.doctors[0]._id,
                                slotId: 'generated-empty-slot',
                                status: 'RESERVED'
                            },
                            { session }
                        );
                    });
                } finally {
                    await session.endSession();
                }
                release();
                const result = await pruning;
                assert.equal(result.removed, 0);
                assert.equal(result.protected, 1);
                assert.equal(result.results[0].reason, 'reservation_or_history_exists');
                assert(await db.collection('users').findOne({ _id: documents.user._id }));
                assert(await db.collection('hospitalRegistrations').findOne({ _id: 'excess-a' }));
                assert.equal(
                    await db.collection('doctors').countDocuments({ hospitalId: 'excess-a' }),
                    8
                );
                assert.equal(
                    (await db.collection('timeSlots').findOne({ _id: 'generated-empty-slot' }))
                        .reservedCount,
                    1
                );
            } finally {
                clearTimeout(timer);
                release();
                await pruning;
            }
        })
);
