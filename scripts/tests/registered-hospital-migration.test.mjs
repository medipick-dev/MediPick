import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { BSON, Long, MongoClient } from 'mongodb';
import { runMigration } from '../migrate-registered-hospitals.mjs';

const uri = process.env.MONGODB_TEST_URI;
const mongo = { skip: !uri };
const mark = 'hospital-registered-storage-v2',
    registration = 'hospitalRegistrations',
    archive = 'hospitalCatalogBeforeRegisteredMigration';
async function fixture(run) {
    // The script itself takes an explicit database. Tests use only a new loopback test database.
    assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(?=[:/])/);
    const dbName = 'registered_storage_test_' + randomUUID().replaceAll('-', ''),
        directory = await mkdtemp(path.join(os.tmpdir(), 'medipick-registered-'));
    const client = await MongoClient.connect(uri);
    const db = client.db(dbName);
    const basic = (id) => ({
        _id: id,
        provider: 'HIRA',
        externalId: 'external-' + id,
        name: '기관 ' + id,
        address: '기본주소',
        tel: '000',
        location: { latitude: 37.2, longitude: 127.2 },
        active: true,
        basicFetchedAt: new Date('2026-01-01'),
        apiFields: { postNo: '00100' },
        departments: [{ code: '05', name: '정형외과' }],
        catalogHash: 'legacy-hash'
    });
    const member = (id) => ({
        _id: id,
        status: 'ACTIVE',
        userId: 'owner-' + id,
        businessNumber: 'development-only',
        managementVersion: Long.fromString('9007199254740993'),
        basicInformation: {
            id,
            name: '가입 시 이름',
            address: '가입 시 주소',
            postalCode: '00100'
        },
        departments: [{ code: '01', name: '내과' }],
        departmentCodes: ['01']
    });
    try {
        await db
            .collection('hospitals')
            .insertMany(
                [
                    'registered',
                    'closed',
                    'event-only',
                    'request-only',
                    'not-registered',
                    'new-during-bridge'
                ].map(basic)
            );
        await db
            .collection(registration)
            .insertOne({ ...member('registered'), tel: '관리 연락처' });
        await db
            .collection(registration)
            .createIndex({ userId: 1 }, { name: 'owner-unique', unique: true });
        await db.collection('hospitalDetails').insertOne({
            _id: 'existing-detail',
            provider: 'SAMPLE',
            externalId: 'detail-only',
            name: '샘플',
            evidence: [{ kind: 'SPECIAL', value: '기존 데이터' }]
        });
        await db
            .collection('hospitalDetails')
            .createIndex({ provider: 1, externalId: 1 }, { unique: true, name: 'details-unique' });
        await db
            .collection('users')
            .insertOne({ _id: 'owner-registered', hospitalId: 'registered', role: 'HOSPITAL' });
        await db.collection('doctors').insertOne({
            _id: 'doctor',
            hospitalId: 'registered',
            schedulePlan: { weekdays: [1, 2] }
        });
        await db
            .collection('timeSlots')
            .insertOne({ _id: 'slot', hospitalId: 'registered', doctorId: 'doctor' });
        await db
            .collection('reservations')
            .insertOne({ _id: 'reservation', hospitalId: 'closed', status: 'COMPLETED' });
        await db.collection('reservationEvents').insertOne({
            _id: 'cancel-event',
            reservationId: 'former-visit',
            before: { hospitalId: 'event-only' }
        });
        await db.collection('requests').insertOne({
            _id: 'replay',
            responseSnapshot: { hospitalId: 'request-only', status: 'CANCELED' }
        });
        await db
            .collection('reviews')
            .insertOne({ _id: 'review', hospitalId: 'closed', reservationId: 'reservation' });
        await db
            .collection('reviewLikes')
            .insertOne({ _id: 'like', reviewId: 'review', userId: 'member' });
        await run({
            db,
            directory,
            basic,
            member,
            phase: (name, extra = {}) => runMigration(db, name, { directory, ...extra })
        });
    } finally {
        await db.dropDatabase();
        await client.close();
        await rm(directory, { recursive: true, force: true });
    }
}
function interruptAt(expected) {
    return (step) => {
        if (step === expected) throw new Error('interrupted at ' + step);
    };
}
async function beginGate({ db, phase }) {
    await assert.rejects(
        phase('finalize', { writersStopped: true, onStep: interruptAt('MIGRATING') }),
        /interrupted at MIGRATING/
    );
    assert.equal(
        (await db.collection('hospitalImportRuns').findOne({ _id: mark })).phase,
        'MIGRATING'
    );
    // Simulate the end of the drain period when testing interrupted states.
    await db
        .collection('hospitalImportRuns')
        .updateOne({ _id: mark }, { $set: { drainStartedAt: new Date(Date.now() - 31000) } });
}
test(
    'plan, reversible bridge, fresh cutover snapshot and final namespace preserve all related IDs and field types',
    mongo,
    () =>
        fixture(async (ctx) => {
            const { db, directory, phase, member } = ctx;
            const plan = await phase('plan');
            assert.equal(plan.registrations, 1);
            assert.ok(plan.originalBackupBytes > 0);
            assert.equal(plan.estimatedTwoBackupBytes, 2 * plan.originalBackupBytes);
            assert.equal((await phase('plan')).catalog, 6);
            const sourcePlan = JSON.parse(
                await readFile(path.join(directory, 'plan.json'), 'utf8')
            );
            assert.equal(sourcePlan.version, 2);
            assert.equal(sourcePlan.related.requests.count, 1);
            assert.equal(await db.collection('hospitalImportRuns').findOne({ _id: mark }), null);
            assert.equal((await phase('prepare')).stage, 'BRIDGE');
            assert.equal((await phase('prepare')).stage, 'BRIDGE');
            assert.equal((await phase('verify')).stage, 'BRIDGE');
            const bridge = await db.collection(registration).findOne({ _id: 'registered' });
            assert.equal(bridge.storageVersion, 2);
            assert.ok(bridge.basicInformation);
            assert.equal(bridge.name, '기관 registered');
            assert.equal(bridge.tel, '관리 연락처');
            assert.deepEqual(bridge.departmentCodes, ['01']);
            assert.equal(bridge.managementVersion.toString(), '9007199254740993');
            assert.equal(
                (await db.collection('hospitalDetails').findOne({ _id: 'closed' })).name,
                '기관 closed'
            );
            assert.equal(
                (await db.collection('hospitalDetails').findOne({ _id: 'event-only' })).name,
                '기관 event-only'
            );
            assert.equal(
                (await db.collection('hospitalDetails').findOne({ _id: 'request-only' })).name,
                '기관 request-only'
            );
            assert.equal(
                await db.collection('hospitalDetails').findOne({ _id: 'not-registered' }),
                null
            );
            const raw = await readFile(path.join(directory, 'hospitalRegistrations.bson'));
            assert.ok(BSON.deserialize(raw).basicInformation);
            assert.equal(BSON.deserialize(raw).storageVersion, undefined);
            await db.collection(registration).insertOne(member('new-during-bridge'));
            await db
                .collection('reviews')
                .insertOne({ _id: 'new-review', hospitalId: 'new-during-bridge' });
            assert.deepEqual(await phase('verify'), {
                stage: 'BRIDGE',
                registrations: 2,
                pendingFlatten: 1
            });
            await assert.rejects(phase('finalize'), /stop_external_writers/);
            await beginGate(ctx);
            await assert.rejects(
                phase('finalize', { writersStopped: true, onStep: interruptAt('isolated') }),
                /interrupted at isolated/
            );
            assert.ok(await db.listCollections({ name: archive }).hasNext());
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ _id: mark })).phase,
                'MIGRATING'
            );
            await assert.rejects(
                phase('finalize', { writersStopped: true, onStep: interruptAt('renamed') }),
                /interrupted at renamed/
            );
            const result = await phase('finalize', { writersStopped: true });
            assert.equal(result.stage, 'FINAL');
            assert.equal(result.registrations, 2);
            assert.equal((await phase('finalize', { writersStopped: true })).stage, 'FINAL');
            assert.equal((await phase('verify')).stage, 'FINAL');
            const hospitals = await db.collection('hospitals').find({}).sort({ _id: 1 }).toArray();
            assert.deepEqual(
                hospitals.map((x) => x._id),
                ['new-during-bridge', 'registered']
            );
            assert.ok(hospitals.every((x) => !('basicInformation' in x) && x.storageVersion === 2));
            assert.deepEqual(hospitals[1].departments, [{ code: '01', name: '내과' }]);
            assert.equal(hospitals[1].managementVersion.toString(), '9007199254740993');
            assert.equal(await db.listCollections({ name: archive }).hasNext(), false);
            assert.equal(await db.listCollections({ name: registration }).hasNext(), false);
            assert.ok(
                (await db.collection('hospitals').indexes()).some((i) => i.name === 'owner-unique')
            );
            assert.equal(
                (await db.collection('hospitalDetails').findOne({ _id: 'existing-detail' }))
                    .evidence[0].kind,
                'SPECIAL'
            );
            assert.equal(
                (await db.collection('reviews').findOne({ _id: 'new-review' })).hospitalId,
                'new-during-bridge'
            );
            const finalMarker = await db.collection('hospitalImportRuns').findOne({ _id: mark });
            assert.equal(finalMarker.collection, 'hospitals');
            assert.equal(finalMarker.phase, 'FINAL');
            assert.ok(
                finalMarker.preparedAt instanceof Date && finalMarker.finalizedAt instanceof Date
            );
            assert.ok(finalMarker.finalizedAt >= finalMarker.preparedAt);
        })
);
test(
    'a damaged external archive or unexpected third-party collection prevents destructive operations',
    mongo,
    () =>
        fixture(async (ctx) => {
            const { db, directory, phase } = ctx;
            await phase('plan');
            await phase('prepare');
            await db.createCollection(archive);
            await assert.rejects(
                phase('finalize', { writersStopped: true }),
                /unexpected_collection_layout/
            );
            await db.collection(archive).drop();
            await appendFile(path.join(directory, 'hospitals.bson'), Buffer.from([1]));
            await assert.rejects(
                phase('finalize', { writersStopped: true }),
                /truncated_backup_bson/
            );
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ _id: mark })).phase,
                'BRIDGE'
            );
            assert.equal(await db.collection('hospitals').countDocuments({}), 6);
        })
);
test(
    'changes to a related row after the cutover snapshot prevent removal of the archived catalog',
    mongo,
    () =>
        fixture(async (ctx) => {
            const { db, phase } = ctx;
            await phase('plan');
            await phase('prepare');
            await beginGate(ctx);
            await assert.rejects(
                phase('finalize', { writersStopped: true, onStep: interruptAt('renamed') }),
                /interrupted at renamed/
            );
            await db
                .collection('reviews')
                .updateOne({ _id: 'review' }, { $set: { comment: 'unexpected external change' } });
            await assert.rejects(
                phase('finalize', { writersStopped: true }),
                /member_or_booking_relationships_changed/
            );
            assert.equal(await db.collection(archive).countDocuments({}), 6);
            assert.equal(
                (await db.collection('hospitalImportRuns').findOne({ _id: mark })).phase,
                'MIGRATING'
            );
        })
);
test('unresolved identities stop before prepare writes', mongo, () =>
    fixture(async (ctx) => {
        const { db, phase, member } = ctx;
        await db.collection(registration).insertOne(member('unresolvable'));
        await phase('plan');
        await assert.rejects(phase('prepare'), /unresolved_registered_hospital_identity/);
        assert.equal(
            (await db.collection(registration).findOne({ _id: 'registered' })).storageVersion,
            undefined
        );
    })
);
test(
    'a source change between planning and backup blocks preparation without replacing the changed registration',
    mongo,
    () =>
        fixture(async (ctx) => {
            const { db, phase } = ctx;
            await phase('plan');
            await db
                .collection(registration)
                .updateOne({ _id: 'registered' }, { $set: { tel: 'new contact' } });
            await assert.rejects(phase('prepare'), /original_changed_before_backup/);
            const row = await db.collection(registration).findOne({ _id: 'registered' });
            assert.equal(row.tel, 'new contact');
            assert.equal(row.storageVersion, undefined);
            assert.equal(await db.collection('hospitalImportRuns').findOne({ _id: mark }), null);
        })
);
test(
    'attached detail data can supply a registration missing from the national catalog',
    mongo,
    () =>
        fixture(async (ctx) => {
            const { db, phase, member } = ctx;
            await db
                .collection(registration)
                .insertOne({ ...member('existing-detail'), status: 'INACTIVE' });
            await phase('plan');
            await phase('prepare');
            const x = await db.collection(registration).findOne({ _id: 'existing-detail' });
            assert.equal(x.externalId, 'detail-only');
            assert.equal(x.name, '샘플');
            assert.equal(x.address, '가입 시 주소');
            assert.deepEqual(x.apiFields, { postNo: '00100' });
            assert.equal(x.active, false);
            assert.equal(x.status, 'INACTIVE');
            assert.equal(x.userId, 'owner-existing-detail');
            assert.equal(x.postalCode, '00100');
        })
);
test(
    'missing business identity, unsupported status, and malformed basic fields fail without changing any registrations',
    mongo,
    () =>
        fixture(async (ctx) => {
            const { db, phase } = ctx,
                saved = db.collection(registration);
            await saved.updateOne({ _id: 'registered' }, { $unset: { businessNumber: '' } });
            await assert.rejects(phase('plan'), /unexpected_registration_shape/);
            await saved.updateOne(
                { _id: 'registered' },
                { $set: { businessNumber: 'development-only', status: 'INVALID' } }
            );
            await assert.rejects(phase('plan'), /unexpected_registration_shape/);
            await saved.updateOne(
                { _id: 'registered' },
                { $set: { status: 'ACTIVE', active: 'false' } }
            );
            await phase('plan');
            await assert.rejects(phase('prepare'), /invalid_registered_hospital_basic_fields/);
            assert.equal((await saved.findOne({ _id: 'registered' })).storageVersion, undefined);
            assert.equal(await db.collection('hospitalImportRuns').findOne({ _id: mark }), null);
        })
);
test(
    'the gate closes before a real 30-second drain and catalog namespaces remain intact during the drain',
    mongo,
    () =>
        fixture(async (ctx) => {
            const { db, phase } = ctx;
            await phase('plan');
            await phase('prepare');
            let openGateSignal;
            const gateReached = new Promise((resolve) => {
                openGateSignal = resolve;
            });
            const started = Date.now();
            const finishing = phase('finalize', {
                writersStopped: true,
                onStep: (state) => {
                    if (state === 'MIGRATING') openGateSignal();
                }
            });
            await Promise.race([gateReached, finishing]);
            const state = await db.collection('hospitalImportRuns').findOne({ _id: mark });
            assert.equal(state.phase, 'MIGRATING');
            assert.equal(await db.collection('hospitals').countDocuments({}), 6);
            assert.ok(await db.listCollections({ name: registration }).hasNext());
            assert.equal((await finishing).stage, 'FINAL');
            assert.ok(Date.now() - started >= 30000);
        })
);
