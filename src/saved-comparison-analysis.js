import { comparisonLabel } from './analysis-chart-data.js';
import { CLOCK_DAY_MS, clockSessionDuration, projectClockSeries } from './analysis-clock-data.js';
import { freezeRecordingData } from './immutable-data.js';
import { compareRecordingAnalyses, createRecordingAnalysis } from './session-analysis.js';

/** @typedef {import('./session-analysis.js').AnalysisArchive} AnalysisArchive */
/** @typedef {import('./analysis-chart-data.js').InspectionSeries} InspectionSeries */
/** @typedef {InspectionSeries & {clock: import('./analysis-clock-data.js').ClockProjection}} ClockChart */
/** @typedef {{metric:string, analysis:ReturnType<typeof createRecordingAnalysis>, clockDuration?:number, elapsed:InspectionSeries|null, clock:ClockChart|null}} Recording */

/** @template T @param {T[]} values */
function immutableSamples(values) {
    if (Object.isFrozen(values)) return values;
    const copy = values.slice(); Object.freeze(copy);
    return copy;
}

/** @param {Recording} record @returns {InspectionSeries} */
function elapsedChart(record) {
    const {times, values, breaks, timestamps} = record.analysis.series;
    Object.freeze(times);
    if (record.metric === 'room') Object.freeze(values);
    return Object.freeze({times, values: immutableSamples(values), breaks: immutableSamples(breaks), timestamps: immutableSamples(timestamps)});
}

/** @param {InspectionSeries} elapsed @returns {ClockChart} */
function clockChart(elapsed) {
    const clock = projectClockSeries(elapsed);
    // Each of these newly allocated arrays contains only primitives.
    Object.freeze(clock.navigation);
    for (const segment of clock.segments) for (const values of Object.values(segment)) Object.freeze(values);
    return freezeRecordingData({...elapsed, clock});
}

// A Library retains one metric and the last statistics range per selected
// recording. A new live snapshot replaces only its own analysis.
export function createSavedComparisonAnalysis() {
    /** @type {Map<AnalysisArchive, Recording>} */
    let recordings = new Map();
    return {
        /** @param {AnalysisArchive[]} archives @param {{metric:string, threshold:number, sharedLength:boolean, axisMode:'elapsed'|'clock', includeChart:boolean}} options */
        prepare(archives, {metric, threshold, sharedLength, axisMode, includeChart}) {
            const next = new Map();
            const selected = archives.map(archive => {
                let record = next.get(archive) || recordings.get(archive);
                if (record?.metric !== metric) record = {metric, analysis: createRecordingAnalysis(archive, metric),
                    clockDuration: record?.clockDuration, elapsed: null, clock: null};
                next.set(archive, record);
                return record;
            });
            const clock = axisMode === 'clock';
            const statisticsLabels = archives.map((_, index) => comparisonLabel(index));
            const unavailable = [];
            if (clock) selected.forEach((record, index) => {
                record.clockDuration ??= clockSessionDuration(archives[index]);
                if (record.clockDuration > CLOCK_DAY_MS) unavailable.push(statisticsLabels[index]);
            });
            const {summaries, axisMs} = compareRecordingAnalyses(selected.map(record => record.analysis), threshold, !clock && sharedLength);
            const series = includeChart && !unavailable.length ? selected.map(record => {
                record.elapsed ??= elapsedChart(record);
                if (!clock) return record.elapsed;
                record.clock ??= clockChart(record.elapsed);
                return record.clock;
            }) : null;
            recordings = next;
            return {summaries, statisticsLabels, unavailable, series, axisMs: clock ? CLOCK_DAY_MS : axisMs};
        },
        clear() { recordings.clear(); }
    };
}
