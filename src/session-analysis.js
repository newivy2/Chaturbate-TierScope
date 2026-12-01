
/** @typedef {{timestamps:number[], breaks?:boolean[], [key:string]:number[]|boolean[]|undefined}} AnalysisHistory */
/** @typedef {{room:string, session:{history:AnalysisHistory, roomTotalHigh:number, sessionHighs:Record<string,{value:number}>}}} AnalysisArchive */
export const ANALYSIS_METRICS = Object.freeze({ room: 'Room audience', total: 'Registered viewers', withTokens: 'Viewers with tokens',
    red: 'Moderators', green: 'Fan club', purple: 'Dark purple', pink: 'Light purple', 'dark-blue': 'Dark blue',
    'light-blue': 'Light blue', gray: 'Grey', 'female-trans': 'Female / trans', anonymous: 'Anonymous viewers' });

/** @param {AnalysisArchive} archive @param {string} metric */
export function analysisSeries(archive, metric) {
    if (!Object.prototype.hasOwnProperty.call(ANALYSIS_METRICS, metric)) throw new Error('Unknown analysis metric.');
    const history = archive.session.history;
    const values = metric === 'room' ? /** @type {number[]} */ (history.total).map((v, i) => v + /** @type {number[]} */ (history.anonymous)[i]) : /** @type {number[]} */ (history[metric]);
    const origin = history.timestamps[0];
    const times = history.timestamps.map(time => time - origin);
    for (let i = 0; i < times.length; i++) times[i] = Math.max(0, times[i], i ? times[i - 1] : 0);
    return { times, values, breaks: history.breaks || times.map(() => false) };
}

// Estimates hold each sample until the next accepted sample. Marked gaps,
// duplicate/backward timestamps, and time after the last sample carry no weight.
/** @param {AnalysisArchive} archive @param {string} metric @param {number} threshold @param {number} limitMs */
export function summarizeSession(archive, metric = 'room', threshold = 100, limitMs = Infinity) {
    validateSummaryRange(threshold, limitMs);
    const series = analysisSeries(archive, metric);
    return summarizeAnalysisSeries(archive, metric, series, threshold, Math.min(series.times.at(-1) || 0, limitMs));
}

/** @param {number} threshold @param {number} limitMs */
function validateSummaryRange(threshold, limitMs) {
    if (!Number.isFinite(threshold) || threshold < 0 || !(limitMs >= 0)) throw new Error('Invalid summary range or threshold.');
}

/** @param {AnalysisArchive} archive @param {string} metric @param {ReturnType<typeof analysisSeries>} series @param {number} threshold @param {number} end */
function summarizeAnalysisSeries(archive, metric, {times, values, breaks}, threshold, end) {
    let coveredMs = 0, weighted = 0, registeredWeight = 0, tokenWeight = 0, atOrAboveMs = 0, peak = 0, samples = 0;
    /** @type {number|null} */
    let peakTime = null;
    for (let i = 0; i < times.length && times[i] <= end; i++) {
        samples++;
        if (peakTime === null || values[i] > peak) { peak = values[i]; peakTime = archive.session.history.timestamps[i]; }
        if (i + 1 >= times.length || breaks[i + 1]) continue;
        const duration = Math.max(0, Math.min(end, times[i + 1]) - times[i]);
        coveredMs += duration; weighted += duration * values[i];
        registeredWeight += duration * /** @type {number[]} */ (archive.session.history.total)[i];
        tokenWeight += duration * /** @type {number[]} */ (archive.session.history.withTokens)[i];
        if (values[i] >= threshold) atOrAboveMs += duration;
    }
    return { samples, spanMs: end, coveredMs, gapMs: end - coveredMs, peak, peakTime,
        sessionPeak: metric === 'room' ? archive.session.roomTotalHigh : archive.session.sessionHighs[metric].value,
        mean: coveredMs ? weighted / coveredMs : null,
        tokenShare: registeredWeight ? tokenWeight / registeredWeight * 100 : null,
        atOrAboveMs, coverage: end ? coveredMs / end * 100 : null };
}

/** @param {AnalysisArchive} archive */
export function summarizeAudience(archive) {
    const audience = ['room', 'total', 'withTokens', 'anonymous'].map(metric => ({ metric, ...summarizeSession(archive, metric) }));
    const [room, registered, tokens, anonymous] = audience;
    // All four means cover exactly the same intervals. Ratios therefore use
    // viewer-time, not an unweighted average of individual sample percentages.
    return { audience, tokenShareRegistered: registered.tokenShare,
        tokenShareRoom: room.mean && tokens.mean !== null ? tokens.mean / room.mean * 100 : null,
        anonymousShareRoom: room.mean && anonymous.mean !== null ? anonymous.mean / room.mean * 100 : null };
}

export const ANALYSIS_MAX_THRESHOLDS = 8;

// Counts use whole viewers. Merge rounded duplicates for zero/small audiences.
/** @param {number|null} mean */
export function averageAnalysisThresholds(mean) {
    if (mean === null) return [];
    if (!Number.isFinite(mean) || mean < 0) throw new Error('Invalid session average.');
    return [...new Set([0.75, 1, 1.25].map(factor => Math.min(Number.MAX_SAFE_INTEGER, Math.round(mean * factor))))];
}

/** @param {string} text */
export function parseAnalysisThresholds(text) {
    const parts = text.split(',').map(part => part.trim());
    if (!parts.length || parts.length > ANALYSIS_MAX_THRESHOLDS || parts.some(part => !/^\d+$/.test(part) || !Number.isSafeInteger(Number(part)))) {
        throw new Error('Enter 1–' + ANALYSIS_MAX_THRESHOLDS + ' non-negative whole numbers separated by commas, without thousands separators.');
    }
    return [...new Set(parts.map(Number))].sort((a, b) => a - b);
}

/** @param {AnalysisArchive} archive @param {string} metric @param {number[]} thresholds */
export function summarizeThresholds(archive, metric, thresholds) {
    if (!thresholds.length || thresholds.length > ANALYSIS_MAX_THRESHOLDS || thresholds.some(value => !Number.isSafeInteger(value) || value < 0)) {
        throw new Error('Invalid analysis thresholds.');
    }
    return thresholds.map(threshold => {
        const summary = summarizeSession(archive, metric, threshold);
        return { threshold, durationMs: summary.coveredMs ? summary.atOrAboveMs : null,
            percent: summary.coveredMs ? summary.atOrAboveMs / summary.coveredMs * 100 : null };
    });
}

/** @param {AnalysisArchive} a @param {AnalysisArchive} b @param {string} metric @param {number} threshold @param {boolean} sharedLength */
export function compareSessions(a, b, metric = 'room', threshold = 100, sharedLength = true) {
    const {summaries, limitMs, axisMs} = compareRecordingSet([a, b], metric, threshold, sharedLength);
    return {a: summaries[0], b: summaries[1], limitMs, axisMs};
}

// Storage capacity bounds available recordings; comparison adds no separate cap.
export const MAX_COMPARE_RECORDINGS = Infinity;
export const MIXED_MODEL_COMPARE_RECORDINGS = Infinity;
/** @param {{room:string}[]} archives */
export function comparisonRecordingLimit(archives) {
    return Infinity;
}
/** @param {AnalysisArchive[]} archives @param {string} metric @param {number} threshold @param {boolean} sharedLength */
export function compareRecordingSet(archives, metric = 'room', threshold = 100, sharedLength = true) {
    return compareRecordingAnalyses(archives.map(archive => createRecordingAnalysis(archive, metric)), threshold, sharedLength);
}

/** @param {AnalysisArchive} archive @param {string} metric */
export function createRecordingAnalysis(archive, metric) {
    const series = {...analysisSeries(archive, metric), timestamps: archive.session.history.timestamps};
    const spanMs = series.times.at(-1) || 0;
    /** @type {{end:number, threshold:number, value:ReturnType<typeof summarizeAnalysisSeries>} | null} */
    let summary = null;
    return {series, spanMs, summarize(/** @type {number} */ threshold, /** @type {number} */ limitMs) {
        validateSummaryRange(threshold, limitMs);
        const end = Math.min(spanMs, limitMs);
        if (!summary || summary.end !== end || summary.threshold !== threshold) {
            summary = {end, threshold, value: summarizeAnalysisSeries(archive, metric, series, threshold, end)};
        }
        return summary.value;
    }};
}

/** @param {ReturnType<typeof createRecordingAnalysis>[]} analyses @param {number} threshold @param {boolean} sharedLength */
export function compareRecordingAnalyses(analyses, threshold, sharedLength) {
    if (!analyses.length) throw new Error('Choose at least one session to compare.');
    let minimum = Infinity, maximum = 0;
    for (const {spanMs} of analyses) { minimum = Math.min(minimum, spanMs); maximum = Math.max(maximum, spanMs); }
    const limitMs = sharedLength ? minimum : Infinity;
    return {summaries: analyses.map(analysis => analysis.summarize(threshold, limitMs)),
        axisMs: sharedLength ? limitMs : maximum, limitMs};
}
