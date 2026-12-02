/** Legacy catalogue/seed writers must never overwrite the registered-only collection. */
export async function requireLegacyHospitalStorage(db) {
    const state = await db
        .collection('hospitalImportRuns')
        .findOne({ _id: 'hospital-registered-storage-v2' }, { projection: { _id: 1 } });
    const registered = await db
        .collection('hospitals')
        .findOne({ storageVersion: 2 }, { projection: { _id: 1 } });
    if (state || registered) throw new Error('registered_hospital_storage_rejects_legacy_writer');
}
