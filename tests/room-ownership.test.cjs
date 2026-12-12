const test = require('node:test');
const assert = require('node:assert/strict');
const {harness, source} = require('./helpers/harness.cjs');

const code = source.replace('downloadTrackingReport: downloadTrackingReport,', `
    roomChecks: {clearAllTimeHighs, recordedCoverageMs, readSessionLibrary, setModelFavorite},
    downloadTrackingReport: downloadTrackingReport,`);
const minute = 60000;
const other = () => new URL('https://chaturbate.com/otherroom/');
const response = count => ({ok:true, text:async () => count + ',testroom|o|f|0,viewer|t|m|0'});
const tick = h => h.runTimers(timer => timer.repeat && timer.ms === 1000);
const after = (h, ms) => h.runTimers(timer => !timer.repeat && timer.ms === ms);
async function fresh() {
    const h = harness(new Map(), code);
    h.t.init();
    await h.drain();
    assert.deepEqual([...h.t.state().history.anonymous], [5]);
    return h;
}

test('due scans and old panel controls cannot target another room before or after the URL poll', async () => {
    const h = await fresh(), oldStop = h.e('btn-control-stop').onclick;
    const original = h.t.readSavedSession('tierscope:v1:testroom');
    const recoveryKey = 'tierscope:tab:v2:otherroom:recovery';
    h.storage.set(recoveryKey, original);
    h.context.confirm = () => assert.fail('stale room actions must not prompt');
    h.advance(minute);
    h.context.location = other();
    h.setResponse('77,otherroom|o|f|0,viewer|t|m|0');
    tick(h);
    await h.drain();
    const staleActions = async () => {
        oldStop();
        h.t.resetAllTracking();
        h.t.toggleAutoRefresh();
        h.t.stopTracking('manual');
        h.api.roomChecks.clearAllTimeHighs();
        await h.t.performScanThenReturn();
        assert.equal(h.fetchCount(), 1);
        assert.equal(h.t.state().isStopped, false);
        assert.equal(h.t.state().isPaused, false);
        assert.equal(h.storage.get(recoveryKey), original);
    };
    await staleActions();
    h.t.checkUrlChange();
    assert.deepEqual(JSON.parse(h.t.readSavedSession('tierscope:v1:testroom')).history.anonymous, [5]);
    for (const id of ['btn-main-reset','btn-control-auto','btn-auto','btn-control-stop']) assert(h.e(id).disabled, id);
    await staleActions();
    h.storage.delete(recoveryKey);
    after(h, 2002);
    await h.drain();
    assert.equal(h.e('btn-main-reset').disabled, false);
    assert.deepEqual([...h.t.state().history.anonymous], [77]);
    oldStop();
    assert.equal(h.t.state().isStopped, false);
});

test('a room change during confirmation cancels Reset, Stop, Start and Clear ATH', async () => {
    for (const action of ['reset','stop','start','clear']) {
        const h = await fresh();
        if (action === 'start') h.t.stopTracking('manual');
        const before = [...h.storage];
        h.context.confirm = () => { h.context.location = other(); return true; };
        if (action === 'reset') h.t.resetAllTracking();
        if (action === 'stop') h.e('btn-control-stop').onclick();
        if (action === 'start') h.t.startNewSession();
        if (action === 'clear') h.api.roomChecks.clearAllTimeHighs();
        assert.equal(h.context.location.href, other().href, action);
        assert.deepEqual([...h.storage], before, action);
        assert.deepEqual([...h.t.state().history.anonymous], [5]);
        assert.equal(h.t.state().isStopped, action === 'start');
    }
});

test('rapid departures cancel older initialization and retain the original room recording', async () => {
    const h = await fresh(), original = h.context.location;
    h.context.location = other();
    h.t.checkUrlChange();
    h.context.location = original;
    h.t.checkUrlChange();
    h.context.location.hash = 'chat';
    after(h, 2002);
    h.context.location.hash = '';
    after(h, 500);
    await h.drain();
    assert.equal(h.fetchCount(), 1);
    assert.deepEqual([...h.t.state().history.anonymous], [5]);
    h.advance(minute);
    tick(h);
    await h.drain();
    assert.equal(h.fetchCount(), 2);
    assert.deepEqual([...h.t.state().history.anonymous], [5,5]);
});

for (const initial of [false, true]) test('a temporary URL change discards a ' + (initial ? 'startup' : 'recurring') + ' response and releases the scan', async () => {
    const h = initial ? harness(new Map(), code) : await fresh();
    let finish;
    h.setResponse(() => new Promise(resolve => { finish = resolve; }));
    if (initial) h.t.init();
    else { h.advance(minute); tick(h); }
    await h.drain();
    assert(h.t.state().isScanning);
    h.context.location.hash = 'chat';
    finish(response(77));
    await h.drain();
    h.context.location.hash = '';
    h.t.checkUrlChange();
    after(h, 500);
    assert.equal(h.t.state().isScanning, false);
    assert.deepEqual([...h.t.state().history.anonymous], initial ? [] : [5]);
    h.setResponse(() => response(6));
    h.advance(minute);
    tick(h);
    await h.drain();
    assert.deepEqual([...h.t.state().history.anonymous], initial ? [6] : [5,6]);
});

for (const mode of ['Reset','in-flight scan']) test(mode + ' can finish while paused without crediting paused time toward Auto', async () => {
    const h = await fresh(), a = h.api.roomChecks;
    a.setModelFavorite('testroom', true, true);
    if (mode === 'Reset') {
        h.t.toggleAutoRefresh();
        h.t.resetAllTracking();
        h.advance(500);
        after(h, 500);
    } else {
        let finish;
        h.setResponse(() => new Promise(resolve => { finish = resolve; }));
        h.advance(minute);
        tick(h);
        await h.drain();
        h.t.toggleAutoRefresh();
        finish(response(7));
    }
    await h.drain();
    assert(h.t.state().isPaused);
    assert.equal(h.t.state().history.timestamps.at(-1), h.context.Date.now());
    h.advance(2 * minute);
    h.setResponse(() => response(8));
    h.t.toggleAutoRefresh();
    await h.drain();
    assert.equal(h.t.state().history.breaks.at(-1), true);
    assert.equal(a.recordedCoverageMs(h.t.state().history), 0);
    for (let elapsed = 1; elapsed <= 3; elapsed++) {
        h.advance(minute);
        tick(h);
        await h.drain();
        after(h, 0);
        await h.drain();
        assert.equal(a.recordedCoverageMs(h.t.state().history), elapsed * minute);
        assert.equal(a.readSessionLibrary().count, elapsed === 3 ? 1 : 0);
    }
});
