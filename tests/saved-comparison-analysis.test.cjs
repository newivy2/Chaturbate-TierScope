const test = require('node:test');
const assert = require('node:assert/strict');
const analysis = import('../src/saved-comparison-analysis.js');
const statistics = import('../src/session-analysis.js');

const hour = 3600000, start = new Date(2026, 9, 4, 23).getTime();
function archive(hours, values, gaps = hours.map(() => false)) {
  const peak = Math.max(...values);
  return {room: 'fixture', session: {history: {timestamps: hours.map(h => start + h * hour), breaks: gaps,
    total: values, anonymous: values.map(() => 0), withTokens: values.map(value => value / 2)},
  roomTotalHigh: peak, sessionHighs: {total: {value: peak}}}};
}
const options = {metric: 'room', threshold: 20, sharedLength: false, axisMode: 'elapsed', includeChart: true};

test('a new live snapshot reuses saved curves and statistics in both axes', async () => {
  const {createSavedComparisonAnalysis} = await analysis;
  const {compareRecordingSet} = await statistics;
  const a = archive([0, 1, 3], [10, 30, 70], [false, true, false]);
  const b = archive([1, 2], [20, 50]);
  const live = archive([0, 1], [40, 50]);
  const updated = archive([0, 1, 4], [40, 50, 80]);
  for (const axisMode of ['elapsed', 'clock']) {
    const view = createSavedComparisonAnalysis(), settings = {...options, axisMode};
    const initial = view.prepare([a, live, b], settings);
    const next = view.prepare([a, updated, b], settings);
    assert.deepEqual(next.summaries, compareRecordingSet([a, updated, b], 'room', 20, false).summaries);
    assert.deepEqual(next.statisticsLabels, ['A', 'B', 'C']);
    for (const index of [0, 2]) {
      assert.equal(next.series[index], initial.series[index]);
      assert.equal(next.summaries[index], initial.summaries[index]);
    }
    assert.notEqual(next.series[1], initial.series[1]);
    assert.notEqual(next.summaries[1], initial.summaries[1]);
    assert.deepEqual(next.series[1].values, [40, 50, 80]);
    const source = next.series[0];
    assert([source, source.times, source.values, source.breaks, source.timestamps].every(Object.isFrozen));
    assert.equal(Object.isFrozen(a.session.history.timestamps), false, 'chart preparation does not freeze the archive');
    if (axisMode === 'clock') {
      assert.equal(next.axisMs, 24 * hour);
      assert([source.clock, source.clock.navigation, ...source.clock.segments.flatMap(Object.values)].every(Object.isFrozen));
      assert.equal(source.clock.gaps.length, 1);
    } else assert.equal(next.axisMs, 4 * hour);
  }
});

test('threshold, shared length, metric and omitted clock charts invalidate only affected results', async () => {
  const {createSavedComparisonAnalysis} = await analysis;
  const view = createSavedComparisonAnalysis();
  const long = archive([0, 1, 25], [10, 30, 70]), short = archive([0, 2], [40, 50]);
  const initial = view.prepare([long, short], options);
  const threshold = view.prepare([long, short], {...options, threshold: 30, includeChart: false});
  const changed = view.prepare([long, short], {...options, threshold: 30});
  assert.equal(threshold.series, null);
  assert.equal(changed.series[0], initial.series[0]);
  assert.notEqual(changed.summaries[0], initial.summaries[0]);
  assert.equal(changed.summaries[0], threshold.summaries[0]);
  const shared = view.prepare([long, short], {...options, threshold: 30, sharedLength: true});
  assert.equal(shared.axisMs, 2 * hour);
  assert.equal(shared.series[0], initial.series[0]);
  assert.equal(shared.summaries[0].peak, 30);
  assert.equal(shared.summaries[1], changed.summaries[1], 'a clip to the same endpoint keeps the summary');
  const clock = view.prepare([long, short], {...options, axisMode: 'clock', sharedLength: true});
  assert.deepEqual(clock.unavailable, ['A']);
  assert.equal(clock.series, null);
  assert.equal(clock.summaries[0].peak, 70, 'clock reports still cover the full recording');
  const metric = view.prepare([long, short], {...options, metric: 'total'});
  assert.notEqual(metric.series[0], initial.series[0]);
  assert.equal(Object.isFrozen(long.session.history.total), false);
  view.prepare([short], {...options, metric: 'total'});
  const returned = view.prepare([long, short], {...options, metric: 'total'});
  assert.notEqual(returned.series[0], metric.series[0]);
  assert.equal(returned.series[1], metric.series[1]);
});
