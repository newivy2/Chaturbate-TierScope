const test = require('node:test'), assert = require('node:assert/strict');
const line = (times, values = times.map(() => 1)) => ({times, values, timestamps: times.slice(), breaks: times.map(() => false)});

test('visible chart bounds expand and contract with enabled lines without changing their samples', async () => {
    const {visibleAnalysisWindow} = await import('../src/analysis-chart-data.js');
    const series = [line([0, 10000]), line([3000, 6000]), line([4000, 8000])], before = JSON.stringify(series);
    assert.deepEqual(visibleAnalysisWindow(series, new Set(), 12000), [0, 10000]);
    assert.deepEqual(visibleAnalysisWindow(series, new Set([0]), 12000), [3000, 8000]);
    assert.deepEqual(visibleAnalysisWindow(series, new Set([0, 2]), 12000), [3000, 6000]);
    assert.deepEqual(visibleAnalysisWindow(series, new Set([1, 2]), 12000), [0, 10000]);
    assert.equal(JSON.stringify(series), before);
});

test('visible chart bounds give a single point a minimum one-second window within the axis', async () => {
    const {visibleAnalysisWindow} = await import('../src/analysis-chart-data.js');
    assert.deepEqual(visibleAnalysisWindow([line([5000])], new Set(), 10000), [4500, 5500]);
    assert.deepEqual(visibleAnalysisWindow([line([0])], new Set(), 10000), [0, 1000]);
    assert.deepEqual(visibleAnalysisWindow([line([10000])], new Set(), 10000), [9000, 10000]);
    assert.deepEqual(visibleAnalysisWindow([line([100])], new Set(), 400), [0, 400]);
    assert.deepEqual(visibleAnalysisWindow([line([0])], new Set(), 0), [0, 0]);
});

test('visible chart bounds ignore samples outside the axis or with invalid counts and safely handle no visible data', async () => {
    const {visibleAnalysisWindow} = await import('../src/analysis-chart-data.js');
    const invalid = line([-100, NaN, 1000, 4000, 6000, 7000, 12000], [1, 2, 3, -1, Infinity, 4, 5]);
    assert.deepEqual(visibleAnalysisWindow([invalid], new Set(), 10000), [1000, 7000]);
    assert.deepEqual(visibleAnalysisWindow([line([])], new Set(), 10000), [0, 10000]);
    assert.deepEqual(visibleAnalysisWindow([line([1000])], new Set([0]), 10000), [0, 10000]);
    assert.deepEqual(visibleAnalysisWindow([], new Set(), 10000), [0, 10000]);
    for (const axis of [-1, NaN, Infinity]) assert.throws(() => visibleAnalysisWindow([], new Set(), axis), /Invalid chart range/);
});

test('one-column plots emit distinct tied extrema in sample order, splitting at subpixel gaps', async () => {
    const {buildAnalysisPlot} = await import('../src/analysis-chart-data.js');
    const source = line([0, 2, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 15], [4, 9, 0, 9, 0, 4, 2, 1, 8, 8, 1, 3, 99]);
    source.breaks[6] = true;
    for (const values of Object.values(source)) Object.freeze(values);
    const plot = buildAnalysisPlot(Object.freeze(source), 1, 12, 1);
    assert.equal(plot.maximum, 9);
    assert.deepEqual(plot.points.map(p => [p.index, p.time, p.value, p.move]), [
        [0, 1, 4, true], [1, 2, 9, false], [2, 2, 0, false], [5, 5, 4, false],
        [6, 6, 2, true], [7, 7, 1, false], [8, 8, 8, false], [11, 11, 3, false], [11, 12, 3, false]
    ]);
});

test('plot boundaries deduplicate endpoint extrema while keeping flat runs and isolated points', async () => {
    const {buildAnalysisPlot} = await import('../src/analysis-chart-data.js');
    const source = line([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 3, 2, 5, 5, 5, 0]);
    const {points} = buildAnalysisPlot(source, 0, 9, 3);
    assert.deepEqual(points.map(p => p.index), [0, 2, 3, 5, 6, 8, 9]);
    assert.deepEqual(buildAnalysisPlot(line([0, 0, 0], [3, 1, 3]), 0, 0, 3).points.map(p => p.index), [0, 1, 2]);
});
