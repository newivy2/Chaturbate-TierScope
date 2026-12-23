import { readLibraryLimits } from './library-capacity.js';
import { LIBRARY_LIMIT_RANGES, LIBRARY_MEGABYTE } from './library-capacity-data.js';
import { makeStorageId } from './record-validation.js';
import { runtime } from './runtime.js';
import { validateSessionFile } from './session-file-format.js';
import { freezeRecordingData } from './immutable-data.js';

export const LIBRARY_PREFIX = 'tierscope:library:v1:';
export const LIBRARY_CACHE_MAX_COUNT = 500;
const OPEN_LIBRARY_CACHE_MAX_COUNT = 2000;
export const LIBRARY_CACHE_MAX_BYTES = 25 * LIBRARY_MEGABYTE;

export function libraryRecordKey(id) {
    if (typeof id !== 'string' || !/^[a-z0-9_-]{1,100}$/i.test(id)) throw new Error('Invalid library record.');
    return LIBRARY_PREFIX + id;
}

export function libraryTitle(title) {
    if (typeof title !== 'string' || title.length > 80 || /[\x00-\x1f]/.test(title)) throw new Error('Use a title of up to 80 characters.');
    return title.trim();
}

export function libraryMetadata(value) {
    // Keep beta 1's legacy flag readable for migration; new stars belong to models.
    const favorite = value.favorite === undefined ? false : value.favorite, notes = value.notes === undefined ? '' : value.notes;
    if (typeof favorite !== 'boolean' || typeof notes !== 'string' || notes.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(notes)) {
        throw new Error('Session notes must be plain text of up to 2,000 characters; favorite must be true or false.');
    }
    return {...(value.favorite === undefined ? {} : {favorite}), notes};
}

export function libraryIdentity(archive) {
    // Export time and producer version do not make a new recording.
    return JSON.stringify({ room: archive.room.toLowerCase(), session: { ...archive.session, timestamp: 0 } });
}

export function librarySessionKey(archive) {
    return archive.room.toLowerCase() + ':' + (archive.session.sessionStartedAt ?? archive.session.history.timestamps[0]);
}

// 1: incoming is fuller/newer; -1: the existing copy is fuller/newer;
// 0: unchanged; null: different or conflicting recordings, keep separately.
export function compareLibrarySessions(existing, incoming) {
    if (librarySessionKey(existing) !== librarySessionKey(incoming)) return null;
    const a = existing.session, b = incoming.session, ah = a.history, bh = b.history;
    const at = ah.timestamps, bt = bh.timestamps;
    // A grown or rolled recording cannot be an exact duplicate. Serialize
    // only when the recorded spans and readily checked metadata match.
    if (at.length === bt.length && at[0] === bt[0] && at.at(-1) === bt.at(-1) &&
        a.roomTotalHigh === b.roomTotalHigh && a.pausedElapsedTime === b.pausedElapsedTime &&
        libraryIdentity(existing) === libraryIdentity(incoming)) return 0;
    let ai = at.indexOf(bt[0]), bi = 0;
    if (ai < 0) { ai = 0; bi = bt.indexOf(at[0]); }
    if (bi < 0) {
        // After history rollover there may be no overlap. Only a known session
        // start can link those copies; estimated legacy starts are ambiguous.
        if (a.sessionStartEstimated || b.sessionStartEstimated ||
            !(at.at(-1) < bt[0] || bt.at(-1) < at[0])) return null;
    } else {
        const series = Object.keys(ah).filter(key => key !== 'timestamps' && key !== 'breaks');
        for (; ai < at.length && bi < bt.length; ai++, bi++) {
            if (at[ai] !== bt[bi] || (ai > 0 && bi > 0 && ah.breaks[ai] !== bh.breaks[bi])) return null;
            for (const key of series) if (ah[key][ai] !== bh[key][bi]) return null;
        }
    }
    const dominates = (left, right) => left.history.timestamps.length >= right.history.timestamps.length &&
        left.history.timestamps.at(-1) >= right.history.timestamps.at(-1) && left.roomTotalHigh >= right.roomTotalHigh &&
        Object.keys(right.sessionHighs).every(key => left.sessionHighs[key].value >= right.sessionHighs[key].value);
    const newer = dominates(b, a), older = dominates(a, b);
    if (newer && older) return b.timestamp > a.timestamp ? 1 : -1;
    return newer ? 1 : older ? -1 : null;
}

function findLibraryMatch(entries, archive) {
    for (let index = 0; index < entries.length; index++) {
        const entry = entries[index], order = compareLibrarySessions(entry.archive, archive);
        if (order !== null) return {entry, index, order};
    }
    return null;
}

// The larger reader belongs only to the open dialog. Auto's longer-lived
// readers retain the smaller budget. Both recheck keys and exact stored text.
export function createLibraryReader({forView = false} = {}) {
    const maxCount = forView ? OPEN_LIBRARY_CACHE_MAX_COUNT : LIBRARY_CACHE_MAX_COUNT;
    const cache = new Map();
    let recent = new Map(), opening = null;
    function prepareOpening(current, progress) {
        const records = new Map();
        opening = records;
        return prepareLibraryRecords(cache, () => opening === records && current(), {records, progress});
    }
    function read(prepared = opening) {
        // The first view consumes the temporary records once. Later reads can
        // only reuse data that fit in this reader's bounded cache.
        opening = null;
        return readSessionLibrary(cache, prepared, maxCount);
    }
    function readRecent(at, windowMs) {
        // Poll raw values, never favorites, drafts or unrelated Library tools.
        // Keep bounds for older groups so time changes and new siblings can
        // make them eligible again without retaining all decoded histories.
        const next = new Map(), eligible = new Set(), cutoff = Math.max(0, at - windowMs);
        let errors = 0, retained = 0;
        for (const key of GM_listValues()) {
            if (!key.startsWith(LIBRARY_PREFIX)) continue;
            const before = recent.get(key);
            let item;
            try {
                const raw = GM_getValue(key, undefined);
                if (raw === undefined) continue;
                if (before && before.raw === raw) item = before;
                else if (typeof raw === 'string') {
                    const cached = cache.get(key);
                    const {data} = cached?.raw === raw ? cached : readLibraryRecord(key, raw);
                    if (data) {
                        const times = data.archive.session.history.timestamps;
                        let first = Infinity, last = -Infinity;
                        // A clock regression can put either extreme inside the series.
                        for (const time of times) { first = Math.min(time, first); last = Math.max(time, last); }
                        item = {raw, group: librarySessionKey(data.archive), first, last,
                            data: first <= at && last >= cutoff ? data : null};
                    }
                }
            } catch (_) { /* A failed read does not invalidate other recordings. */ }
            if (!item) {
                errors++;
                if (!before) continue;
                item = before; retained++;
            }
            next.set(key, item);
            if (item.first <= at && item.last >= cutoff) eligible.add(item.group);
        }
        const entries = [], sessions = new Map();
        for (const [key, item] of next) {
            if (!eligible.has(item.group)) { item.data = null; continue; }
            // All siblings take part in deduplication, even those with no
            // visible samples. The chart still filters by actual timestamps.
            if (!item.data) item.data = readLibraryRecord(key, item.raw).data;
            if (!item.data) throw new Error('A saved recording could not be restored.');
            freezeLibraryRecord(item.data);
            groupLibraryRecord(entries, sessions, key, item.raw, item.data);
        }
        recent = next;
        return {entries, errors, retained};
    }
    return {read, prepareOpening, prepare: current => prepareLibraryRecords(cache, current),
        readRecent, clear() {opening?.clear(); opening = null; cache.clear(); recent.clear();}};
}

function freezeLibraryRecord(data) {
    // Validation copied the arrays and checked every primitive sample.
    if (!Object.isFrozen(data)) {
        for (const values of Object.values(data.archive.session.history)) Object.freeze(values);
        freezeRecordingData(data);
    }
    return data;
}

function readLibraryRecord(key, raw) {
    let bytes;
    try { bytes = new TextEncoder().encode(typeof raw === 'string' ? raw : JSON.stringify(raw)).byteLength; }
    catch (_) { return {raw, bytes: null, data: null}; }
    try {
        const id = key.slice(LIBRARY_PREFIX.length), record = JSON.parse(raw);
        // A newer writer may have stored a valid format this version cannot read.
        if (record?.schemaVersion > 1 || record?.archive?.formatVersion > runtime.SESSION_FILE_VERSION ||
            record?.archive?.session?.schemaVersion > runtime.STORAGE_SCHEMA_VERSION) return {raw, bytes, data: null};
        if (record.schemaVersion !== 1 || !Number.isSafeInteger(record.addedAt) || record.addedAt < 0) throw new Error('Invalid library record.');
        libraryRecordKey(id);
        const lineage = record.lineage === undefined ? id : record.lineage;
        libraryRecordKey(lineage);
        return {raw, bytes, data: {title: libraryTitle(record.title), ...libraryMetadata(record), lineage,
            addedAt: record.addedAt, archive: validateSessionFile(record.archive)}};
    } catch (_) {
        // Only primitive values can be compared exactly across userscript reads.
        return {raw, bytes, data: null, malformed: raw === null || ['string', 'number', 'boolean'].includes(typeof raw)};
    }
}

const libraryTask = () => new Promise(resolve => setTimeout(resolve, 0));
const libraryClock = () => window.performance?.now() ?? Date.now();
function yieldLibraryView() {
    return window.scheduler?.yield ? window.scheduler.yield() : libraryTask();
}

// Decode in short tasks before opening or a scan-triggered checkpoint. The
// final read lists keys again and only uses hints with identical raw text.
async function prepareLibraryRecords(cache, current, opening = null) {
    if (!opening) await libraryTask();
    const prepared = opening?.records || new Map();
    if (!current()) return prepared;
    const keys = GM_listValues().filter(key => key.startsWith(LIBRARY_PREFIX));
    // Lowering a local save limit must not force a large existing Library
    // through synchronous validation. Opening never authorizes a write.
    const {maxSessions, maxMegabytes} = opening ? LIBRARY_LIMIT_RANGES : readLibraryLimits();
    if (opening && keys.length > 64) {
        opening.progress(0, keys.length);
        await yieldLibraryView();
        if (!current()) return prepared;
    }
    let remainingBytes = maxMegabytes * LIBRARY_MEGABYTE;
    let until = libraryClock() + 8;
    for (const [index, key] of keys.entries()) {
        // The commit re-reads cached keys and decodes any whose raw value changed.
        if (cache.has(key)) continue;
        let raw;
        try { raw = GM_getValue(key, undefined); } catch (_) { /* The final read retries and reports unreadable values. */ }
        if (typeof raw === 'string') {
            const record = readLibraryRecord(key, raw);
            remainingBytes -= record.bytes ?? 0;
            if (remainingBytes < 0 || prepared.size >= maxSessions) break;
            if (opening && record.data) freezeLibraryRecord(record.data);
            prepared.set(key, record);
        }
        if (libraryClock() >= until || (opening && (index + 1) % 100 === 0)) {
            if (opening) {
                opening.progress(index + 1, keys.length);
                await yieldLibraryView();
            } else await libraryTask();
            if (!current()) return prepared;
            until = libraryClock() + 8;
        }
    }
    return prepared;
}

function groupLibraryRecord(entries, sessions, key, raw, data) {
    const id = key.slice(LIBRARY_PREFIX.length);
    // Grouping and callers receive fresh containers; only validated,
    // frozen recording data can be shared with a later read.
    const entry = { id, ...data, records: [{ key, value: raw }] };
    const sessionKey = librarySessionKey(entry.archive), siblings = sessions.get(sessionKey) || [];
    const match = findLibraryMatch(siblings, entry.archive);
    if (match) {
        const previous = match.entry;
        const records = previous.records.concat(entry.records), addedAt = Math.min(previous.addedAt, entry.addedAt);
        if (match.order === 1) Object.assign(previous, entry);
        previous.records = records; previous.addedAt = addedAt;
    } else { entries.push(entry); siblings.push(entry); sessions.set(sessionKey, siblings); }
}

export function readSessionLibrary(cache = null, prepared = null, maxCount = LIBRARY_CACHE_MAX_COUNT) {
    const entries = [], damaged = [], unavailable = [], malformed = [], sessions = new Map();
    let bytes = 0, cachedBytes = 0, cachedCount = 0;
    let keys;
    try { keys = GM_listValues().filter(key => key.startsWith(LIBRARY_PREFIX)); }
    catch (error) { if (cache) cache.clear(); throw error; }
    if (cache) {
        const present = new Set(keys);
        for (const key of cache.keys()) if (!present.has(key)) cache.delete(key);
    }
    for (const key of keys) {
        let raw;
        try { raw = GM_getValue(key, undefined); }
        catch (error) { if (cache) cache.delete(key); damaged.push(key); unavailable.push(key); continue; }
        let cached = cache && cache.get(key);
        if (cached && cached.raw !== raw) { cache.delete(key); cached = null; }
        if (raw === undefined) { if (cache) cache.delete(key); continue; }
        const hint = prepared?.get(key);
        const {bytes: recordBytes, data, malformed: invalid} = cached || (hint?.raw === raw ? hint : readLibraryRecord(key, raw));
        if (recordBytes === null) { damaged.push(key); unavailable.push(key); continue; }
        bytes += recordBytes;
        if (!data) {
            damaged.push(key);
            if (invalid) malformed.push({key, value: raw});
            continue;
        }
        try {
            if (cache) {
                if (typeof raw === 'string' && cachedCount < maxCount && cachedBytes + recordBytes <= LIBRARY_CACHE_MAX_BYTES) {
                    if (!cached) cache.set(key, {raw, bytes: recordBytes, data: freezeLibraryRecord(data)});
                    cachedBytes += recordBytes; cachedCount++;
                } else cache.delete(key);
            }
            groupLibraryRecord(entries, sessions, key, raw, data);
        } catch (error) { if (cache) cache.delete(key); damaged.push(key); }
    }
    entries.sort((a, b) => b.archive.session.history.timestamps[0] - a.archive.session.history.timestamps[0] || b.addedAt - a.addedAt || a.id.localeCompare(b.id));
    return { entries, damaged, unavailable, malformed, bytes, count: entries.length + damaged.length };
}

export function planLibraryAdditions(incoming, library = readSessionLibrary()) {
    return planLibraryChanges(incoming, library).writes;
}

function planLibraryChanges(incoming, library) {
    const limits = readLibraryLimits();
    if (library.unavailable && library.unavailable.length) throw new Error('Some library records could not be read. Refresh the list before saving more sessions.');
    const entries = library.entries.slice(), writes = [], unchangedIds = [];
    let bytes = library.bytes;
    for (const entry of incoming) {
        const archive = validateSessionFile(entry.archive);
        const match = findLibraryMatch(entries, archive), previous = match?.entry;
        if (match && match.order !== 1) { unchangedIds.push(previous.id); continue; }
        const title = previous ? previous.title : libraryTitle(entry.title || archive.room);
        const metadata = libraryMetadata(previous || entry);
        const id = makeStorageId();
        const addedAt = previous ? previous.addedAt : Date.now();
        // Internal identity survives proven updates, including automatic keeps.
        // Imports do not supply it, so a deleted/reimported session cannot claim
        // an old note draft by matching timestamps or an external identifier.
        const lineage = previous ? previous.lineage || previous.id : id;
        const raw = JSON.stringify({ schemaVersion: 1, addedAt, title, ...metadata, lineage, archive }), key = libraryRecordKey(id);
        // Retain the old copy until every new write has succeeded. Budget for
        // that temporary space too; a failed update must leave it recoverable.
        bytes += new Blob([raw]).size;
        writes.push({ key, value: raw, id, updated: !!previous, replaces: previous ? previous.records : [] });
        const next = { id, title, ...metadata, lineage, addedAt, archive, records: [{ key, value: raw }] };
        if (match) entries[match.index] = next; else entries.push(next);
    }
    if (library.count - library.entries.length + entries.length > limits.maxSessions || bytes > limits.maxMegabytes * LIBRARY_MEGABYTE) {
        throw new Error('Library full (' + limits.maxSessions.toLocaleString() + ' sessions / ' + limits.maxMegabytes + ' MB). Raise Storage limits or export and remove sessions before saving more. Updates also need temporary space.');
    }
    return {writes, unchangedIds};
}

export function finalizeLibraryWrites(writes) {
    for (const write of writes) for (const old of write.replaces) {
        try { if (GM_getValue(old.key, null) === old.value) GM_deleteValue(old.key); }
        catch (error) { /* Redundant snapshots remain recoverable and read as one recording. */ }
    }
}

export function verifyLibraryWriteSources(write) {
    for (const old of write.replaces) {
        if (GM_getValue(old.key, undefined) !== old.value) {
            throw new Error('This session changed in another tab. Refresh and retry.');
        }
    }
}

export function verifyLibraryWrite(write) {
    if (GM_getValue(write.key, undefined) !== write.value) throw new Error('The Library save could not be verified. Try again.');
}

export function keepSessionInLibrary(archive, title = '', reader = null) {
    const library = reader ? reader.read() : readSessionLibrary();
    const {writes, unchangedIds} = planLibraryChanges([{archive, title}], library);
    if (!writes.length) return {added: false, updated: false, id: unchangedIds[0]};
    const [write] = writes;
    try {
        verifyLibraryWriteSources(write);
        GM_setValue(write.key, write.value);
        verifyLibraryCapacity(reader);
        verifyLibraryWriteSources(write);
        verifyLibraryWrite(write);
    } catch (error) {
        try { if (GM_getValue(write.key, undefined) === write.value) GM_deleteValue(write.key); }
        catch (cleanupError) { throw new Error('Library save could not be completed or undone. Refresh the list before retrying.'); }
        throw error;
    }
    finalizeLibraryWrites(writes);
    return {added: !write.updated, updated: write.updated, id: write.id};
}

export function verifyLibraryCapacity(reader = null) {
    const limits = readLibraryLimits(), state = reader ? reader.read() : readSessionLibrary();
    if (state.unavailable.length) throw new Error('Library capacity could not be checked because some records could not be read.');
    if (state.count > limits.maxSessions || state.bytes > limits.maxMegabytes * LIBRARY_MEGABYTE) throw new Error('Library limit reached, possibly by another tab. Refresh the list, raise Storage limits or remove sessions before retrying.');
}

export function removeLibrarySession(id) {
    const key = libraryRecordKey(id), state = readSessionLibrary();
    const entry = state.entries.find(entry => entry.records.some(record => record.key === key));
    if (!entry) throw new Error('This session changed or is unavailable. Refresh the list.');
    for (const record of entry.records) if (GM_getValue(record.key, null) === record.value) GM_deleteValue(record.key);
}

// Cleanup operates on the malformed values shown at confirmation. Never resolve
// a stale key as a session, which could also delete its healthy grouped copies.
export function removeMalformedLibraryRecords(records) {
    let removed = 0;
    for (const {key, value} of records) {
        try {
            if (!key.startsWith(LIBRARY_PREFIX) || GM_getValue(key, undefined) !== value) continue;
            if (!readLibraryRecord(key, value).malformed || GM_getValue(key, undefined) !== value) continue;
            GM_deleteValue(key);
            if (GM_getValue(key, undefined) === undefined) removed++;
        } catch (_) { /* A failed read or delete is never counted as successful. */ }
    }
    return removed;
}

export function renameLibrarySession(id, title) {
    return updateLibraryMetadata(id, {title});
}

export function updateLibraryMetadata(id, patch, expectedNotes) {
    const limits = readLibraryLimits();
    if (!patch || Object.keys(patch).some(key => !['title', 'notes'].includes(key))) throw new Error('Invalid session metadata.');
    const key = libraryRecordKey(id), state = readSessionLibrary();
    if (state.unavailable.length) throw new Error('Some library records could not be read. Refresh the list before editing.');
    const entry = state.entries.find(entry => entry.records.some(record => record.key === key));
    if (!entry || (expectedNotes !== undefined && entry.notes !== expectedNotes)) {
        throw new Error('This session changed in another tab. Refresh the list.');
    }
    const clean = {...libraryMetadata({...entry, ...patch}), title: libraryTitle(patch.title === undefined ? entry.title : patch.title)};
    const writes = entry.records.map(record => ({ ...record, next: JSON.stringify({ ...JSON.parse(record.value), ...clean }) }));
    const bytes = state.bytes + writes.reduce((total, write) => total + new Blob([write.next]).size - new Blob([write.value]).size, 0);
    if (bytes > limits.maxMegabytes * LIBRARY_MEGABYTE) throw new Error('Library full. Raise Storage limits, use shorter notes or a shorter title, or remove a session.');
    const touched = [];
    try {
        for (const write of writes) {
            if (GM_getValue(write.key, null) !== write.value) throw new Error('This session changed in another tab. Refresh the list.');
            touched.push(write); GM_setValue(write.key, write.next);
        }
        verifyLibraryCapacity();
        for (const write of writes) verifyLibraryWrite({key: write.key, value: write.next});
    } catch (error) {
        let failed = false;
        for (const write of touched.reverse()) {
            try {
                if (GM_getValue(write.key, null) === write.next) {
                    GM_setValue(write.key, write.value);
                    verifyLibraryWrite(write);
                }
            }
            catch (rollbackError) { failed = true; }
        }
        if (failed) throw new Error('Some session edits could not be undone. Refresh the library before retrying.');
        throw error;
    }
}
