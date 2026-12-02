import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MongoClient } from 'mongodb';
import { requireLegacyHospitalStorage } from '../hospital-storage-guard.mjs';
import { applySnapshot } from '../sync-hospital-catalog.mjs';
import { preflightBulkHospitals } from '../seed-bulk-hospitals.mjs';
import { preflightHospitalPrune } from '../prune-bulk-hospitals.mjs';
import { claimBatch } from '../claim-hospital-catalog-batch.mjs';

test(
    'legacy tools cannot recreate a nationwide catalogue or change members during or after migration',
    { skip: !process.env.MONGODB_TEST_URI },
    async () => {
        const uri = process.env.MONGODB_TEST_URI,
            url = new URL(uri);
        assert.equal(url.protocol, 'mongodb:');
        assert.ok(['127.0.0.1', 'localhost'].includes(url.hostname));
        const client = new MongoClient(uri);
        await client.connect();
        const db = client.db('hospital_storage_guard_' + randomUUID().replaceAll('-', ''));
        try {
            await requireLegacyHospitalStorage(db);
            await db.collection('hospitals').insertOne({
                _id: 'registered',
                storageVersion: 2,
                userId: 'owner',
                status: 'ACTIVE'
            });
            await assert.rejects(requireLegacyHospitalStorage(db), /rejects_legacy_writer/);
            await db.collection('hospitals').deleteMany({});
            for (const phase of ['BRIDGE', 'MIGRATING', 'FINAL']) {
                await db
                    .collection('hospitalImportRuns')
                    .updateOne(
                        { _id: 'hospital-registered-storage-v2' },
                        { $set: { phase } },
                        { upsert: true }
                    );
                const before = await db.collection('hospitalImportRuns').find({}).toArray();
                await assert.rejects(
                    applySnapshot(
                        db,
                        { manifest: { schemaVersion: 1 }, documents: new Map() },
                        { apply: true }
                    ),
                    /rejects_legacy_writer/
                );
                await assert.rejects(preflightBulkHospitals(db, {}), /rejects_legacy_writer/);
                await assert.rejects(preflightHospitalPrune(db, {}), /rejects_legacy_writer/);
                await assert.rejects(
                    claimBatch(
                        db,
                        { weekStartKst: '2026-11-23', day: 'monday', mode: 'collect' },
                        { now: new Date('2026-11-22T15:00:00Z') }
                    ),
                    /rejects_legacy_writer/
                );
                assert.deepEqual(
                    await db.collection('hospitalImportRuns').find({}).toArray(),
                    before
                );
                assert.equal(await db.collection('hospitals').countDocuments(), 0);
                assert.equal(await db.collection('users').countDocuments(), 0);
            }
        } finally {
            await db.dropDatabase();
            await client.close();
        }
    }
);
