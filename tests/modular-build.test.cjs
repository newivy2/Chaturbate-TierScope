const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');
const eslintScope = require('eslint-scope');
const {hash} = require('./helpers/structure.cjs');
const root = path.join(__dirname, '..');
const baseline = require('./fixtures/3.4.0-structure.json');
const modules = fs.readdirSync(path.join(root, 'src')).filter(file => file.endsWith('.js')).map(file => {
  const source = fs.readFileSync(path.join(root, 'src', file), 'utf8');
  return {file, ast: acorn.parse(source, {ecmaVersion: 2022, sourceType: 'module', ranges: true})};
});

// Deliberate fixes and features have behavioral coverage; keep the original baseline
// untouched so every other function still proves the extraction preserved it.
const reviewedChanges = new Set([
  'scheduleInit', // Scheduled initialization waits for a stable room. See room-ownership.test.cjs.
  'createGifSurface', 'drawGifSparkline', 'drawGifSummary', // Indexed pixels only. See gif.test.cjs.
  'normalizeStoredSession', // Restrict imported highs to aggregate fields. See recovery-integrity.test.cjs.
  'validateStoredSession', 'validateSessionFile', // Single-pass series checks. See session-files-windows.test.cjs.
  // Offline/transport classification: connection-recovery unit and native browser fixtures.
  'acquireAPISnapshot', 'recordRequestFailure', 'requestPolicyMessage',
  'parseGetChatUserListResponse', // optional numeric header: acquisition-csv and paired browser fixtures
  'validateRoomSnapshot', // shared structural validation plus unchanged foreground validity gate
  // Model-first Library + automatic favorite checkpoints: favorite-sessions and model-library browser tests.
  'loadCollapsedRows', 'drawHistorySparklines', 'pulseAcceptedHighs', 'captureSessionFile',
  // Acquisition/preference ownership and controller wiring: control-ownership.test.cjs,
  // request-policy, startup, absence, session, and both browser suites.
  'buildChartPlot', // cached immutable samples: chart-cache.test.cjs and charts/replay browser fixtures
  'isAcquisitionCurrent', 'setChartWindow', 'setRowCollapsed', 'savePanelGeometry', 'applyScale', 'toggleView',
  'resetCountdown', 'updateCountdownDisplay', 'adjustTimer', 'startCountdown', 'stopCountdown',
  'updatePlaybackControls', 'repaintLivePresentation', 'readRequestPolicy', 'writeRequestPolicy', 'clearRequestFailures',
  'updateContainerOpacity', 'checkTrendAutoEscalation', 'toggleAutoTrendEscalation', 'setTrendComparisonMode',

  // Data-only presentation models and views: presentation-boundaries.test.cjs + browser suites.
  'createPlaybackSnapshot', 'renderDisplayFrame', 'updateCompactDashboard',
  'updateCollapsedRowStatus', 'updateTrendDisplay',
  // Playback owner operations: playback-ownership.test.cjs and existing replay/files/ATH browser suites.
  'openSessionReplay',
  'readSessionFile',
  'toggleHighMode',
  'addFileToAllTimeHighs',
  'clearAllTimeHighs',
  'getPlaybackFrame',
  'setPlaybackSamplePosition',
  'stopPlaybackClock',
  'startPlaybackClock',
  'paintPlayback',
  'enterPlayback',
  'leavePlayback',
  'tickPlayback',
  'togglePlayback',
  'scrubPlayback',
  'stepPlayback',
  'setPlaybackSpeed',
  'performScanThenReturn', // durable commit boundary: review-regressions.test.cjs
  'log', // throwing console: review-regressions.test.cjs
  'acquireDOMSnapshot', // tab restoration: browser.cjs
  'generateGifFromHistory', // bundled encoder: gif.test.cjs
  'updateHighControls', // SH/ATH retention explanation: review-regressions.test.cjs
  'saveSession', // save failure feedback: session-tools.test.cjs
  'readSavedSession', 'inspectStoredSession', // reuse unchanged record validation: storage-isolation.test.cjs
  'updateAcquisitionStatus', // save failure feedback: session-tools.test.cjs
  'updateMiniFreshness', // save failure feedback: session-tools-browser.cjs
  'bindPanelOptions', // session tools entry and cleanup: session-tools-browser.cjs
  'updatePanelOptions', // save status in options: session-tools-browser.cjs
  'createPanel', // direct replay Keep in library control: session-files-browser.cjs
  'acquireRoomSnapshot', // non-throwing warnings: maintenance-regressions.test.cjs
  'validateDOMHealth', // non-throwing diagnostics: maintenance-regressions.test.cjs
  'getModelNameFromUrl', // complete room routes: maintenance-regressions.test.cjs
  'isBroadcastRoom', // shared room parser: maintenance-regressions.test.cjs
  'resetAllTracking', // valid room required before confirmation: maintenance-regressions.test.cjs
  'storeAllTimeHighs', // verified immutable writes and ATH grace: ath-retention.test.cjs
  'resetTrackingData', // valid room required before mutation: maintenance-regressions.test.cjs
  'updateStopControls', // disabled directory tracking controls: non-room-scanning.test.cjs
  'startCountdown', 'updateCountdownDisplay', // non-room acquisition and retry isolation: non-room-scanning.test.cjs
  // Live-session ownership: state-ownership.test.cjs, session.test.cjs,
  // stop-absence.test.cjs, startup.test.cjs and review-regressions.test.cjs.
  'getAnonymousCount', 'getSessionHigh', 'syncHighTimes', 'saveToHistory',
  'nextBroadcasterAbsence', 'checkAbsenceStop', 'stopTracking', 'startNewSession',
  'startTrackingTimer', 'pauseTrackingTimer', 'stopTrackingTimer',
  'pauseAutoRefresh', 'toggleAutoRefresh', 'updateDisplay', 'checkBroadcasterReturn',
  'acceptRoomSnapshot', 'init', 'checkUrlChange', 'restoreSessionState', 'loadSession',
]);
// Configurable capacity is covered by library-capacity unit/browser fixtures.
// Follow-live snapshot ownership: analysis-follow.test.cjs and follow-live-browser.cjs.
const featureModules = new Set(['ath-retention.js', 'ath-activity.js', 'ath-maintenance.js', 'analysis-clock-data.js', 'analysis-metric-view.js', 'analysis-follow.js', 'library-capacity-data.js', 'library-capacity.js', 'library-capacity-view.js', 'automatic-library.js', 'favorite-controls.js', 'favorite-view.js', 'room-total-series.js', 'library-drafts.js', 'library-models.js', 'library-query.js', 'library-transfer.js', 'library-browser-view.js', 'tools-view-helpers.js', 'analysis-chart-data.js', 'analysis-chart-view.js', 'model-history.js', 'model-history-view.js', 'presentation-health.js', 'sample-presentation.js', 'analysis-preference-data.js', 'analysis-preferences.js', 'acquisition-state.js', 'panel-preferences.js', 'library-dock.js', 'library-shell.js', 'recording-export-data.js', 'recording-exports.js', 'display-model.js', 'display-values.js', 'immutable-data.js', 'presentation-data.js', 'status-model.js', 'status-view.js', 'trend-view.js', 'playback-state.js', 'live-session.js', 'diagnostics.js', 'room-context.js', 'backup.js', 'data-io.js', 'session-analysis.js', 'session-health.js', 'session-library.js', 'session-tools.js']);
const addedFunctions = new Set(['clearInactiveAllTimeHighs', 'retireInactiveAllTimeRecord', 'captureLiveSessionFile', 'initializeLifecycle', 'refreshPanelOptions', 'refreshScanCountdown', 'getSessionSamplePolicy', 'initializePresentation', 'paintPanelFrame', 'getSessionWriteStatus', 'writeSessionRecord']); // shared history-gap policy; session/ownership tests
for (const file of ['user-list-data.js', 'background-comparison.js', 'background-tracking-preferences.js', 'background-tracking-lifecycle.js', 'background-recording-storage.js', 'comparison-dismissals.js']) featureModules.add(file);
featureModules.add('library-chart-only-view.js'); featureModules.add('library-appearance.js'); featureModules.add('connection-status.js'); featureModules.add('request-policy-data.js'); featureModules.add('request-coordination.js');
for (const file of ['live-model-data.js', 'live-model-sources.js', 'live-model-chart-data.js', 'live-model-comparison.js', 'recent-comparison-data.js', 'recent-comparison.js']) featureModules.add(file);
featureModules.add('chart-ranges.js');
featureModules.add('analysis-selection.js');
addedFunctions.add('isRoomSessionCurrent');
addedFunctions.add('readRequestStatus');
featureModules.add('saved-comparison-analysis.js');
addedFunctions.add('effectiveRequestDeadline'); addedFunctions.add('initializeConnectionRecovery'); addedFunctions.add('shareResponseWait'); addedFunctions.add('requestFailureExplanation');

test('unchanged extracted functions preserve 3.4.0; reviewed changes have behavior coverage', () => {
  const actual = {};
  // The existing parser moved intact to the shared data module. Keep checking
  // its fingerprint even though other new functions in that module are exempt.
  const parser = modules.find(module => module.file === 'user-list-data.js').ast.body
    .find(node => node.declaration?.id?.name === 'parseGetChatUserListResponse').declaration;
  actual.parseGetChatUserListResponse = hash(parser);
  for (const {file, ast} of modules) {
    if (featureModules.has(file)) continue;
    for (const node of ast.body) {
      const fn = node.type === 'ExportNamedDeclaration' && node.declaration;
      if (!fn || fn.type !== 'FunctionDeclaration' || fn.id.name === 'initializeRuntime' || addedFunctions.has(fn.id.name)) continue;
      assert(!(fn.id.name in actual), 'duplicate function: ' + fn.id.name);
      actual[fn.id.name] = hash(fn);
    }
  }
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(baseline.functions).sort());
  for (const [name, fingerprint] of Object.entries(actual)) {
    if (reviewedChanges.has(name)) assert.notEqual(fingerprint, baseline.functions[name], name + ' no longer needs an exception');
    else assert.equal(fingerprint, baseline.functions[name], name);
  }
});

test('runtime initialization preserves preference loading and startup order', () => {
  const runtime = modules.find(m => m.file === 'bootstrap.js');
  const fn = runtime.ast.body.find(n => n.declaration?.id?.name === 'initializeRuntime').declaration;
  const body = fn.body.body;
  const bindings = body.filter(n => n.expression?.callee?.name === 'initializeLiveSession');
  assert.equal(bindings.length, 1, 'bind the owner once after its defaults');
  assert.deepEqual(bindings[0].expression.arguments.map(n => n.name), ['runtime']);
  const index = body.indexOf(bindings[0]);
  assert.equal(body[index - 1].expression.left.property.name, 'lastUrl');
  const playbackBinding = body[index + 1];
  assert.equal(playbackBinding.expression.callee.name, 'initializePlaybackState');
  assert.equal(playbackBinding.expression.arguments[0].name, 'runtime');
  const acquisitionBinding = body[index + 2];
  assert.equal(acquisitionBinding.expression.callee.name, 'initializeAcquisitionState');
  assert.equal(acquisitionBinding.expression.arguments[0].name, 'runtime');
  const preferenceBinding = body[index + 3];
  assert.equal(preferenceBinding.expression.callee.name, 'initializePanelPreferences');
  assert.equal(preferenceBinding.expression.arguments[0].name, 'runtime');
  const lifecycleBinding = body[index + 4];
  assert.equal(lifecycleBinding.expression.callee.name, 'initializeLifecycle');
  assert.deepEqual(lifecycleBinding.expression.arguments[0].properties.map(p => [p.key.name, p.value.name]), [['scan', 'performScanThenReturn']]);
  const presentationBinding = body[index + 5];
  assert.equal(presentationBinding.expression.callee.name, 'initializePresentation');
  assert.deepEqual(presentationBinding.expression.arguments[0].properties.map(p => [p.key.name, p.value.name]),
    [['refreshOptions', 'updatePanelOptions'], ['refreshReplayAvailability', 'updateReplayAvailability'], ['refreshCountdown', 'updateCountdownDisplay']]);
  assert.equal(body[index + 6].expression.left.property.name, 'urlCheckInterval');
  const connectionBinding = body[index + 7];
  assert.equal(connectionBinding.expression.callee.name, 'initializeConnectionRecovery');
  const liveBinding = body[index + 8], hideBinding = body[index + 9], showBinding = body[index + 10];
  assert.equal(liveBinding.expression.callee.name, 'initializeLiveModelSources');
  assert.equal(hideBinding.expression.arguments[0].value, 'pagehide');
  assert.equal(hideBinding.expression.arguments[1].name, 'stopLiveModelSources');
  assert.equal(showBinding.expression.arguments[0].value, 'pageshow');
  const resume = showBinding.expression.arguments[1].body.body[0];
  assert.equal(resume.test.property.name, 'persisted');
  assert.equal(resume.consequent.body[0].expression.callee.name, 'initializeLiveModelSources');
  assert.equal(resume.consequent.body[1].block.body[0].expression.callee.name, 'initializeBackgroundTracking');
  const offlineDefault = body.find(n => n.expression?.left?.property?.name === 'connectionOffline');
  const recoveryDefault = body.find(n => n.expression?.left?.property?.name === 'connectionRecoveryAt');
  const storedPolicyDefault = body.find(n => n.expression?.left?.property?.name === 'requestPolicyStorageRevision');
  assert.equal(offlineDefault.expression.right.callee.name, 'isBrowserOffline');
  assert.equal(recoveryDefault.expression.right.value, 0);
  assert.equal(storedPolicyDefault.expression.right.value, null);
  // Preserve every original default, preference read and effect in order.
  const ownerBindings = new Set([bindings[0], playbackBinding, acquisitionBinding, preferenceBinding, lifecycleBinding, presentationBinding, connectionBinding, liveBinding, hideBinding, showBinding, offlineDefault, recoveryDefault, storedPolicyDefault]);
  const unchanged = structuredClone(body.filter(n => !ownerBindings.has(n)));
  // Standard chart presets and legacy preference migration: session-files and
  // backup regressions cover the new choices; preserve all other defaults.
  const chartWindows = unchanged.find(n => n.expression?.left?.property?.name === 'CHART_WINDOWS');
  assert.equal(chartWindows.expression.right.arguments[0].callee.object.name, 'CHART_RANGES');
  chartWindows.expression.right = acorn.parse('({ full: 0, fourHours: 240 * 60000, twoHours: 120 * 60000, hour: 60 * 60000, halfHour: 30 * 60000, quarter: 15 * 60000 })', {ecmaVersion:2022}).body[0].expression;
  const windowPreference = unchanged.find(n => n.type === 'TryStatement' && n.block.body[0]?.expression?.left?.property?.name === 'savedWindow').block.body[0].expression;
  assert.equal(windowPreference.right.callee.name, 'normalizeChartRangeKey');
  windowPreference.right = windowPreference.right.arguments[0];
  const rows = unchanged.find(n => n.expression?.left?.property?.name === 'PANEL_ROWS').expression.right.arguments[0].elements;
  const roomRow = rows.pop();
  assert.deepEqual(roomRow.properties.map(p => [p.key.name, p.value.value]),
    [['key','roomTotal'],['label','Room Total'],['icon','👥'],['color','var(--panel-accent)'],['height',28],['display','flex']]);
  // 3.16.1 makes With Tokens yellow; preserve the rest of its original row metadata.
  const tokenColor = rows[0].properties.find(p => p.key.name === 'color').value;
  assert.equal(tokenColor.value, 'var(--panel-warning)');
  tokenColor.value = '#ff69b4';
  tokenColor.raw = "'#ff69b4'";
  const unload = unchanged.find(n => n.expression?.arguments?.[0]?.value === 'beforeunload');
  assert.equal(unload.expression.arguments[1].body.body.shift().expression.callee.name, 'stopAthActivity', 'release this tab’s ATH lease on departure');
  const flush = unload.expression.arguments[1].body.body.at(-1).consequent.body[0].expression;
  assert.equal(flush.callee.name, 'saveSession'); assert.equal(flush.arguments.length, 2);
  assert.equal(flush.arguments.pop().value, true, 'flush favorite Library checkpoint when leaving');
  assert.equal(hash(unchanged, baseline.stateNames), baseline.initialization);
});

test('module dependencies are explicit and the built script preserves userscript permissions', () => {
  const allowed = new Set([...baseline.browserGlobals, '__TIERSCOPE_VERSION__', 'Symbol', 'TextEncoder', 'Intl', 'GM_addValueChangeListener', 'GM_removeValueChangeListener']);
  for (const {file,ast} of modules) {
    const scope = eslintScope.analyze(ast, {ecmaVersion: 2022, sourceType: 'module'});
    const unresolved = [...new Set(scope.globalScope.through.map(ref => ref.identifier.name))].filter(name => !allowed.has(name));
    assert.deepEqual(unresolved, [], 'missing imports in ' + file);
  }
  const script = fs.readFileSync(path.join(root, 'tierscope.user.js'), 'utf8');
  const header = script.slice(0, script.indexOf('// ==/UserScript==') + '// ==/UserScript=='.length);
  const expectedHeader = baseline.header.replace(/^\/\/ @grant\s+unsafeWindow\n/m, '')
    .replace(/^\/\/ @require\s+.*\n/m, '');
  assert(header.includes('// @grant        GM_addValueChangeListener\n// @grant        GM_removeValueChangeListener\n'), 'only change notifications are added for live tab sharing');
  assert.equal(header.replace(/^\/\/ @grant\s+GM_(?:add|remove)ValueChangeListener\n/gm, '').replace(/^\/\/ @version\s+.*$/m, '// @version      <version>'), expectedHeader);
  assert(script.includes(fs.readFileSync(path.join(root, 'THIRD_PARTY_LICENSES.txt'), 'utf8').trimEnd()), 'encoder license ships in the script');
  assert(!/unsafeWindow|window\.ViewerTracker/.test(script), 'no page control API');
  assert(!/\b(?:import|export)\s+(?:\{|\*|default|function|const|let|var)/.test(script), 'installed script needs no module loader');
  assert(!script.includes('__test:') && !script.includes('__ath:'), 'test hooks do not ship');
});

test('application diagnostics only access the console through the non-throwing adapter', () => {
  for (const {file, ast} of modules) {
    if (file === 'diagnostics.js') continue;
    const scope = eslintScope.analyze(ast, {ecmaVersion: 2022, sourceType: 'module'});
    assert(!scope.globalScope.through.some(ref => ref.identifier.name === 'console'), file + ' bypasses safe diagnostics');
  }
});
