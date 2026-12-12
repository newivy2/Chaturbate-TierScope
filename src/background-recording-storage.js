import { freezeRecordingData } from './immutable-data.js';
import { readAutomaticKeepingMinutes } from './library-capacity.js';
import { readModelFavorite } from './library-models.js';
import { recordedCoverageMs } from './library-query.js';
import { decodeLiveModelSource, LIVE_MODEL_PREFIX } from './live-model-data.js';
import { isStorageTimestamp, makeStorageId } from './record-validation.js';
import { roomFromUrl } from './room-context.js';
import { validateSessionFile } from './session-file-format.js';
import { createLibraryReader, keepSessionInLibrary } from './session-library.js';

export const BACKGROUND_RECORDING_PREFIX = 'tierscope:background-recording:v1:';
export const BACKGROUND_RECORDING_NOTICE = 'tierscope:background-recording-notice:v1';
export const BACKGROUND_RECORDING_TTL_MS = 3 * 60 * 60 * 1000;
const KEPT_PREFIX = 'tierscope:background-kept:v1:';
const CACHE_MAX_CHARS = 8 * 1024 * 1024;

function recordingRoom(value) {
    if (typeof value !== 'string') throw new Error('Invalid background recording room.');
    const room = value.toLowerCase();
    if (value !== value.trim() || !/^[a-z0-9_-]{1,100}$/.test(room) || !roomFromUrl('https://chaturbate.com/' + room + '/')) {
        throw new Error('Invalid background recording room.');
    }
    return room;
}

// Recovery persistence and Library keeping are separate writes. Either can fail
// while the manager retains the accepted samples in memory.
export function createBackgroundRecordingStore(effects) {
    const unconfirmedKeeps = new Map();
    let discovered = new Map();
    const keyFor = room => BACKGROUND_RECORDING_PREFIX + recordingRoom(room);
    function clean(room, input, savedAt) {
        const archive = effects.validateArchive(input?.archive), raw = input?.source, state = input?.state;
        if (!isStorageTimestamp(savedAt) || savedAt > effects.now() + 5000 || archive.room.toLowerCase() !== room ||
            !raw || raw.kind !== 'background' || raw.recordKey !== null || raw.recordSavedAt !== null ||
            typeof raw.revision !== 'string' || raw.revision.length > 512) throw new Error('Invalid background recording.');
        // Do not turn old checkpoints into a different source or discard their
        // history solely because an owner heartbeat is now stale.
        const metadata = decodeLiveModelSource({...raw, revision: ''}, LIVE_MODEL_PREFIX + raw.publisherId, effects.now());
        const history = archive.session.history, lastAt = history.timestamps.at(-1);
        if (!metadata || metadata.room !== room || metadata.roomEpoch !== 'background' ||
            metadata.sessionStartedAt !== archive.session.sessionStartedAt || metadata.sampleCount !== history.timestamps.length ||
            metadata.sampleAt !== lastAt || metadata.lastSeenAt > savedAt + 5000 || lastAt > savedAt + 5000) {
            throw new Error('Background source and recording do not match.');
        }
        if (!state || state.room !== room || typeof state.active !== 'boolean' || state.status !== metadata.status ||
            typeof state.message !== 'string' || state.message.length > 2000 || state.sampleCount !== metadata.sampleCount ||
            state.sampleAt !== metadata.sampleAt || !(state.nextAt === null || isStorageTimestamp(state.nextAt))) {
            throw new Error('Invalid background recording status.');
        }
        const absentSince = state.absentSince ?? null, absenceObservations = state.absenceObservations ?? 0;
        const absenceObservedAt = state.absenceObservedAt ?? absentSince;
        const absenceMs = absentSince === null ? 0 : Math.max(0, absenceObservedAt - absentSince);
        const stoppedReason = state.stoppedReason ?? null;
        if (!(absentSince === null || isStorageTimestamp(absentSince) && absentSince <= savedAt + 5000) ||
            !Number.isSafeInteger(absenceObservations) || absenceObservations < 0 ||
            !(absenceObservedAt === null || isStorageTimestamp(absenceObservedAt) && absenceObservedAt <= savedAt + 5000) ||
            absentSince === null && (absenceObservedAt !== null || absenceObservations !== 0) ||
            absentSince !== null && (absenceObservedAt === null || absenceObservedAt < absentSince) ||
            state.absenceMs !== undefined && state.absenceMs !== absenceMs ||
            !(stoppedReason === null || typeof stoppedReason === 'string' && stoppedReason.length <= 100)) {
            throw new Error('Invalid background absence status.');
        }
        return freezeRecordingData({schemaVersion: 1, room, savedAt, archive,
            source: {...metadata, kind: 'background', revision: raw.revision},
            state: {room, active: state.active, status: state.status, message: state.message,
                sampleCount: state.sampleCount, sampleAt: state.sampleAt, nextAt: state.nextAt,
                absentSince, absenceObservedAt, absenceObservations, absenceMs, stoppedReason}});
    }
    function decode(room, raw) {
        // Detection still reads each key. Only a byte-identical string and
        // immutable, validated snapshot can bypass the full history walk.
        const cached = discovered.get(room);
        if (cached && cached.raw === raw && cached.at <= effects.now()) return cached.record;
        const record = JSON.parse(raw);
        if (!record || record.schemaVersion !== 1 || record.room !== room) throw new Error('Unsupported background recording.');
        return clean(room, record, record.savedAt);
    }
    function read(room) {
        room = recordingRoom(room);
        const raw = effects.get(keyFor(room), undefined);
        if (raw === undefined) return null;
        const record = decode(room, raw);
        return effects.now() - record.savedAt > BACKGROUND_RECORDING_TTL_MS ? null : record;
    }
    function readKeepMarker(room) {
        const raw = effects.get(KEPT_PREFIX + room, undefined);
        if (raw === undefined) return raw;
        // An inaccessible or damaged marker is not evidence of a missing keep.
        let marker;
        try {marker = JSON.parse(raw);} catch (_) { /* Report a storage error below. */ }
        const identity = typeof marker?.[0] === 'string' && /^([a-z0-9-]{1,160}):([a-z0-9_-]{1,100}):background@(\d+)$/i.exec(marker[0]);
        if (!Array.isArray(marker) || marker.length !== 2 || identity?.[2] !== room || !isStorageTimestamp(marker[1]) ||
            JSON.stringify(marker) !== raw) throw new Error('Invalid background keep marker.');
        return raw;
    }
    function expire(room, key, raw) {
        if (effects.get(key, undefined) !== raw) return false;
        effects.remove(key);
        if (effects.get(key, undefined) !== undefined) return false;
        unconfirmedKeeps.delete(room);
        const marker = readKeepMarker(room);
        if (marker !== undefined && effects.get(key, undefined) === undefined &&
            effects.get(KEPT_PREFIX + room, undefined) === marker) effects.remove(KEPT_PREFIX + room);
        return true;
    }
    function discover(cleanup) {
        const result = {records: [], cleared: 0, changed: 0, damaged: 0};
        const next = new Map();
        let chars = 0;
        for (const key of effects.list().filter(value => value.startsWith(BACKGROUND_RECORDING_PREFIX))) {
            try {
                const room = key.slice(BACKGROUND_RECORDING_PREFIX.length);
                if (keyFor(room) !== key) throw new Error('Invalid background recording key.');
                const raw = effects.get(key, undefined);
                if (raw === undefined) continue;
                const at = effects.now(), record = decode(room, raw);
                if (at - record.savedAt > BACKGROUND_RECORDING_TTL_MS) {
                    if (cleanup) {
                        if (expire(room, key, raw)) result.cleared++; else result.changed++;
                    }
                    continue;
                }
                result.records.push(record);
                if (typeof raw === 'string' && chars + raw.length <= CACHE_MAX_CHARS) {
                    next.set(room, {at, raw, record}); chars += raw.length;
                }
            } catch (_) {result.damaged++;}
        }
        discovered = next;
        return result;
    }
    function keepFavorite(record, {fromDiscovery = false, recoverySaved = true} = {}) {
        const room = record.room, state = {saved: false, waiting: false, error: ''};
        try {
            const preference = effects.favorite(room);
            if (!preference.favorite || !preference.autoKeep) return state;
            const minimumMinutes = effects.minimumMinutes(), coveredMs = recordedCoverageMs(record.archive.session.history);
            Object.assign(state, {minimumMinutes, coveredMs, waiting: coveredMs < minimumMinutes * 60000});
            if (state.waiting) return state;
            // Status, owner and revision can change without a new sample. Remember
            // completed keeps across tabs, even if the user deletes the Library
            // entry. Each new accepted sample advances sampleAt strictly.
            const key = KEPT_PREFIX + room, signature = JSON.stringify([record.source.id, record.source.sampleAt]);
            const before = readKeepMarker(room);
            if (before === signature) {
                unconfirmedKeeps.delete(room);
                return {...state, saved: true};
            }
            // Discovery may have preceded an asynchronous lease change. Only
            // pending writes require a fresh recording, expiry and consent check.
            if (fromDiscovery) return retryFavorite(room);
            if (unconfirmedKeeps.get(room) !== signature) {
                if (effects.get(key, undefined) !== before) throw new Error('The background keep changed in another tab.');
                Object.assign(state, effects.keep(record.archive));
                unconfirmedKeeps.set(room, signature);
            }
            state.saved = true;
            if (recoverySaved) {
                const current = effects.get(key, undefined);
                if (current !== signature) {
                    if (current !== before) throw new Error('The background keep changed in another tab.');
                    effects.set(key, signature);
                    if (effects.get(key, undefined) !== signature) throw new Error('The background keep could not be verified.');
                }
                unconfirmedKeeps.delete(room);
            }
            return state;
        } catch (error) {return {...state, error: error.message || String(error)};}
    }
    function save(room, input) {
        let record;
        try {room = recordingRoom(room); record = clean(room, input, effects.now());}
        catch (error) {return {saved: false, error: error.message || String(error), library: {saved: false, waiting: false, error: ''}};}
        const key = keyFor(room), value = JSON.stringify(record);
        let saved = false, error = '', before, attempted = false;
        try {
            before = effects.get(key, undefined);
            if (before !== undefined) {
                const previous = decode(room, before), prior = previous.archive.session, next = record.archive.session;
                if (prior.sessionStartedAt > next.sessionStartedAt || prior.sessionStartedAt === next.sessionStartedAt &&
                    (previous.source.sampleAt > record.source.sampleAt || previous.source.sampleCount > record.source.sampleCount)) {
                    throw new Error('A newer background recording already exists.');
                }
            }
            if (effects.get(key, undefined) !== before) throw new Error('Background recording changed in another tab.');
            attempted = true; effects.set(key, value);
            if (effects.get(key, undefined) !== value) throw new Error('Background recording save could not be verified.');
            saved = true;
        } catch (failure) {
            error = failure.message || String(failure);
            try {
                if (attempted && effects.get(key, undefined) === value) {
                    if (before === undefined) effects.remove(key); else effects.set(key, before);
                }
            } catch (_) {error += ' Recovery rollback could not be verified.';}
        }
        // A recovery-key failure need not prevent a favorite's independently
        // authorized Library save, and a Library failure cannot erase recovery.
        const library = keepFavorite(record, {recoverySaved: saved});
        if (library.error) error = (error ? error + ' ' : '') + library.error;
        if (saved && effects.notice) {
            try {effects.notice({version: 1, room, at: record.savedAt, revision: record.source.revision});}
            catch (_) { /* Discovery polling recovers missed notifications. */ }
        }
        return {saved, error, library};
    }
    function retryFavorite(room, snapshot) {
        try {
            const record = snapshot || read(room);
            if (!record || record.room !== recordingRoom(room) || effects.now() - record.savedAt > BACKGROUND_RECORDING_TTL_MS) {
                return {saved: false, waiting: false, error: 'No recent background recovery recording is available.'};
            }
            // Keeping a favorite is independent of session recovery. Retrying a
            // full Library must not refresh the three-hour recovery lifetime.
            return keepFavorite(record, {fromDiscovery: !!snapshot});
        } catch (error) {return {saved: false, waiting: false, error: error.message || String(error)};}
    }
    return {read, readAll: () => discover(false).records, save, retryFavorite, cleanupExpired: () => discover(true)};
}

const libraryReader = createLibraryReader();
const store = createBackgroundRecordingStore({
    now: () => Date.now(), get: (key, fallback) => GM_getValue(key, fallback),
    set: (key, value) => GM_setValue(key, value), remove: key => GM_deleteValue(key), list: () => GM_listValues(),
    notice: notice => GM_setValue(BACKGROUND_RECORDING_NOTICE, {...notice, revision: makeStorageId()}),
    validateArchive: validateSessionFile, favorite: readModelFavorite, minimumMinutes: readAutomaticKeepingMinutes,
    keep: archive => keepSessionInLibrary(archive, '', libraryReader)
});
export function readBackgroundRecording(room) {return store.read(room);}
export function readAllBackgroundRecordings() {return store.readAll();}
export function saveBackgroundRecording(room, value) {return store.save(room, value);}
export function retryFavoriteBackgroundRecording(room, snapshot) {return store.retryFavorite(room, snapshot);}
export function cleanupExpiredBackgroundRecordings() {return store.cleanupExpired();}
