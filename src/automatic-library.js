import { readAutomaticKeepingMinutes } from './library-capacity.js';
import { recordedCoverageMs } from './library-query.js';
import { readModelFavorite } from './library-models.js';
import { runtime } from './runtime.js';
import { getStorageKey } from './record-validation.js';
import { captureLiveSessionFile } from './session-capture.js';
import { createLibraryReader, keepSessionInLibrary } from './session-library.js';
import { getRoomEpoch } from './storage.js';

const checkpointInterval = 60000;
const reader = createLibraryReader();
let checkpoint = {room: '', identity: '', signature: '', phase: '', attemptedAt: null, savedAt: null, error: ''};
let preparation = null;

export function automaticLibraryStatus(room) {
    return checkpoint.room === room && checkpoint.identity === room + ':' + runtime.sessionStartedAt + ':' + runtime.activeRoomEpoch ?
        {...checkpoint} : {savedAt: null, error: ''};
}

export function automaticLibraryWarning(room) {
    const state = automaticLibraryStatus(room);
    return state.error ? {saveWarning: true, text: 'Library save pending', color: 'var(--panel-warning)',
        title: 'Automatic Library keeping could not finish. Live data remains in this tab. Open Library to retry or download a session file. ' + state.error} : null;
}

export function clearAutomaticLibraryStatus(room) {
    if (checkpoint.room === room) {
        checkpoint = {room, identity: '', signature: '', phase: '', attemptedAt: null, savedAt: null, error: ''};
        preparation = null;
    }
    reader.clear();
}

function checkpointContext(room) {
    if (!room || room === 'unknown' || !runtime.history.timestamps.length) return;
    const key = getStorageKey(room);
    if (runtime.activeSessionStorageKey !== key) return;
    const identity = room + ':' + runtime.sessionStartedAt + ':' + runtime.activeRoomEpoch;
    if (checkpoint.identity !== identity) {
        checkpoint = {room, identity, signature: '', phase: '', attemptedAt: null, savedAt: null, error: ''};
        preparation = null;
    }
    if (!readModelFavorite(room).autoKeep) { clearAutomaticLibraryStatus(room); return; }
    if (getRoomEpoch(key) !== runtime.activeRoomEpoch) return;
    const history = runtime.history;
    checkpoint.minimumMinutes = readAutomaticKeepingMinutes();
    checkpoint.coveredMs = recordedCoverageMs(history);
    checkpoint.waiting = checkpoint.coveredMs < checkpoint.minimumMinutes * 60000;
    if (checkpoint.waiting) { checkpoint.error = ''; return; }
    const phase = [runtime.isPaused, runtime.isStopped, runtime.stoppedAt].join(':');
    const signature = [history.timestamps[0], history.timestamps.at(-1), history.timestamps.length, phase].join(':');
    return {signature, phase};
}

function writeCheckpoint(room, signature, prepared) {
    const archive = captureLiveSessionFile(room);
    const result = keepSessionInLibrary(archive, '', prepared ? {read: () => reader.read(prepared)} : reader);
    checkpoint.signature = signature; checkpoint.savedAt = Date.now(); checkpoint.error = '';
    return result;
}

function checkpointFailed(room, error) {
    checkpoint.room = room; checkpoint.error = error.message || String(error);
    return {error: checkpoint.error};
}

function prepareCheckpoint(room, onSettled) {
    const job = {state: checkpoint, history: runtime.history, generation: runtime.initGuard, url: location.href};
    preparation = job;
    const current = () => preparation === job && checkpoint === job.state && runtime.history === job.history &&
        runtime.initGuard === job.generation && location.href === job.url;
    async function run() {
        let refresh = false;
        try {
            const prepared = await reader.prepare(current);
            if (!current()) return;
            refresh = true;
            // Capture the newest committed sample only after fresh consent,
            // ownership, room epoch and coverage checks. No archive is queued.
            const context = checkpointContext(room);
            if (context) writeCheckpoint(room, context.signature, prepared);
        } catch (error) {
            if (current()) { checkpointFailed(room, error); refresh = true; }
        } finally {
            if (preparation === job) preparation = null;
            if (refresh && runtime.initGuard === job.generation && location.href === job.url) onSettled();
        }
    }
    void run();
}

// Routine scans may prepare validation in short browser tasks. Explicit
// changes and lifecycle flushes still checkpoint synchronously.
export function keepFavoriteSession(room, force = false, onSettled = null) {
    try {
        const context = checkpointContext(room);
        if (!context) return;
        const {signature, phase} = context;
        const transition = checkpoint.phase && checkpoint.phase !== phase;
        if (!force && (signature === checkpoint.signature && !checkpoint.error ||
            !transition && checkpoint.attemptedAt !== null && Date.now() - checkpoint.attemptedAt < checkpointInterval)) return;
        if (onSettled && !force && !transition && preparation) return;
        checkpoint.attemptedAt = Date.now(); checkpoint.phase = phase;
        if (onSettled && !force && !transition) { prepareCheckpoint(room, onSettled); return; }
        preparation = null;
        return writeCheckpoint(room, signature);
    } catch (error) {
        return checkpointFailed(room, error);
    }
}
