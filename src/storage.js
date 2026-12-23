import { getHistoryBreaks } from './history-data.js';
import { getStorageKey, hasStorageField, isStorageNumber, isStorageObject, isStorageTimestamp, makeStorageId } from './record-validation.js';
import { runtime } from './runtime.js';
import { log } from './utils.js';

export function roomEpochKey(key) { return runtime.ROOM_EPOCH_PREFIX + key.slice(runtime.STORAGE_KEY_PREFIX.length); }

export function roomTabPrefix(key) { return runtime.TAB_RECORD_PREFIX + key.slice(runtime.STORAGE_KEY_PREFIX.length) + ':'; }

export function getRoomEpoch(key) { return GM_getValue(roomEpochKey(key), 'legacy'); }

// Reuse validation for unchanged candidates in the last inspected room. Keep
// only their raw text and ranking metadata, with a separate limit from Library.
const MAX_SAVED_CANDIDATE_CHARS = 4 * 1024 * 1024;
const MAX_SAVED_CANDIDATES = 32;
let candidateRoom = null;
let savedCandidates = new Map();

function savedCandidate(data, source, raw = source, legacy = false) {
    const times = data.history.timestamps;
    return {source, raw, timestamp: data.timestamp, roomEpoch: data.roomEpoch,
        sampleCount: times.length, sampleTime: times.length ? Math.max.apply(null, times) : -1,
        producerVersion: typeof data.producerVersion === 'string' ? data.producerVersion : null, legacy};
}

function hasLegacyViewerNames(data) {
    return hasStorageField(data, 'sessionUniqueUsers') || hasStorageField(data, 'sessionFemaleTransUsers');
}

function validateSavedCandidate(raw, tabRecord) {
    if (typeof raw !== 'string') throw new Error('Saved session must be JSON text');
    const parsed = JSON.parse(raw);
    const schema = determineStorageSchema(parsed);
    const data = migrateStoredSession(parsed, schema);
    validateStoredSession(data);
    if (tabRecord && typeof data.roomEpoch !== 'string') throw new Error('Missing tab record epoch');
    // Ignore obsolete names on restore without rewriting another tab's record.
    if (hasLegacyViewerNames(parsed)) {
        delete parsed.sessionUniqueUsers; delete parsed.sessionFemaleTransUsers;
        return savedCandidate(data, raw, JSON.stringify(parsed), schema.legacy);
    }
    return savedCandidate(data, raw, raw, schema.legacy);
}

export function readSavedSession(key, {metadata = false} = {}) {
    var epoch = getRoomEpoch(key);
    var prefix = roomTabPrefix(key);
    var keys = GM_listValues().filter(function(candidate) { return candidate.startsWith(prefix); });
    if (epoch === 'legacy') keys.unshift(key);
    const previousCandidates = candidateRoom === key ? savedCandidates : null;
    const nextCandidates = new Map();
    const written = runtime.sessionStorageStatus.get(key)?.written;
    let cachedChars = 0;
    var selected;
    var warnings = [];
    keys.forEach(function(candidate) {
        try {
            var raw = GM_getValue(candidate, undefined);
            if (typeof raw === 'undefined') return;
            const cached = candidate === written?.key ? written.record : previousCandidates?.get(candidate);
            const record = cached && cached.source === raw ? cached : validateSavedCandidate(raw, candidate !== key);
            // Validate before any deletion. Unsupported or corrupt records remain
            // untouched, and cannot prevent a compatible sibling from restoring.
            // Expiration also applies to old epochs, including late post-Reset writes.
            if (Date.now() - record.timestamp > runtime.STORAGE_MAX_AGE_MS) {
                if (candidate !== key) GM_deleteValue(candidate);
                return;
            }
            const chars = record.raw.length;
            if (record.source === record.raw && nextCandidates.size < MAX_SAVED_CANDIDATES && cachedChars + chars <= MAX_SAVED_CANDIDATE_CHARS) {
                nextCandidates.set(candidate, record);
                cachedChars += chars;
            }
            if (candidate !== key && record.roomEpoch !== epoch) return;
            var rank = [record.sampleTime, record.sampleCount, record.timestamp, candidate === key ? 0 : 1, candidate];
            if (!selected || rank.some(function(value, i) {
                return value > selected.rank[i] && rank.slice(0, i).every(function(v, j) { return v === selected.rank[j]; });
            })) selected = {record, rank, recordKey: candidate};
        } catch (error) {
            warnings.push(candidate + ': ' + error.message);
        }
    });
    candidateRoom = key;
    savedCandidates = nextCandidates;
    var previous = runtime.sessionRecordWarnings.get(key) || [];
    warnings.forEach(function(warning) {
        if (previous.indexOf(warning) === -1) log('Saved record skipped and retained: ' + warning);
    });
    runtime.sessionRecordWarnings.set(key, warnings);
    if (!metadata) return selected?.record.raw;
    return selected && {...selected.record, recordKey: selected.recordKey};
}

export function determineStorageSchema(data) {
    if (!isStorageObject(data)) throw new Error('Saved session must be an object');
    if (!hasStorageField(data, 'schemaVersion')) return { version: 1, legacy: true };
    if (!Number.isSafeInteger(data.schemaVersion) || data.schemaVersion < 0) {
        throw new Error('Invalid storage schemaVersion');
    }
    return { version: data.schemaVersion, legacy: false };
}

export function migrateStoredSession(data, schema) {
    if (schema.version > runtime.STORAGE_SCHEMA_VERSION) {
        throw new Error('Newer storage schema ' + schema.version + '; this build supports ' + runtime.STORAGE_SCHEMA_VERSION);
    }
    if (schema.version === 1) return Object.assign({}, data, { schemaVersion: runtime.STORAGE_SCHEMA_VERSION });
    if (schema.version !== runtime.STORAGE_SCHEMA_VERSION) {
        throw new Error('Unsupported storage schema ' + schema.version + '; no migration path to ' + runtime.STORAGE_SCHEMA_VERSION);
    }
    return data;
}

export function validateStoredSession(data, {sessionFile = false} = {}) {
    function requireField(condition, field) {
        if (!condition) throw new Error('Invalid saved-session field: ' + field);
    }
    requireField(isStorageObject(data), 'record');
    if (hasStorageField(data, 'schemaVersion')) {
        requireField(data.schemaVersion === runtime.STORAGE_SCHEMA_VERSION, 'schemaVersion');
    }
    if (hasStorageField(data, 'producerVersion')) {
        requireField(typeof data.producerVersion === 'string', 'producerVersion');
    }
    requireField(isStorageTimestamp(data.timestamp), 'timestamp');
    requireField(isStorageObject(data.history), 'history');
    requireField(Array.isArray(data.history.timestamps), 'history.timestamps');
    requireField(data.history.timestamps.length <= runtime.MAX_HISTORY_LENGTH, 'history length');
    requireField(data.history.timestamps.every(isStorageTimestamp), 'history.timestamps');
    // Legacy storage may lack highs and allows fractional values. Session
    // files require highs and whole counts. Check the peak in the same pass.
    const checkHighs = sessionFile || hasStorageField(data, 'sessionHighs');
    if (checkHighs) requireField(isStorageObject(data.sessionHighs), 'sessionHighs');
    runtime.STORAGE_HISTORY_SERIES.forEach(function(field) {
        const series = data.history[field], name = 'history.' + field;
        requireField(Array.isArray(series) && series.length === data.history.timestamps.length, name);
        let peak = 0;
        for (let i = 0; i < series.length; i++) {
            const value = series[i];
            requireField(isStorageNumber(value), name);
            if (sessionFile && !Number.isSafeInteger(value)) throw new Error('Session counts must be whole numbers.');
            if (value > peak) peak = value;
        }
        if (checkHighs) {
            const high = data.sessionHighs[field];
            requireField(isStorageObject(high) && isStorageNumber(high.value) &&
                (high.time === null || isStorageTimestamp(high.time)), 'sessionHighs.' + field);
            requireField(high.value >= peak, 'sessionHighs.' + field + ' below retained history');
            requireField(high.value === 0 || high.time !== null, 'sessionHighs.' + field + '.time');
            if (sessionFile && !Number.isSafeInteger(high.value)) throw new Error('Session counts must be whole numbers.');
        }
    });
    if (hasStorageField(data.history, 'breaks')) {
        requireField(Array.isArray(data.history.breaks) && data.history.breaks.length === data.history.timestamps.length &&
            data.history.breaks.every(function(value) { return typeof value === 'boolean'; }), 'history.breaks');
    }
    if (hasStorageField(data, 'previousCounts')) {
        requireField(isStorageObject(data.previousCounts), 'previousCounts');
        runtime.STORAGE_HISTORY_SERIES.forEach(function(field) {
            requireField(isStorageNumber(data.previousCounts[field]), 'previousCounts.' + field);
        });
    }
    if (hasStorageField(data, 'tierHighTimes')) {
        requireField(isStorageObject(data.tierHighTimes), 'tierHighTimes');
        Object.keys(data.tierHighTimes).forEach(function(tier) {
            requireField(hasStorageField(runtime.TIERS, tier) &&
                (data.tierHighTimes[tier] === null || isStorageTimestamp(data.tierHighTimes[tier])), 'tierHighTimes.' + tier);
        });
    }
    runtime.STORAGE_NULLABLE_TIMES.forEach(function(field) {
        if (hasStorageField(data, field)) {
            requireField(data[field] === null || isStorageTimestamp(data[field]), field);
        }
    });
    if (hasStorageField(data, 'roomEpoch')) requireField(typeof data.roomEpoch === 'string', 'roomEpoch');
    if (hasStorageField(data, 'sessionStartEstimated')) requireField(typeof data.sessionStartEstimated === 'boolean', 'sessionStartEstimated');
    if (hasStorageField(data, 'roomTotalHigh')) requireField(isStorageNumber(data.roomTotalHigh), 'roomTotalHigh');
    if (hasStorageField(data, 'pausedElapsedTime')) {
        requireField(isStorageTimestamp(data.pausedElapsedTime) &&
            data.pausedElapsedTime <= Math.min(data.timestamp, Date.now()), 'pausedElapsedTime');
    }
    if (hasStorageField(data, 'trendComparisonMode')) {
        requireField(typeof data.trendComparisonMode === 'string' &&
            hasStorageField(runtime.TREND_PRESETS, data.trendComparisonMode), 'trendComparisonMode');
    }
    ['isPaused', 'isStopped', 'hasTrendBaseline', 'autoTrendEscalation', 'absenceOverrideActive'].forEach(function(field) {
        if (hasStorageField(data, field)) requireField(typeof data[field] === 'boolean', field);
    });
    if (data.isStopped) {
        requireField(data.isPaused === true && isStorageTimestamp(data.stoppedAt), 'stopped state');
        requireField(data.stopReason === 'manual' || data.stopReason === 'absence', 'stopReason');
    }
    if (hasStorageField(data, 'absencePausedAt') && data.absencePausedAt !== null) {
        requireField(isStorageTimestamp(data.absencePausedAt) && data.absencePausedAt <= data.timestamp &&
            data.isPaused === true && data.absenceOverrideActive !== true && isStorageObject(data.broadcasterAbsence) &&
            data.broadcasterAbsence.missing >= 2 && isStorageTimestamp(data.broadcasterAbsence.since) &&
            data.absencePausedAt === data.broadcasterAbsence.since + runtime.ABSENCE_PAUSE_MS, 'absencePausedAt');
    }
    if (hasStorageField(data, 'broadcasterAbsence')) {
        var absence = data.broadcasterAbsence;
        requireField(isStorageObject(absence) && Number.isSafeInteger(absence.missing) && absence.missing >= 0 &&
            absence.missing <= 1000000 && (absence.missing === 0 ? absence.since === null :
            isStorageTimestamp(absence.since) && absence.since <= data.timestamp), 'broadcasterAbsence');
    }
}

export function normalizeStoredSession(data) {
    var normalized = {
        timestamp: data.timestamp,
        history: Object.fromEntries(['timestamps'].concat(runtime.STORAGE_HISTORY_SERIES).map(function(field) {
            return [field, data.history[field].slice()];
        })),
        previousCounts: Object.fromEntries(runtime.STORAGE_HISTORY_SERIES.map(function(field) {
            return [field, hasStorageField(data, 'previousCounts') ? data.previousCounts[field] : 0];
        })),
        hasTrendBaseline: hasStorageField(data, 'previousCounts') && data.hasTrendBaseline === true,
        isPaused: data.isPaused === true,
        isStopped: data.isStopped === true,
        stoppedAt: data.isStopped ? data.stoppedAt : null,
        stopReason: data.isStopped ? data.stopReason : null,
        absencePausedAt: hasStorageField(data, 'absencePausedAt') ? data.absencePausedAt : null,
        absenceOverrideActive: data.absenceOverrideActive === true,
        broadcasterAbsence: data.broadcasterAbsence ? Object.assign({}, data.broadcasterAbsence) : { since: null, missing: 0 },
        trendComparisonMode: hasStorageField(data, 'trendComparisonMode') ? data.trendComparisonMode : 'last',
        autoTrendEscalation: !hasStorageField(data, 'autoTrendEscalation') || data.autoTrendEscalation,
        roomTotalHigh: hasStorageField(data, 'roomTotalHigh') ? data.roomTotalHigh : 0,
        pausedElapsedTime: hasStorageField(data, 'pausedElapsedTime') ? data.pausedElapsedTime : 0
    };
    ['tierHighTimes'].forEach(function(field) {
        normalized[field] = hasStorageField(data, field) ? Object.fromEntries(Object.entries(data[field])) : {};
    });
    runtime.STORAGE_NULLABLE_TIMES.forEach(function(field) {
        normalized[field] = hasStorageField(data, field) ? data[field] : null;
    });
    normalized.history.breaks = getHistoryBreaks(data.history).slice();
    normalized.sessionHighs = {};
    runtime.STORAGE_HISTORY_SERIES.forEach(function(key) {
        if (data.sessionHighs && data.sessionHighs[key]) {
            const {value, time} = data.sessionHighs[key];
            normalized.sessionHighs[key] = {value, time};
        } else {
            // Legacy highs cannot be recovered beyond retained history. Rebuild
            // both the value and its timestamp from the same actual sample.
            var values = normalized.history[key];
            var value = Math.max.apply(null, [0].concat(values));
            normalized.sessionHighs[key] = { value: value,
                time: value > 0 ? normalized.history.timestamps[values.indexOf(value)] : null };
        }
    });
    normalized.sessionStartEstimated = data.sessionStartEstimated === true;
    if (!hasStorageField(data, 'sessionStartedAt')) {
        var knownTimes = [data.trackingStartTime, data.roomTotalHighTime].concat(normalized.history.timestamps)
            .filter(function(time) { return typeof time === 'number' && time > 0; });
        normalized.sessionStartedAt = knownTimes.length ? Math.min.apply(null, knownTimes) : null;
        normalized.sessionStartEstimated = knownTimes.length > 0;
    }
    return normalized;
}

export function protectSessionStorage(key, reason, producerVersion) {
    var prior = runtime.sessionStorageStatus.get(key);
    if (prior && prior.protected) return prior;
    var status = { protected: true, reason: reason, producerVersion: producerVersion == null ? null : producerVersion };
    runtime.sessionStorageStatus.set(key, status);
    log('Storage protected for ' + key + ': ' + reason +
        '. Saved data retained; automatic writes disabled until explicit Reset. Using a clean in-memory session on load.');
    return status;
}

export function inspectStoredSession(model, restore) {
    var key = getStorageKey(model);
    var prior = runtime.sessionStorageStatus.get(key);
    if (prior && prior.protected) return prior;
    var producerVersion = null;
    try {
        const selected = readSavedSession(key, {metadata: true});
        var raw = selected?.raw;
        if (!restore && prior && prior.raw === raw) return prior;
        if (!selected) {
            var empty = { protected: false, raw: raw, producerVersion: null };
            runtime.sessionStorageStatus.set(key, empty);
            return empty;
        }
        producerVersion = selected.producerVersion;
        var status = { protected: false, raw: raw, producerVersion: producerVersion, legacy: selected.legacy };
        runtime.sessionStorageStatus.set(key, status);
        if (!restore) return status;
        const parsed = JSON.parse(raw);
        const data = normalizeStoredSession(migrateStoredSession(parsed, determineStorageSchema(parsed)));
        // A restored tab can point readers at a validated history without
        // acquiring write access to the original tab's key.
        const recordKey = selected.recordKey !== key && selected.roomEpoch === runtime.activeRoomEpoch &&
            parsed.sessionStartedAt === data.sessionStartedAt ? selected.recordKey : null;
        return {...status, data, recordKey};
    } catch (e) {
        return protectSessionStorage(key, e.message, producerVersion);
    }
}

export function getStorageReportStatus(model) {
    if (!model || model === 'unknown') return { producer: 'Unknown (no saved session)', access: 'No room' };
    var status = inspectStoredSession(model, false);
    var warnings = runtime.sessionRecordWarnings.get(getStorageKey(model)) || [];
    return {
        producer: status.producerVersion === null ? (status.legacy ? 'Unknown (legacy session)' : 'Unknown') :
            (status.producerVersion || '(empty string)'),
        access: status.protected ? 'Protected / read-only: ' + status.reason :
            (runtime.sessionStorageNotice || (runtime.activeSessionStorageKey === getStorageKey(model) ? 'Writable (separate tab record)' : 'Not initialized')) +
            (warnings.length ? '; ' + warnings.length + ' skipped record(s) retained; see console' : '')
    };
}

export function deleteSession(model) {
    if (!model || model === 'unknown') return;
    var key = getStorageKey(model);
    try {
        // Invalidate every old tab before clearing this tab's data. Late writes
        // carry the old epoch and cannot become the restored session.
        runtime.activeRoomEpoch = makeStorageId();
        GM_setValue(roomEpochKey(key), runtime.activeRoomEpoch);
        GM_listValues().filter(function(candidate) { return candidate.indexOf(roomTabPrefix(key)) === 0; })
            .forEach(function(candidate) { GM_deleteValue(candidate); });
        GM_deleteValue(key);
        runtime.sessionStorageStatus.delete(key);
        runtime.sessionRecordWarnings.delete(key);
        runtime.sessionStorageNotice = '';
        log('Session deleted for ' + model);
    } catch (e) {
        protectSessionStorage(key, 'Explicit Reset could not delete saved session: ' + e.message,
            (runtime.sessionStorageStatus.get(key) || {}).producerVersion);
        log('Reset cleared live tracking but saved storage remains protected: ' + e.message);
    }
}

// Storage returns outcomes to its caller. It never renders a panel, changes the
// live session, or starts/stops playback.
function getSessionWriteStatus(model) {
    try {
        if (!model || model === 'unknown') return {status: 'inactive'};
        var key = getStorageKey(model);
        if (runtime.activeSessionStorageKey !== key) return {status: 'inactive'};
        if (inspectStoredSession(model, false).protected) return {status: 'protected'};
        if (getRoomEpoch(key) !== runtime.activeRoomEpoch) return {status: 'reset',
            message: 'Reset in another tab — local data only; export TXT/CSV before reloading'};
        return {status: 'ready'};
    } catch (error) {
        return {status: 'failed', error: error.message || String(error)};
    }
}

export function writeSessionRecord(model, recordOrFactory) {
    var access = getSessionWriteStatus(model);
    if (access.status !== 'ready') return access;
    try {
        var key = getStorageKey(model);
        var saveData = typeof recordOrFactory === 'function' ? recordOrFactory() : recordOrFactory;
        // A captured record from before a Reset must not enter the new epoch.
        if (saveData.roomEpoch !== runtime.activeRoomEpoch) return {status: 'stale'};
        validateStoredSession(saveData);
        var raw = JSON.stringify(saveData);
        // A tab returning after expiration gets a new record ID. No read/modify/
        // write of a shared history key, even when two tabs save simultaneously.
        var tabRecord = runtime.tabRecords.get(key);
        if (!tabRecord || Date.now() - tabRecord.savedAt > runtime.STORAGE_MAX_AGE_MS) {
            tabRecord = { id: makeStorageId(), savedAt: Date.now() };
        }
        const recordKey = roomTabPrefix(key) + tabRecord.id;
        const written = !hasLegacyViewerNames(saveData) && hasStorageField(saveData, 'schemaVersion') ?
            {key: recordKey, record: savedCandidate(saveData, raw)} : null;
        GM_setValue(recordKey, raw);
        if (GM_getValue(recordKey, null) !== raw) throw new Error('Could not verify the saved session.');
        tabRecord.savedAt = Date.now();
        runtime.tabRecords.set(key, tabRecord);
        runtime.sessionStorageStatus.set(key, { protected: false, raw: raw, producerVersion: saveData.producerVersion, legacy: false, written });
        log('Session saved for ' + model + ' (storage schema ' + runtime.STORAGE_SCHEMA_VERSION + ', producer ' + saveData.producerVersion + ')');
        return {status: 'saved'};
    } catch (error) {
        return {status: 'failed', error: error.message || String(error)};
    }
}
