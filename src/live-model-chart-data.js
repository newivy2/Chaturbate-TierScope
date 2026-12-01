import { analysisSampleIndex } from './analysis-chart-data.js';
import { analysisSeries } from './session-analysis.js';

/** @typedef {import('./session-analysis.js').AnalysisArchive} AnalysisArchive */
/** @typedef {import('./analysis-chart-data.js').InspectionSeries} InspectionSeries */
/** @typedef {{bucket:number, series:InspectionSeries, excludedSamples:number}} AcceptedRecording */
/** @typedef {{timestamps:number[], values:number[], breaks:boolean[], cutoffs:number[], latest:number,
 * cacheable:boolean, accepted?:AcceptedRecording,
 * projection?:{accepted:InspectionSeries,originAt:number,first:number,series:InspectionSeries}}} PreparedRecording */

/** @type {WeakMap<AnalysisArchive, {metric:string,recording:PreparedRecording}>} */
const preparedRecordings = new WeakMap();

/** @param {number} time */
function validTime(time) { return Number.isSafeInteger(time) && time >= 0 && time <= 8640000000000000; }

/** @param {InspectionSeries} series */
function freezeSeries(series) {
    for (const values of Object.values(series)) Object.freeze(values);
    return Object.freeze(series);
}

// Cache only immutable recordings. Mutable test/input archives must be read
// afresh so changing a value, gap or timestamp cannot leave a stale projection.
/** @param {AnalysisArchive} archive @param {string} metric @returns {PreparedRecording} */
function prepareRecording(archive, metric) {
    const history = archive.session.history;
    const cacheable = Object.isFrozen(archive) && Object.isFrozen(archive.session) && Object.isFrozen(history) &&
        Object.isFrozen(history.timestamps) && (!history.breaks || Object.isFrozen(history.breaks)) &&
        (metric === 'room' ? Object.isFrozen(history.total) && Object.isFrozen(history.anonymous) : Object.isFrozen(history[metric]));
    const cached = cacheable ? preparedRecordings.get(archive) : null;
    if (cached?.metric === metric) return cached.recording;
    const input = analysisSeries(archive, metric), validTimes = [];
    let ordered = true, previous = -1;
    for (const time of history.timestamps) {
        if (!validTime(time)) continue;
        if (time < previous) ordered = false;
        validTimes.push(time); previous = time;
    }
    if (!ordered) validTimes.sort((a, b) => a - b);
    const cutoffs = ordered && validTimes.length === history.timestamps.length ? history.timestamps : validTimes;
    const prepared = {timestamps: history.timestamps, values: input.values, breaks: input.breaks,
        cutoffs, latest: cutoffs.at(-1) || 0, cacheable};
    // Keep only the latest metric for each live archive. Visiting all metric
    // icons must not retain a full accepted history for every tier at once.
    if (cacheable) preparedRecordings.set(archive, {metric, recording: prepared});
    return prepared;
}

// A future sample can become eligible as the clock advances, or become future
// again after a clock correction. Reuse only within the same timestamp bucket;
// this also preserves filtering order for malformed/out-of-order recordings.
/** @param {PreparedRecording} prepared @param {number} now @returns {AcceptedRecording} */
function acceptedRecording(prepared, now) {
    const bucket = analysisSampleIndex(prepared.cutoffs, now);
    if (prepared.accepted?.bucket === bucket) return prepared.accepted;
    const times = [];
    /** @type {InspectionSeries} */
    const series = {times, values: [], breaks: [], timestamps: times};
    let previous = -1, interrupted = false, excludedSamples = 0;
    prepared.timestamps.forEach((time, index) => {
        const value = prepared.values[index];
        if (!validTime(time) || time > now || time < previous || !Number.isSafeInteger(value) || value < 0) {
            excludedSamples++; interrupted = true; return;
        }
        series.times.push(time); series.values.push(value);
        series.breaks.push(interrupted || !!prepared.breaks[index]);
        previous = time; interrupted = false;
    });
    const accepted = {bucket, series: prepared.cacheable ? freezeSeries(series) : series, excludedSamples};
    if (prepared.cacheable) prepared.accepted = accepted;
    return accepted;
}

/** @param {PreparedRecording} prepared @param {InspectionSeries} accepted @param {number} originAt */
function projectRecording(prepared, accepted, originAt) {
    const first = Math.max(0, analysisSampleIndex(accepted.timestamps, originAt)), cached = prepared.projection;
    if (cached?.accepted === accepted && cached.originAt === originAt && cached.first === first) return cached.series;
    const timestamps = first ? accepted.timestamps.slice(first) : accepted.timestamps;
    /** @type {InspectionSeries} */
    const series = {times: timestamps.map(time => time - originAt),
        values: first ? accepted.values.slice(first) : accepted.values,
        breaks: first ? accepted.breaks.slice(first) : accepted.breaks, timestamps};
    if (prepared.cacheable) {
        freezeSeries(series);
        // Keep only the most recent viewport per recording/metric, rather than
        // retaining every rolling origin or zoom range visited by the user.
        prepared.projection = {accepted, originAt, first, series};
    }
    return series;
}

// Reserve the slots of models that remain selected before assigning newcomers.
// Unselected models release their slots; selections have no fixed palette cap.
/** @param {string[]} rooms @param {Map<string,number>} previous @param {string} primaryRoom */
export function allocateLiveModelColors(rooms, previous = new Map(), primaryRoom = '') {
    const selected = [...new Set(rooms)];
    if (selected.some(room => typeof room !== 'string' || !room.length)) {
        throw new Error('Choose named models for live comparison colors.');
    }
    const colors = new Map(), used = new Set(), primaryName = typeof primaryRoom === 'string' ? primaryRoom.toLowerCase() : '';
    const primary = primaryName ? selected.find(room => room.toLowerCase() === primaryName) : undefined;
    // An explicitly selected current room owns pink; only its former occupant
    // needs a new slot. No reservation is made when that room is not selected.
    if (primary !== undefined) {colors.set(primary, 0); used.add(0);}
    for (const room of selected) {
        if (colors.has(room)) continue;
        const index = previous.get(room);
        if (Number.isSafeInteger(index) && index >= 0 && !used.has(index)) {
            colors.set(room, index); used.add(index);
        }
    }
    let index = 0;
    for (const room of selected) {
        if (colors.has(room)) continue;
        while (used.has(index)) index++;
        colors.set(room, index); used.add(index);
    }
    return colors;
}

// Live comparisons share actual timestamps. Local midnight and timezone changes
// affect labels only; they never fold different dates onto the same x position.
/** @param {AnalysisArchive[]} archives @param {string} metric
 * @param {{now?:number,windowMs?:number,originAt?:number}} options */
export function buildLiveModelSeries(archives, metric = 'room', options = {}) {
    const prepared = archives.map(archive => prepareRecording(archive, metric));
    let latest = 0;
    for (const recording of prepared) latest = Math.max(latest, recording.latest);
    const now = options.now === undefined ? latest : options.now;
    const windowMs = options.windowMs === undefined ? 3600000 : options.windowMs;
    if (!Number.isSafeInteger(now) || now < 0 || now > 8640000000000000 ||
        !(windowMs === Infinity || Number.isSafeInteger(windowMs) && windowMs > 0)) throw new Error('Invalid live comparison window.');
    let excludedSamples = 0, earliest = Infinity, acceptedLatest = 0;
    const accepted = prepared.map(recording => {
        const result = acceptedRecording(recording, now), times = result.series.timestamps;
        excludedSamples += result.excludedSamples;
        if (times.length) {earliest = Math.min(earliest, times[0]); acceptedLatest = Math.max(acceptedLatest, times.at(-1));}
        return result.series;
    });
    // Full sessions use accepted sample endpoints, rather than an idle tail to
    // the current clock. Finite presets retain their explicit now-based window.
    const originAt = options.originAt === undefined ? Math.max(0, windowMs === Infinity ?
        (earliest === Infinity ? now : earliest) : now - windowMs) : options.originAt;
    if (!Number.isSafeInteger(originAt) || originAt < 0 || originAt > now) throw new Error('Invalid live comparison origin.');
    const axisEnd = windowMs === Infinity && earliest !== Infinity ? acceptedLatest : now;
    // Retain one predecessor at the left edge for exact held/gap inspection.
    const series = accepted.map((output, index) => projectRecording(prepared[index], output, originAt));
    return {series, labels: archives.map(archive => archive.room), originAt, axisMs: Math.max(1000, axisEnd - originAt), excludedSamples};
}
