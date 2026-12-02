import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { BSON, MongoClient } from 'mongodb';
import {
    planRegisteredHospitalNames,
    applyRegisteredHospitalNames,
    verifyRegisteredHospitalNames
} from '../normalize-registered-hospital-names.mjs';

const uri = process.env.MONGODB_TEST_URI,
    mongo = { skip: !uri };
const LEGAL = '의료법인 자산의료재단 제천서울병원';
const FIXED = '제천서울병원';
const protectedCollections = [
    'hospitalDetails',
    'doctors',
    'timeSlots',
    'reservations',
    'reviews',
    'reviewLikes',
    'hospitalImportRuns'
];
const bytes = (rows) => BSON.serialize({ rows });
const withoutName = ({ name, ...fields }) => fields;

async function fixture(run) {
    assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost|\[::1\])(?=[:/])/);
    const client = await MongoClient.connect(uri);
    const db = client.db('hospital_name_test_' + randomUUID().replaceAll('-', ''));
    const add = async (id, hospital = {}, owner = {}) => {
        const row = {
            _id: id,
            userId: 'owner-' + id,
            externalId: 'external-' + id,
            provider: 'HIRA',
            storageVersion: 2,
            status: 'ACTIVE',
            active: true,
            name: LEGAL,
            businessNumber: 'private-business-number',
            address: '충청북도 제천시 숭문로 57',
            apiFields: { ykiho: 'external-' + id, yadmNm: LEGAL, telno: 'private-api-contact' },
            createdAt: new Date('2026-11-29'),
            departments: [{ code: '01', name: '내과' }],
            ...hospital
        };
        await db.collection('hospitals').insertOne(row);
        await db.collection('users').insertOne({
            _id: row.userId,
            hospitalId: id,
            role: 'HOSPITAL',
            name: LEGAL,
            phone: 'private-phone',
            email: 'private-email',
            passwordHash: 'private-password',
            tokenVersion: 3,
            ...owner
        });
        return row;
    };
    const all = async (collection) => db.collection(collection).find({}).sort({ _id: 1 }).toArray();
    try {
        await db.collection('hospitalImportRuns').insertOne({
            _id: 'hospital-registered-storage-v2',
            phase: 'FINAL',
            collection: 'hospitals'
        });
        await run({ db, client, add, all });
    } finally {
        try {
            await db.dropDatabase();
        } finally {
            await client.close();
        }
    }
}

test(
    'read-only normalization plan contains no contact/credential/raw fields and states exclusions',
    mongo,
    () =>
        fixture(async ({ db, add, all }) => {
            await add('one');
            await add('personal-owner', {}, { name: '김민수' });
            await add('withdrawn', { status: 'WITHDRAWN' });
            await add('sample', { provider: 'SAMPLE' });
            const collections = await db.listCollections({}, { nameOnly: true }).toArray();
            const before = new Map(
                await Promise.all(
                    collections.map(async (row) => [row.name, bytes(await all(row.name))])
                )
            );
            const plan = await planRegisteredHospitalNames(db);
            assert.equal(plan.totalCount, 4);
            assert.equal(plan.targetCount, 2);
            assert.equal(plan.excludedCount, 2);
            assert.equal(plan.hospitalChangeCount, 2);
            assert.equal(plan.ownerChangeCount, 1);
            const serialized = JSON.stringify(plan);
            for (const forbidden of [
                'private-',
                'phone',
                'email',
                'passwordHash',
                'apiFields',
                'businessNumber',
                '김민수'
            ])
                assert.equal(serialized.includes(forbidden), false, forbidden);
            for (const [name, value] of before) assert.deepEqual(bytes(await all(name)), value);
            assert.deepEqual(
                await db.listCollections({}, { nameOnly: true }).toArray(),
                collections
            );
        })
);

test(
    'only facility display names change atomically; every other field and linked collection remains byte-identical',
    mongo,
    () =>
        fixture(async ({ db, add, all }) => {
            await add('one');
            await add('personal-owner', {}, { name: '김민수' });
            await add('already-hospital', { name: FIXED });
            await add('already-owner', {}, { name: FIXED });
            await add('withdrawn', { status: 'WITHDRAWN' });
            await add('sample', { provider: 'SAMPLE' });
            for (const name of protectedCollections.filter((name) => name !== 'hospitalImportRuns'))
                await db.collection(name).insertOne({
                    _id: name,
                    hospitalId: 'one',
                    userId: 'owner-one',
                    nested: { raw: 'unchanged' },
                    createdAt: new Date('2026-11-01')
                });
            const hospitals = await all('hospitals'),
                owners = await all('users');
            const untouched = new Map(
                await Promise.all(
                    protectedCollections.map(async (name) => [name, bytes(await all(name))])
                )
            );
            const indexes = new Map(
                await Promise.all(
                    ['hospitals', 'users', ...protectedCollections].map(async (name) => [
                        name,
                        await db.collection(name).indexes()
                    ])
                )
            );
            const plan = JSON.parse(JSON.stringify(await planRegisteredHospitalNames(db)));
            assert.equal(plan.hospitalChangeCount, 3);
            assert.equal(plan.ownerChangeCount, 2);
            const result = await applyRegisteredHospitalNames(db, plan);
            assert.equal(result.hospitalUpdatedCount, 3);
            assert.equal(result.ownerUpdatedCount, 2);
            assert.equal((await verifyRegisteredHospitalNames(db, plan)).status, 'VERIFIED');
            const currentHospitals = await all('hospitals'),
                currentOwners = await all('users');
            assert.deepEqual(
                bytes(currentHospitals.map(withoutName)),
                bytes(hospitals.map(withoutName))
            );
            assert.deepEqual(bytes(currentOwners.map(withoutName)), bytes(owners.map(withoutName)));
            assert.equal(
                currentOwners.find((row) => row._id === 'owner-personal-owner').name,
                '김민수'
            );
            for (const id of ['one', 'personal-owner', 'already-hospital', 'already-owner'])
                assert.equal(currentHospitals.find((row) => row._id === id).name, FIXED);
            for (const id of ['withdrawn', 'sample']) {
                assert.deepEqual(
                    currentHospitals.find((row) => row._id === id),
                    hospitals.find((row) => row._id === id)
                );
                assert.deepEqual(
                    currentOwners.find((row) => row._id === 'owner-' + id),
                    owners.find((row) => row._id === 'owner-' + id)
                );
            }
            for (const [name, value] of untouched)
                assert.deepEqual(bytes(await all(name)), value, name);
            for (const [name, value] of indexes)
                assert.deepEqual(await db.collection(name).indexes(), value, name);
            assert.equal((await applyRegisteredHospitalNames(db, plan)).hospitalUpdatedCount, 0);
            const second = await planRegisteredHospitalNames(db);
            assert.equal(second.hospitalChangeCount, 0);
            assert.equal(second.ownerChangeCount, 0);
            assert.equal((await applyRegisteredHospitalNames(db, second)).ownerUpdatedCount, 0);
        })
);

test(
    'changed hospital name, owner name or protected facts invalidate the complete plan before writes',
    mongo,
    () =>
        fixture(async ({ db, add, all }) => {
            await add('one');
            await add('two');
            for (const [collection, id, field, value] of [
                ['hospitals', 'two', 'name', '새로 변경한 병원'],
                ['users', 'owner-two', 'name', '박서준'],
                ['hospitals', 'two', 'externalId', 'new-external'],
                ['users', 'owner-two', 'hospitalId', 'another-hospital'],
                ['users', 'owner-two', 'role', 'USER'],
                ['hospitals', 'two', 'status', 'WITHDRAWN']
            ]) {
                const plan = await planRegisteredHospitalNames(db),
                    original = await db.collection(collection).findOne({ _id: id });
                await db
                    .collection(collection)
                    .updateOne({ _id: id }, { $set: { [field]: value } });
                const before = [bytes(await all('hospitals')), bytes(await all('users'))];
                await assert.rejects(applyRegisteredHospitalNames(db, plan), /normalization_/);
                assert.deepEqual(
                    [bytes(await all('hospitals')), bytes(await all('users'))],
                    before
                );
                await db.collection(collection).replaceOne({ _id: id }, original);
            }
        })
);

test('missing/mislinked owner and duplicate owner fail the read-only plan', mongo, () =>
    fixture(async ({ db, add }) => {
        await add('one');
        await db
            .collection('users')
            .updateOne({ _id: 'owner-one' }, { $set: { hospitalId: 'wrong' } });
        await assert.rejects(planRegisteredHospitalNames(db), /owner_mismatch/);
        await db
            .collection('users')
            .updateOne({ _id: 'owner-one' }, { $set: { hospitalId: 'one' } });
        const duplicate = {
            ...(await db.collection('hospitals').findOne({ _id: 'one' })),
            _id: 'two'
        };
        await db.collection('hospitals').insertOne(duplicate);
        await assert.rejects(planRegisteredHospitalNames(db), /duplicate_owner/);
    })
);

test(
    'injected failure after hospital bulkWrite rolls back hospital and owner updates together',
    mongo,
    () =>
        fixture(async ({ db, add, all }) => {
            await add('one');
            await add('two');
            const plan = await planRegisteredHospitalNames(db),
                before = [bytes(await all('hospitals')), bytes(await all('users'))];
            const wrapped = new Proxy(db, {
                get(target, property) {
                    if (property !== 'collection')
                        return typeof target[property] === 'function'
                            ? target[property].bind(target)
                            : target[property];
                    return (name) => {
                        const collection = target.collection(name);
                        if (name !== 'hospitals') return collection;
                        return new Proxy(collection, {
                            get(current, method) {
                                if (method === 'bulkWrite')
                                    return async (...args) => {
                                        await current.bulkWrite(...args);
                                        throw new Error('injected_after_hospital_write');
                                    };
                                return typeof current[method] === 'function'
                                    ? current[method].bind(current)
                                    : current[method];
                            }
                        });
                    };
                }
            });
            await assert.rejects(
                applyRegisteredHospitalNames(wrapped, plan),
                /injected_after_hospital_write/
            );
            assert.deepEqual([bytes(await all('hospitals')), bytes(await all('users'))], before);
        })
);

test(
    'a real concurrent name edit after snapshot aborts earlier bulk writes and survives transaction retry',
    mongo,
    () =>
        fixture(async ({ db, add, all }) => {
            await add('one');
            await add('two');
            const plan = await planRegisteredHospitalNames(db),
                owners = bytes(await all('users'));
            let injected = false;
            const wrapped = new Proxy(db, {
                get(target, property) {
                    if (property !== 'collection')
                        return typeof target[property] === 'function'
                            ? target[property].bind(target)
                            : target[property];
                    return (name) => {
                        const collection = target.collection(name);
                        if (name !== 'hospitals') return collection;
                        return new Proxy(collection, {
                            get(current, method) {
                                if (method === 'bulkWrite')
                                    return async (...args) => {
                                        if (!injected) {
                                            injected = true;
                                            // Another connection/session changes the second row after preflight.
                                            await db
                                                .collection('hospitals')
                                                .updateOne(
                                                    { _id: 'two' },
                                                    { $set: { name: '동시에 변경한 병원' } }
                                                );
                                        }
                                        return current.bulkWrite(...args);
                                    };
                                return typeof current[method] === 'function'
                                    ? current[method].bind(current)
                                    : current[method];
                            }
                        });
                    };
                }
            });
            await assert.rejects(
                applyRegisteredHospitalNames(wrapped, plan),
                /normalization_hospital_name_changed/
            );
            assert.equal(injected, true);
            assert.equal((await db.collection('hospitals').findOne({ _id: 'one' })).name, LEGAL);
            assert.equal(
                (await db.collection('hospitals').findOne({ _id: 'two' })).name,
                '동시에 변경한 병원'
            );
            assert.deepEqual(bytes(await all('users')), owners);
        })
);

test('tampered plan, new registration and non-final storage cannot silently apply', mongo, () =>
    fixture(async ({ db, add, all }) => {
        await add('one');
        const plan = await planRegisteredHospitalNames(db);
        const forged = structuredClone(plan);
        forged.targets[0].after = '임의 병원';
        await assert.rejects(applyRegisteredHospitalNames(db, forged), /invalid_plan/);
        await add('two');
        const before = [bytes(await all('hospitals')), bytes(await all('users'))];
        await assert.rejects(applyRegisteredHospitalNames(db, plan), /scope_changed/);
        assert.deepEqual([bytes(await all('hospitals')), bytes(await all('users'))], before);
        await db
            .collection('hospitalImportRuns')
            .updateOne({ _id: 'hospital-registered-storage-v2' }, { $set: { phase: 'COPYING' } });
        await assert.rejects(planRegisteredHospitalNames(db), /registered_storage_not_final/);
    })
);

test(
    'verification rejects unfinished normalization and later raw-field or link changes',
    mongo,
    () =>
        fixture(async ({ db, add }) => {
            await add('one');
            const plan = await planRegisteredHospitalNames(db);
            await assert.rejects(verifyRegisteredHospitalNames(db, plan), /hospital_name_changed/);
            await applyRegisteredHospitalNames(db, plan);
            await db
                .collection('hospitals')
                .updateOne({ _id: 'one' }, { $set: { 'apiFields.yadmNm': '변경된 원문' } });
            await assert.rejects(
                verifyRegisteredHospitalNames(db, plan),
                /protected_fields_changed/
            );
        })
);
