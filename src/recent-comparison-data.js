import { isOngoingLiveModelStatus } from './live-model-data.js';

export const RECENT_COMPARISON_MS = 24 * 60 * 60 * 1000;

/** @param {number} value */
function timestamp(value) { return Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000; }

/** @type {WeakMap<number[], {times:number[],indices:number[]|null,firstAt:number}>} */
const sampleIndexes = new WeakMap();

/** @param {number[]} times */
function sampleIndex(times) {
    const cached = Object.isFrozen(times) && sampleIndexes.get(times);
    if (cached) return cached;
    let ordered = true, previous = -1;
    for (const time of times) {
        if (!timestamp(time) || time < previous) {ordered = false; break;}
        previous = time;
    }
    if (ordered) {
        const result = {times, indices: null, firstAt: times[0] ?? 0};
        if (Object.isFrozen(times)) sampleIndexes.set(times, result);
        return result;
    }
    const samples = times.flatMap((time, index) => timestamp(time) ? [{time, index}] : []);
    const firstAt = samples[0]?.time ?? 0;
    samples.sort((a, b) => a.time - b.time || a.index - b.index);
    const result = {times: samples.map(sample => sample.time), indices: samples.map(sample => sample.index), firstAt};
    if (Object.isFrozen(times)) sampleIndexes.set(times, result);
    return result;
}

/** @param {number[]} times @param {number} at @param {boolean} after */
function sampleBoundary(times, at, after) {
    let lo = 0, hi = times.length;
    while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (times[mid] < at || after && times[mid] === at) lo = mid + 1; else hi = mid;
    }
    return lo;
}

// Only the selected ongoing session of a model is live. An older recording of
// that same model must not inherit the current tab's style. Discovery supplies
// validated metadata and already converts expired leases/epochs to stale/reset;
// this projection does no history reads, scans or clock-dependent work.
export function buildRecentComparisonStyles(entries, sources, currentRoom = '') {
    if (!Array.isArray(entries)) throw new Error('Invalid recent comparison style input.');
    const winners = new Map(), primaryRoom = typeof currentRoom === 'string' ? currentRoom.toLowerCase() : '';
    for (const source of Array.isArray(sources) ? sources : []) {
        if (!source || typeof source.room !== 'string' || !source.room.length ||
            typeof source.id !== 'string' || !source.id.length || typeof source.roomEpoch !== 'string' || !source.roomEpoch.length ||
            !isOngoingLiveModelStatus(source.status) || !timestamp(source.sessionStartedAt) || !timestamp(source.sampleAt) ||
            !Number.isSafeInteger(source.sampleCount) || source.sampleCount <= 0) continue;
        const room = source.room.toLowerCase(), previous = winners.get(room);
        if (!previous || source.sampleCount > previous.sampleCount || source.sampleCount === previous.sampleCount &&
            (source.sampleAt > previous.sampleAt || source.sampleAt === previous.sampleAt && source.id.localeCompare(previous.id) < 0)) winners.set(room, source);
    }
    return entries.map(entry => {
        const archive = entry?.archive, session = archive?.session;
        const room = typeof archive?.room === 'string' ? archive.room.toLowerCase() : '';
        const source = winners.get(room);
        const live = !!source && timestamp(session?.sessionStartedAt) && session.sessionStartedAt === source.sessionStartedAt &&
            (!Object.prototype.hasOwnProperty.call(session, 'roomEpoch') || session.roomEpoch === source.roomEpoch);
        return {live, primary: live && room === primaryRoom};
    });
}

// Eligibility depends on accepted samples, not the recording's start, export
// date, or an interval that merely crosses the window without a real sample.
// The caller supplies the complete validated Library, independent of filters.
export function selectRecentComparisonEntries(entries, now, windowMs = RECENT_COMPARISON_MS) {
    if (!Array.isArray(entries) || !timestamp(now)) throw new Error('Invalid recent comparison input.');
    const rangeMs = windowMs === Infinity || Number.isSafeInteger(windowMs) && windowMs > 0 && windowMs <= RECENT_COMPARISON_MS ? windowMs : RECENT_COMPARISON_MS;
    const cutoffAt = Math.max(0, now - rangeMs), selected = [];
    for (const [index, entry] of entries.entries()) {
        const archive = entry?.archive, session = archive?.session, times = session?.history?.timestamps;
        if (!Array.isArray(times) || typeof archive.room !== 'string') continue;
        const samples = sampleIndex(times), first = sampleBoundary(samples.times, cutoffAt, false), end = sampleBoundary(samples.times, now, true);
        const sampleCount = end - first;
        if (!sampleCount) continue;
        const latestAt = samples.times[end - 1], latestIndex = samples.indices?.[end - 1] ?? end - 1, firstAt = samples.firstAt;
        const startAt = timestamp(session.sessionStartedAt) ? session.sessionStartedAt : firstAt;
        selected.push({entry, sourceId: String(entry.id || entry.lineage || archive.room + ':' + firstAt + ':' + index),
            room: archive.room, startAt, latestAt, latestIndex, sampleCount});
    }
    selected.sort((a, b) => b.startAt - a.startAt || b.latestAt - a.latestAt || a.room.localeCompare(b.room) || a.sourceId.localeCompare(b.sourceId));
    return {entries: selected.map(item => item.entry), metadata: selected.map(({entry, ...item}) => item), cutoffAt, now,
        roomCount: new Set(selected.map(item => item.room.toLowerCase())).size,
        sampleCount: selected.reduce((total, item) => total + item.sampleCount, 0)};
}
