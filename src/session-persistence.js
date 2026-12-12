import { restoreScheduledInterval } from './acquisition-state.js';
import { keepFavoriteSession } from './automatic-library.js';
import { readAllTimeHighs, sessionAllTimeHighs, storeAllTimeHighs } from './highs-store.js';
import { clearRestoredSessionFrame, prepareSessionHighsForSave, restoreLiveSession } from './live-session.js';
import { restoreTrendPreferences } from './panel-preferences.js';
import { bindRestoredLiveModel, publishLiveModelSource } from './live-model-sources.js';
import { createPlaybackSnapshot, getPlaybackFrame } from './playback-data.js';
import { updateAcquisitionStatus } from './presentation-status.js';
import { refreshPanelOptions } from './presentation.js';
import { getStorageKey } from './record-validation.js';
import { leavePlayback } from './replay.js';
import { runtime } from './runtime.js';
import { noteSessionSave } from './session-health.js';
import { getEffectiveScanIntervalSeconds } from './session-selectors.js';
import { getRoomEpoch, inspectStoredSession, writeSessionRecord } from './storage.js';
import { log } from './utils.js';

export function restoreSessionState(data) {
    var snapshot = createPlaybackSnapshot(data.history);
    restoreLiveSession(data, getPlaybackFrame(snapshot, snapshot.durationMs));
    restoreScheduledInterval(getEffectiveScanIntervalSeconds());
    restoreTrendPreferences(data.trendComparisonMode, data.autoTrendEscalation);
}

function refreshSaveFeedback() {
    try { updateAcquisitionStatus(); refreshPanelOptions(); }
    catch (error) { log('Save feedback unavailable: ' + error.message); }
}

export function saveSession(model, flushLibrary = false, deferLibrary = false) {
    if (!model || model === 'unknown') return;
    try {
        var savedAt = null;
        var result = writeSessionRecord(model, () => {
            prepareSessionHighsForSave();
            savedAt = Date.now();
            return {
                schemaVersion: runtime.STORAGE_SCHEMA_VERSION,
                producerVersion: runtime.TIERSCOPE_VERSION,
                timestamp: savedAt,
                history: runtime.history,
                tierHighTimes: runtime.tierHighTimes,
                withTokensHighTime: runtime.withTokensHighTime,
                totalHighTime: runtime.totalHighTime,
                anonHighTime: runtime.anonHighTime,
                femaleTransHighTime: runtime.femaleTransHighTime,
                roomTotalHigh: runtime.roomTotalHigh,
                roomTotalHighTime: runtime.roomTotalHighTime,
                trackingStartTime: runtime.trackingStartTime,
                sessionStartedAt: runtime.sessionStartedAt,
                sessionStartEstimated: runtime.sessionStartEstimated,
                sessionHighs: runtime.sessionHighs,
                roomEpoch: runtime.activeRoomEpoch,
                isPaused: runtime.isPaused,
                isStopped: runtime.isStopped,
                stoppedAt: runtime.stoppedAt,
                stopReason: runtime.stopReason,
                broadcasterAbsence: runtime.broadcasterAbsence,
                absencePausedAt: runtime.absencePausedAt,
                absenceOverrideActive: runtime.absenceOverrideActive,
                pausedElapsedTime: runtime.pausedElapsedTime,
                previousCounts: runtime.previousCounts,
                hasTrendBaseline: runtime.hasTrendBaseline,
                trendComparisonMode: runtime.trendComparisonMode,
                autoTrendEscalation: runtime.autoTrendEscalation
            };
        });
        if (result.status === 'reset') {
            runtime.sessionStorageNotice = result.message;
            updateAcquisitionStatus();
        } else if (result.status === 'saved') {
            noteSessionSave(model);
        } else if (result.status === 'failed') {
            noteSessionSave(model, result.error);
            log('Failed to save session: ' + result.error);
        }
        return result;
    } catch (e) {
        noteSessionSave(model, e.message || String(e));
        log('Failed to save session: ' + e);
        return {status: 'failed', error: e.message || String(e)};
    } finally {
        keepFavoriteSession(model, flushLibrary, deferLibrary ? refreshSaveFeedback : null);
        publishLiveModelSource(result?.status === 'saved' ? savedAt : null);
        refreshSaveFeedback();
    }
}

export function loadSession(model) {
    clearRestoredSessionFrame();
    if (!model || model === 'unknown') return false;
    leavePlayback(false);
    var key = getStorageKey(model);
    // Do not grant the new room write access until its reset generation is known.
    runtime.activeSessionStorageKey = null;
    runtime.activeRoomEpoch = null;
    const epoch = getRoomEpoch(key);
    if (typeof epoch !== 'string' || !/^[a-z0-9-]{1,160}$/i.test(epoch)) throw new Error('Invalid room reset identifier.');
    runtime.activeRoomEpoch = epoch;
    runtime.activeSessionStorageKey = key;
    runtime.sessionStorageNotice = '';
    var allTime = readAllTimeHighs(model);
    var saved = inspectStoredSession(model, true);
    if (saved.protected || !saved.data) return false;
    var age = Date.now() - saved.data.timestamp;
    restoreSessionState(saved.data);
    bindRestoredLiveModel(model, saved.recordKey, saved.data.timestamp);
    // Bootstrap once from available, validated local session highs. A
    // deliberate ATH clear changes the epoch and disables this bootstrap.
    if (!allTime.error && allTime.epoch === 'initial' && !allTime.keys.length && saved.data.history.timestamps.length) {
        storeAllTimeHighs(model, sessionAllTimeHighs(saved.data, 'saved'));
    }
    log('Session restored for ' + model + ' (' + Math.round(age/60000) + ' min old; ' +
        (saved.legacy ? 'validated legacy schema 1' : 'storage schema ' + runtime.STORAGE_SCHEMA_VERSION) +
        '; producer ' + (saved.producerVersion === null ? 'unknown' : saved.producerVersion) + ')');
    return true;
}
