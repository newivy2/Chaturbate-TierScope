const test = require('node:test');
const assert = require('node:assert/strict');
const {harness, source} = require('./helpers/harness.cjs');

const fixture = source.replace('downloadTrackingReport: downloadTrackingReport,', `
    recovery: {readLiveModelSources, readLiveModelArchive, stopLiveModelSources, captureSessionFile,
        keepSessionInLibrary, createTierScopeBackup, getSessionSaveState, owned: () => runtime.tabRecords.size},
    downloadTrackingReport: downloadTrackingReport,`);
const room = 'testroom', prefix = 'tierscope:tab:v2:testroom:';
const tab = storage => harness(storage, fixture);

test('startup offers a guarded retry while the room reset identifier cannot be read', async () => {
    const h = tab(), get = h.context.GM_getValue;
    h.context.GM_getValue = (key, fallback) => {
        if (key === 'tierscope:epoch:v2:testroom') throw Error('storage unavailable');
        return get(key, fallback);
    };
    h.t.init();
    const retry = h.e('tierscope-retry-storage');
    assert.match(retry.textContent, /Retry/);
    assert.equal(h.fetchCount(), 0);
    assert.equal(h.t.saveSession(room).status, 'inactive');
    assert(![...h.storage.keys()].some(key => key.startsWith(prefix)));
    h.context.GM_getValue = get;
    h.context.location.hash = 'different';
    retry.onclick();
    assert.equal(h.fetchCount(), 0);
    h.context.location.hash = '';
    retry.onclick();
    await h.drain();
    assert.equal(h.e('tierscope-retry-storage'), undefined);
    assert.equal(h.fetchCount(), 1);
    assert.equal(h.t.state().history.timestamps.length, 1);
});

test('a silently dropped temporary save fails verification and cannot publish new samples', async () => {
    const h = tab(), a = h.api.recovery;
    h.t.init();
    await h.drain();
    const [original] = a.readLiveModelSources(true).sources;
    const raw = h.storage.get(original.recordKey), set = h.context.GM_setValue;
    h.context.GM_setValue = (key, value) => { if (!key.startsWith(prefix)) set(key, value); };
    h.advance(60000);
    h.t.sample(20);
    assert.equal(h.t.saveSession(room).status, 'failed');
    assert.match(a.getSessionSaveState(room).error, /verify/);
    assert.equal(h.storage.get(original.recordKey), raw);
    assert.equal(a.readLiveModelSources(true).sources[0].recordKey, null);
    h.context.GM_setValue = set;
    assert.equal(h.t.saveSession(room).status, 'saved');
    assert.equal(a.readLiveModelSources(true).sources[0].recordKey, original.recordKey);
});

for (const mode of ['paused', 'stopped']) test(mode + ' restores a readable Live source while retaining separate tab writes', async () => {
    const first = tab();
    first.t.init();
    await first.drain();
    if (mode === 'paused') first.t.toggleAutoRefresh();
    else first.t.stopTracking('manual');
    first.t.saveSession(room, true);
    first.api.recovery.stopLiveModelSources();
    const next = tab(first.storage), a = next.api.recovery;
    next.t.init();
    await next.drain();
    const [restored] = a.readLiveModelSources(true).sources;
    assert.equal(restored.status, mode);
    assert.equal(a.owned(), 0);
    assert.equal(next.fetchCount(), 0);
    assert.equal(a.readLiveModelArchive(restored).session.history.timestamps.length, 1);
    const previous = next.storage.get(restored.recordKey);
    next.advance(1000);
    assert.equal(next.t.saveSession(room).status, 'saved');
    const [own] = a.readLiveModelSources(true).sources;
    assert(own.recordKey && own.recordKey !== restored.recordKey);
    assert.equal(next.storage.get(restored.recordKey), previous);
    assert.throws(() => a.readLiveModelArchive(restored), /changed/);
});

test('restoring a cached page resumes one background timer and keeps a readable Live source', async () => {
    const listeners = {};
    const h = harness(new Map(), fixture.replace('var ViewerTracker = initializeRuntime();', `
        window.addEventListener = (type, fn) => (window.handlers[type] ??= new Set()).add(fn);
        window.removeEventListener = (type, fn) => window.handlers[type]?.delete(fn);
        window.handlers = {};
        var ViewerTracker = initializeRuntime();`));
    Object.assign(listeners, h.context.handlers);
    h.t.init();
    await h.drain();
    const timers = ms => [...h.timers.values()].filter(t => t.ms === ms).length;
    function dispatch(type) { for (const handler of listeners[type]) handler({persisted:true}); }
    for (let i = 0; i < 2; i++) {
        dispatch('pagehide');
        assert.equal(timers(20000), 0);
        dispatch('pageshow');
        await h.drain();
        assert.equal(timers(20000), 1);
        const a = h.api.recovery, [restored] = a.readLiveModelSources(true).sources;
        assert.equal(a.readLiveModelArchive(restored).session.history.timestamps.length, 1);
    }
});

test('unsupported fields nested in imported aggregate highs never reach a Library backup', () => {
    const h = tab(), a = h.api.recovery;
    h.t.initPanel();
    h.t.sample(5);
    const file = JSON.parse(JSON.stringify(a.captureSessionFile()));
    file.session.sessionHighs.red.sessionUniqueUsers = ['private-field'];
    a.keepSessionInLibrary(file);
    assert(!JSON.stringify(a.createTierScopeBackup()).includes('private-field'));
    assert.deepEqual(Object.keys(h.t.normalizeStoredSession(file.session).sessionHighs.red).sort(), ['time','value']);
});
