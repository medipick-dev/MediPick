import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { access, link, mkdir, open, readFile, realpath, statfs, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BSON, MongoClient } from 'mongodb';

const CATALOG = 'hospitals',
    MEMBERS = 'hospitalRegistrations',
    DETAILS = 'hospitalDetails';
const ARCHIVE = 'hospitalCatalogBeforeRegisteredMigration';
const MARKERS = 'hospitalImportRuns',
    MARKER_ID = 'hospital-registered-storage-v2';
const PLAN_VERSION = 2;
const ROLES = [CATALOG, MEMBERS, DETAILS];
const RELATED = [
    'users',
    'doctors',
    'timeSlots',
    'reservations',
    'reservationEvents',
    'requests',
    'reviews',
    'reviewLikes'
];
const BASIC = [
    'provider',
    'externalId',
    'name',
    'address',
    'tel',
    'postalCode',
    'location',
    'latitude',
    'longitude',
    'apiFields',
    'basicFetchedAt',
    'active',
    'source',
    'sourceUrl'
];
const HISTORY = ['provider', 'externalId', 'name', 'address', 'tel'];
const READ_OPTIONS = { promoteValues: false, promoteLongs: false, bsonRegExp: true };
const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fail = (reason) => {
    throw new MigrationError(reason);
};
export class MigrationError extends Error {}
const newHash = () => createHash('sha256');
const decode = (bytes) => BSON.deserialize(bytes, READ_OPTIONS);
const pick = (doc, keys) =>
    Object.fromEntries(keys.filter((k) => doc?.[k] != null).map((k) => [k, doc[k]]));

function accumulator() {
    const ids = newHash(),
        rows = newHash();
    let count = 0,
        size = 0;
    return {
        add(id, bytes) {
            ids.update(BSON.serialize({ _id: id }));
            rows.update(bytes);
            count++;
            size += bytes.length;
        },
        finish() {
            return { count, bytes: size, ids: ids.digest('hex'), contents: rows.digest('hex') };
        }
    };
}
function same(left, right) {
    return JSON.stringify(left) === JSON.stringify(right);
}
function sameRows(left, right) {
    return left.count === right.count && left.ids === right.ids && left.contents === right.contents;
}
function rawRows(db, collection, projection) {
    return db
        .collection(collection)
        .find({}, { raw: true, projection, sort: { _id: 1 }, hint: '_id_', batchSize: 400 });
}
async function fingerprint(rows, inspect) {
    const counts = accumulator();
    for await (const bytes of rows) {
        const doc = decode(bytes);
        counts.add(doc._id, bytes);
        if (inspect) inspect(doc);
    }
    return counts.finish();
}
async function metadata(db) {
    return new Map((await db.listCollections().toArray()).map((c) => [c.name, c]));
}
function uuid(meta) {
    if (meta?.type !== 'collection' || !meta.info?.uuid?.buffer)
        fail('missing_or_unsupported_collection');
    return Buffer.from(meta.info.uuid.buffer).toString('hex');
}
async function definitions(db, name, meta) {
    const indexes = await db.collection(name).listIndexes().toArray();
    // Namespace is the only index option changed by rename. Preserve compound-key order.
    const clean = indexes
        .map(({ ns, ...index }) => index)
        .sort((a, b) => a.name.localeCompare(b.name));
    return {
        uuid: uuid(meta),
        options: BSON.EJSON.serialize(meta.options ?? {}, { relaxed: false }),
        indexes: BSON.EJSON.serialize(clean, { relaxed: false })
    };
}
async function relationships(db, collections) {
    const references = new Set(),
        guard = {};
    for (const name of RELATED) {
        if (!collections.has(name)) {
            guard[name] = null;
            continue;
        }
        const data = await fingerprint(rawRows(db, name), (doc) => {
            if (typeof doc.hospitalId === 'string') references.add(doc.hospitalId);
            if (name === 'reservationEvents') {
                for (const snapshot of [doc.before, doc.after]) {
                    if (typeof snapshot?.hospitalId === 'string')
                        references.add(snapshot.hospitalId);
                }
            }
            if (name === 'requests' && typeof doc.responseSnapshot?.hospitalId === 'string')
                references.add(doc.responseSnapshot.hospitalId);
        });
        guard[name] = { uuid: uuid(collections.get(name)), ...data };
    }
    return { guard, references };
}
function validateCatalog(doc) {
    if (
        typeof doc._id !== 'string' ||
        doc.provider !== 'HIRA' ||
        !doc.externalId ||
        !doc.name ||
        doc.userId != null ||
        doc.status != null
    )
        fail('unexpected_catalog_shape');
}
function validateMember(doc) {
    if (
        ![doc._id, doc.userId, doc.businessNumber].every(
            (v) => typeof v === 'string' && v.trim()
        ) ||
        !['ACTIVE', 'INACTIVE'].includes(doc.status)
    )
        fail('unexpected_registration_shape');
}
export async function planMigration(db) {
    const collections = await metadata(db);
    if (collections.has(ARCHIVE)) fail('archive_name_occupied');
    const source = {};
    for (const role of ROLES) {
        source[role] = {
            ...(await definitions(db, role, collections.get(role))),
            ...(await fingerprint(
                rawRows(db, role),
                role === CATALOG ? validateCatalog : role === MEMBERS ? validateMember : null
            ))
        };
    }
    const { guard } = await relationships(db, collections);
    return { version: PLAN_VERSION, database: db.databaseName, source, related: guard };
}

// Files are a stream of unmodified BSON documents. No type conversion or credential-bearing output.
async function* backupRows(file) {
    let pending = Buffer.alloc(0);
    for await (const chunk of createReadStream(file)) {
        pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
        while (pending.length >= 4) {
            const n = pending.readInt32LE();
            if (n < 5 || n > 16 * 1024 * 1024) fail('invalid_backup_bson');
            if (pending.length < n) break;
            yield pending.subarray(0, n);
            pending = pending.subarray(n);
        }
    }
    if (pending.length) fail('truncated_backup_bson');
}
async function exists(file) {
    try {
        await access(file);
        return true;
    } catch (e) {
        if (e.code === 'ENOENT') return false;
        throw e;
    }
}
async function publish(file, write) {
    const temp = file + '.' + randomUUID() + '.partial';
    try {
        await write(temp);
        const fd = await open(temp, 'r+');
        try {
            await fd.sync();
        } finally {
            await fd.close();
        }
        // Publish only completed files. A concurrent invocation can never overwrite a backup.
        await link(temp, file);
    } finally {
        await unlink(temp).catch((e) => {
            if (e.code !== 'ENOENT') throw e;
        });
    }
}
async function writeNewFile(file, text) {
    await publish(file, (temp) =>
        pipeline([text], createWriteStream(temp, { flags: 'wx', mode: 0o600 }))
    );
}
function backupFile(dir, role) {
    return path.join(dir, role + '.bson');
}
async function validateBackups(dir, plan) {
    for (const role of ROLES) {
        const file = backupFile(dir, role);
        if (
            !(await exists(file)) ||
            !sameRows(await fingerprint(backupRows(file)), plan.source[role])
        )
            fail('backup_missing_or_checksum_mismatch_' + role);
    }
}
async function ensureBackups(db, dir, plan) {
    for (const role of ROLES) {
        const file = backupFile(dir, role);
        if (!(await exists(file))) {
            await publish(file, async (temp) => {
                await pipeline(
                    rawRows(db, role),
                    createWriteStream(temp, { flags: 'wx', mode: 0o600 })
                );
                if (!sameRows(await fingerprint(backupRows(temp)), plan.source[role]))
                    fail('original_changed_before_backup_' + role);
            });
        }
    }
    await validateBackups(dir, plan);
}
function isDocument(value) {
    return (
        value != null &&
        (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    );
}
function validateVersion2(row) {
    if (!isDocument(row.apiFields) || typeof row.active !== 'boolean')
        fail('invalid_registered_hospital_basic_fields');
    if (![row.name, row.provider, row.externalId].every((v) => typeof v === 'string' && v.trim()))
        fail('unresolved_registered_hospital_identity');
}
function mergedRegistration(doc, catalog, detail, bridge) {
    validateMember(doc);
    const snapshot = doc.basicInformation ?? {};
    if (snapshot.id && snapshot.id !== doc._id) fail('registration_snapshot_id_mismatch');
    // Registration-managed department arrays are never populated from national catalog departments.
    const fields = {
        ...pick(snapshot, BASIC),
        ...pick(detail, BASIC),
        ...pick(catalog, BASIC),
        ...doc
    };
    const { _id, basicInformation, ...rest } = fields;
    const result = { _id, ...rest };
    result.storageVersion = 2;
    if (bridge && basicInformation !== undefined) result.basicInformation = basicInformation;
    if (result.active == null) result.active = doc.status === 'ACTIVE';
    if (result.apiFields == null) result.apiFields = {};
    validateVersion2(result);
    const postalCode = [result.postalCode, snapshot.postalCode].find(
        (value) => typeof value === 'string' && value.trim()
    );
    if (!result.apiFields.postNo && postalCode)
        result.apiFields = { ...result.apiFields, postNo: postalCode };
    if (!result.postalCode && result.apiFields.postNo) result.postalCode = result.apiFields.postNo;
    return result;
}
function idOrder([a], [b]) {
    return Buffer.compare(Buffer.from(a), Buffer.from(b));
}
function mapHash(map) {
    const digest = accumulator();
    for (const [id, doc] of [...map].sort(idOrder)) digest.add(id, BSON.serialize(doc));
    return digest.finish();
}
async function readMap(dir, name) {
    const map = new Map();
    for await (const bytes of backupRows(backupFile(dir, name))) {
        const row = decode(bytes);
        if (typeof row._id !== 'string') fail('unsupported_hospital_id');
        map.set(row._id, row);
    }
    return map;
}
async function expectedDocuments(dir, references, bridge) {
    const originals = await readMap(dir, MEMBERS),
        oldDetails = await readMap(dir, DETAILS);
    const members = new Map(),
        details = new Map(oldDetails);
    for await (const bytes of backupRows(backupFile(dir, CATALOG))) {
        const row = decode(bytes),
            id = row._id;
        if (originals.has(id))
            members.set(id, mergedRegistration(originals.get(id), row, oldDetails.get(id), bridge));
        else if (references.has(id)) {
            // Preserve cached detail data. Fill missing identifying fields for retired hospitals only.
            const old = oldDetails.get(id) ?? { _id: id };
            const missing = HISTORY.filter((field) => old[field] == null && row[field] != null);
            if (missing.length || !oldDetails.has(id))
                details.set(id, { ...old, ...pick(row, missing) });
        }
    }
    for (const [id, doc] of originals) {
        if (!members.has(id))
            members.set(id, mergedRegistration(doc, null, oldDetails.get(id), bridge));
    }
    return {
        [MEMBERS]: { before: originals, after: members, hash: mapHash(members) },
        [DETAILS]: { before: oldDetails, after: details, hash: mapHash(details) }
    };
}
async function layout(db, plan) {
    if (plan?.version !== PLAN_VERSION || plan.database !== db.databaseName)
        fail('incorrect_plan_or_database');
    const cols = await metadata(db);
    const at = (name) => (cols.has(name) ? uuid(cols.get(name)) : null);
    const c = plan.source[CATALOG].uuid,
        m = plan.source[MEMBERS].uuid;
    const main = at(CATALOG),
        members = at(MEMBERS),
        archived = at(ARCHIVE);
    if (at(DETAILS) !== plan.source[DETAILS].uuid) fail('details_identity_changed');
    if (main === c && members === m && !archived)
        return { stage: 'original', catalog: CATALOG, registrations: MEMBERS, cols };
    if (!main && members === m && archived === c)
        return { stage: 'isolated', catalog: ARCHIVE, registrations: MEMBERS, cols };
    if (main === m && !members && archived === c)
        return { stage: 'renamed', catalog: ARCHIVE, registrations: CATALOG, cols };
    if (main === m && !members && !archived)
        return { stage: 'complete', catalog: null, registrations: CATALOG, cols };
    fail('unexpected_collection_layout');
}
async function protectedState(db, plan, loc, { bridge = false } = {}) {
    const { guard, references } = await relationships(db, loc.cols);
    if (!bridge && !same(guard, plan.related)) fail('member_or_booking_relationships_changed');
    for (const [role, name] of [
        [MEMBERS, loc.registrations],
        [DETAILS, DETAILS],
        [CATALOG, loc.catalog]
    ]) {
        if (!name) continue;
        const meta = await definitions(db, name, loc.cols.get(name));
        if (
            !same(meta.indexes, plan.source[role].indexes) ||
            !same(meta.options, plan.source[role].options)
        )
            fail('collection_definition_changed_' + role);
    }
    if (loc.catalog && !sameRows(await fingerprint(rawRows(db, loc.catalog)), plan.source[CATALOG]))
        fail('source_catalog_changed');
    return references;
}
async function verifyPrepared(db, loc, expected) {
    for (const [role, name] of [
        [MEMBERS, loc.registrations],
        [DETAILS, DETAILS]
    ]) {
        if (!sameRows(await fingerprint(rawRows(db, name)), expected[role].hash))
            fail('prepared_content_mismatch_' + role);
    }
}
async function prepareCollection(db, name, { before, after }) {
    const destination = db.collection(name);
    const seen = new Set();
    let writes = [];
    async function flush() {
        if (!writes.length) return;
        const count = writes.length;
        const result = await destination.bulkWrite(writes, { ordered: true });
        if (result.matchedCount + result.insertedCount !== count)
            fail('concurrent_write_during_prepare');
        writes = [];
    }
    for await (const bytes of rawRows(db, name)) {
        const doc = decode(bytes),
            id = doc._id,
            original = before.get(id),
            desired = after.get(id);
        seen.add(id);
        if (!desired) fail('unexpected_row_during_prepare');
        if (Buffer.from(bytes).equals(BSON.serialize(desired))) continue;
        if (!original || !Buffer.from(bytes).equals(BSON.serialize(original)))
            fail('row_changed_during_prepare');
        writes.push({
            replaceOne: {
                filter: { _id: id, $expr: { $eq: ['$$ROOT', { $literal: original }] } },
                replacement: desired
            }
        });
        if (writes.length >= 200) await flush();
    }
    for (const [id, desired] of after) {
        if (seen.has(id)) continue;
        if (before.has(id)) fail('missing_row_during_prepare');
        writes.push({ insertOne: { document: desired } });
        if (writes.length >= 200) await flush();
    }
    await flush();
}
async function externalDirectory(dir) {
    if (!dir || !path.isAbsolute(dir)) fail('absolute_external_backup_directory_required');
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const real = await realpath(dir);
    const relative = path.relative(await realpath(repository), real);
    if (
        !relative ||
        !(relative.startsWith('..' + path.sep) || relative === '..' || path.isAbsolute(relative))
    )
        fail('backup_directory_must_be_outside_repository');
    return real;
}
function totalBytes(plan) {
    return ROLES.reduce((n, role) => n + plan.source[role].bytes, 0);
}
async function availableBytes(dir) {
    const disk = await statfs(dir, { bigint: true });
    return Number(disk.bavail * disk.bsize);
}
async function ensureCapacity(dir, plan, includeSecondCopy) {
    let bytes = includeSecondCopy ? totalBytes(plan) : 0;
    for (const role of ROLES)
        if (!(await exists(backupFile(dir, role)))) bytes += plan.source[role].bytes;
    if ((await availableBytes(dir)) < bytes) fail('insufficient_local_backup_space');
}
async function readPlan(file) {
    return JSON.parse(await readFile(file, 'utf8'));
}
async function publishBridge(db, runId) {
    const doc = {
        _id: MARKER_ID,
        phase: 'BRIDGE',
        collection: MEMBERS,
        version: 2,
        runId,
        preparedAt: new Date()
    };
    await db
        .collection(MARKERS)
        .updateOne({ _id: MARKER_ID }, { $setOnInsert: doc }, { upsert: true });
    const marker = await db.collection(MARKERS).findOne({ _id: MARKER_ID });
    if (marker.runId !== runId || marker.phase !== 'BRIDGE') fail('migration_marker_conflict');
}
async function bridgeVerification(db) {
    // The original prepare verified every BSON document before publishing BRIDGE. New registrations,
    // withdrawals and edits are legitimate here and are captured again after the drain.
    let registrations = 0,
        pendingFlatten = 0,
        rows = [];
    async function checkBatch() {
        if (!rows.length) return;
        const ids = rows.map((r) => r._id),
            query = { _id: { $in: ids } };
        const [basics, details] = await Promise.all([
            db.collection(CATALOG).find(query).toArray(),
            db.collection(DETAILS).find(query).toArray()
        ]);
        const catalog = new Map(basics.map((r) => [r._id, r])),
            cached = new Map(details.map((r) => [r._id, r]));
        for (const row of rows) {
            validateMember(row);
            mergedRegistration(row, catalog.get(row._id), cached.get(row._id), true);
            if (row.storageVersion !== 2) pendingFlatten++;
            else validateVersion2(row);
            registrations++;
        }
        rows = [];
    }
    for await (const row of db.collection(MEMBERS).find({}, { sort: { _id: 1 } })) {
        rows.push(row);
        if (rows.length === 250) await checkBatch();
    }
    await checkBatch();
    return { stage: 'BRIDGE', registrations, pendingFlatten };
}
export async function runMigration(db, action, options = {}) {
    if (!['plan', 'prepare', 'verify', 'finalize'].includes(action)) fail('unknown_action');
    if (action === 'finalize' && !options.writersStopped) fail('stop_external_writers_first');
    const dir = await externalDirectory(options.directory),
        file = path.join(dir, 'plan.json');
    if (action === 'plan') {
        const plan = await planMigration(db);
        if (await exists(file)) {
            if (!same(JSON.parse(await readFile(file, 'utf8')), plan))
                fail('existing_plan_does_not_match');
        } else await writeNewFile(file, JSON.stringify(plan, null, 2));
        return {
            stage: 'planned',
            catalog: plan.source[CATALOG].count,
            registrations: plan.source[MEMBERS].count,
            originalBackupBytes: totalBytes(plan),
            estimatedTwoBackupBytes: 2 * totalBytes(plan),
            availableBytes: await availableBytes(dir)
        };
    }
    const origin = await readPlan(file),
        runId = newHash().update(JSON.stringify(origin)).digest('hex');
    let loc = await layout(db, origin);
    const markers = db.collection(MARKERS);
    let marker = await markers.findOne({ _id: MARKER_ID });
    if (marker && (marker.version !== 2 || marker.runId !== runId))
        fail('migration_marker_or_backup_plan_mismatch');
    if (action === 'prepare' && !marker) {
        if (loc.stage !== 'original') fail('unexpected_preparation_layout');
        const refs = await protectedState(db, origin, loc, { bridge: true });
        await ensureCapacity(dir, origin, true);
        await ensureBackups(db, dir, origin);
        const expected = await expectedDocuments(dir, refs, true);
        await prepareCollection(db, MEMBERS, expected[MEMBERS]);
        await prepareCollection(db, DETAILS, expected[DETAILS]);
        await verifyPrepared(db, loc, expected);
        await publishBridge(db, runId);
        return {
            stage: 'BRIDGE',
            registrations: expected[MEMBERS].after.size,
            historySnapshotsAdded: expected[DETAILS].after.size - expected[DETAILS].before.size
        };
    }
    if (!marker) fail('prepare_and_verify_bridge_before_cutover');
    await validateBackups(dir, origin);
    if (marker.phase === 'BRIDGE') {
        if (loc.stage !== 'original' || marker.collection !== MEMBERS)
            fail('marker_and_layout_disagree');
        const bridge = await bridgeVerification(db);
        if (action !== 'finalize') return bridge;
        if (
            (
                await markers.updateOne(
                    { _id: MARKER_ID, phase: 'BRIDGE', runId },
                    { $set: { phase: 'MIGRATING', drainStartedAt: new Date() } }
                )
            ).matchedCount !== 1
        )
            fail('concurrent_marker_change');
        marker = await markers.findOne({ _id: MARKER_ID });
        options.onStep?.('MIGRATING');
    }
    if (
        !['MIGRATING', 'FINAL'].includes(marker.phase) ||
        (marker.phase === 'FINAL' && (loc.stage !== 'complete' || marker.collection !== CATALOG))
    )
        fail('marker_and_layout_disagree');
    const cutDir = path.join(dir, 'cutover'),
        cutFile = path.join(cutDir, 'plan.json');
    if (marker.phase === 'MIGRATING' && action === 'finalize') {
        if (!(marker.drainStartedAt instanceof Date)) fail('missing_drain_start');
        await sleep(Math.max(0, marker.drainStartedAt.getTime() + 30000 - Date.now()));
        if (!(await exists(cutFile))) {
            if (loc.stage !== 'original') fail('cutover_plan_missing_after_rename');
            await mkdir(cutDir, { recursive: true, mode: 0o700 });
            // Capture bridge-period registrations, withdrawals, schedules and visits once the gate is closed.
            const fresh = await planMigration(db);
            for (const role of ROLES)
                if (fresh.source[role].uuid !== origin.source[role].uuid)
                    fail('source_collection_changed_before_cutover');
            await writeNewFile(cutFile, JSON.stringify(fresh, null, 2));
        }
    }
    if (!(await exists(cutFile))) fail('cutover_snapshot_not_yet_available');
    const plan = await readPlan(cutFile);
    for (const role of ROLES)
        if (plan.source[role].uuid !== origin.source[role].uuid)
            fail('cutover_plan_source_mismatch');
    const cutoverHash = newHash().update(JSON.stringify(plan)).digest('hex');
    if (marker.cutoverPlanHash !== cutoverHash) {
        if (
            marker.cutoverPlanHash ||
            marker.phase !== 'MIGRATING' ||
            loc.stage !== 'original' ||
            action !== 'finalize'
        )
            fail('cutover_plan_hash_mismatch');
        if (
            (
                await markers.updateOne(
                    {
                        _id: MARKER_ID,
                        runId,
                        phase: 'MIGRATING',
                        cutoverPlanHash: { $exists: false }
                    },
                    { $set: { cutoverPlanHash: cutoverHash } }
                )
            ).matchedCount !== 1
        )
            fail('concurrent_marker_change');
    }
    loc = await layout(db, plan);
    const references = await protectedState(db, plan, loc);
    if (action === 'finalize' && loc.stage === 'original') {
        await ensureCapacity(cutDir, plan, false);
        await ensureBackups(db, cutDir, plan);
    } else await validateBackups(cutDir, plan);
    const expected = await expectedDocuments(cutDir, references, false);
    if (action === 'finalize' && loc.stage === 'original') {
        await prepareCollection(db, MEMBERS, expected[MEMBERS]);
        await prepareCollection(db, DETAILS, expected[DETAILS]);
    }
    await verifyPrepared(db, loc, expected);
    if (action === 'finalize') {
        for (const [stage, from, to] of [
            ['original', CATALOG, ARCHIVE],
            ['isolated', MEMBERS, CATALOG]
        ]) {
            if (loc.stage !== stage) continue;
            await db.collection(from).rename(to, { dropTarget: false });
            loc = await layout(db, plan);
            options.onStep?.(loc.stage);
        }
        if (loc.stage === 'renamed') {
            // Recheck both the externally saved files and the exact live UUID, IDs and contents at cutover.
            await validateBackups(cutDir, plan);
            await protectedState(db, plan, loc);
            await verifyPrepared(db, loc, expected);
            if ((await layout(db, plan)).stage !== 'renamed')
                fail('catalog_identity_changed_before_removal');
            await db.collection(ARCHIVE).drop();
            loc = await layout(db, plan);
        }
        if (loc.stage !== 'complete') fail('cutover_incomplete');
        if (marker.phase === 'MIGRATING') {
            if (
                (
                    await markers.updateOne(
                        { _id: MARKER_ID, runId, phase: 'MIGRATING' },
                        {
                            $set: { phase: 'FINAL', collection: CATALOG },
                            $currentDate: { finalizedAt: true }
                        }
                    )
                ).matchedCount !== 1
            )
                fail('concurrent_marker_change');
            marker.phase = 'FINAL';
        }
    }
    return {
        stage: marker.phase,
        layout: loc.stage,
        registrations: expected[MEMBERS].hash.count,
        historySnapshotsAdded: expected[DETAILS].after.size - expected[DETAILS].before.size
    };
}

// node scripts/migrate-registered-hospitals.mjs plan|prepare|verify|finalize --database NAME
//   --backup-dir ABSOLUTE_PATH [--writers-stopped]. MONGODB_URI selects the target explicitly.
async function main(args) {
    const [action, ...rest] = args,
        flags = {};
    for (let i = 0; i < rest.length; i++) {
        const key = rest[i];
        if (Object.hasOwn(flags, key)) fail('duplicate_argument');
        if (key === '--writers-stopped') flags[key] = true;
        else if (
            ['--database', '--backup-dir'].includes(key) &&
            rest[i + 1] &&
            !rest[i + 1].startsWith('--')
        )
            flags[key] = rest[++i];
        else fail('invalid_arguments');
    }
    if (!flags['--database'] || !flags['--backup-dir'] || !process.env.MONGODB_URI)
        fail('database_uri_database_and_backup_dir_required');
    const client = new MongoClient(process.env.MONGODB_URI, {
        appName: 'registered-hospital-migration',
        maxPoolSize: 2,
        readPreference: 'primary',
        writeConcern: { w: 'majority' }
    });
    try {
        await client.connect();
        if (client.db().databaseName !== flags['--database']) fail('database_name_mismatch');
        console.log(
            JSON.stringify(
                await runMigration(client.db(), action, {
                    directory: flags['--backup-dir'],
                    writersStopped: flags['--writers-stopped']
                })
            )
        );
    } finally {
        await client.close();
    }
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
    main(process.argv.slice(2)).catch((error) => {
        console.error(
            error instanceof MigrationError
                ? error.message
                : 'migration_failed_check_database_and_backup_files'
        );
        process.exitCode = 1;
    });
}
