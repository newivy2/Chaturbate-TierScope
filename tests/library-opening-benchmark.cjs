// Compare builds on fresh pages in alternating order. Timings include layout,
// not paint, the real website, or Tampermonkey's storage bridge.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {chromium} = require('playwright');
const {instrument, prepareSource} = require('./helpers/instrument.cjs');
const {setupLibrary, installLibraryStorage} = require('./library-benchmark.cjs');
const rounds = Number(process.env.TIERSCOPE_BENCH_ROUNDS || 5);
const cpuThrottle = Number(process.env.TIERSCOPE_CPU_THROTTLE || 1);
assert(Number.isInteger(rounds) && rounds > 0 && Number.isFinite(cpuThrottle) && cpuThrottle >= 1);
const recordings = 1320, samples = 214, models = 100;

function build(file) {
    const original = fs.readFileSync(file, 'utf8');
    const decoder = /function readLibraryRecord\([^)]*\) \{/;
    assert(decoder.test(original), 'Missing Library decode counter anchor');
    const source = instrument(prepareSource(original).replaceAll('scheduleInit(2000);', '')
        .replace(decoder, '$& window.libraryDecodes++;')
        .replace('downloadTrackingReport: downloadTrackingReport,',
            `__openingSetup: ${setupLibrary}, downloadTrackingReport: downloadTrackingReport,`));
    const sha256 = crypto.createHash('sha256').update(original).digest('hex');
    return {source, result: {sha256, measurements: []}};
}

async function click({id, ready, recordings, models}) {
    const byId = key => document.getElementById(key);
    const tasks = [];
    const observer = new PerformanceObserver(list => tasks.push(...list.getEntries()));
    observer.observe({type: 'longtask'});
    window.libraryReads = window.libraryDecodes = 0;
    const control = byId(id);
    if (!control || control.disabled) throw Error('Unavailable action ' + id);
    const start = performance.now();
    control.click();
    const handlerMs = performance.now() - start;
    const dialog = byId('tierscope-session-tools');
    dialog.getBoundingClientRect();
    const initialLayoutMs = performance.now() - start;
    if (!byId(ready)) {
        await window.waitForLibraryElement(ready);
        dialog.getBoundingClientRect();
    }
    const end = performance.now();
    const reads = window.libraryReads, decodes = window.libraryDecodes;
    // Deliver task entries after both synchronous and incremental actions.
    await new Promise(resolve => setTimeout(resolve, 50));
    tasks.push(...observer.takeRecords());
    observer.disconnect();
    const longTasksMs = tasks.filter(t => t.startTime < end && t.startTime + t.duration > start).map(t => t.duration);
    if (ready === 'tools-library-usage') {
        if (!byId(ready).textContent.startsWith(recordings.toLocaleString() + ' / ') ||
            byId('tools-recovery-download') || byId('tools-sessions-book').open) throw Error('Incorrect Library state');
    } else if (id === 'tools-sessions-book-toggle') {
        if (!byId('tools-sessions-book').open || dialog.querySelectorAll('.tools-folder').length !== 50)
            throw Error('Expected first page of folders');
    } else if (id === 'tools-folder-model000') {
        if (!dialog.querySelector('[data-library-id="bench_0"]')) throw Error('First recording missing');
    } else if (byId(ready).options.length !== Math.ceil(recordings / models)) throw Error('Incomplete model history');
    return {handlerMs, initialLayoutMs, readyMs: end - start, longTasksMs, reads, decodes};
}

async function trial(browser, {source, result}) {
    const page = await browser.newPage({viewport: {width: 1400, height: 1000}}), errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://tierscope.test/**', route => route.fulfill({contentType: 'text/html', body: '<!doctype html><body></body>'}));
    await page.goto('https://tierscope.test/testroom/');
    await page.evaluate(installLibraryStorage);
    await page.addScriptTag({content: source});
    const size = await page.evaluate(([count, samples]) => {
        GM_setValue('tierscope:library-limits:v1', JSON.stringify({schemaVersion: 1, maxSessions: 2500, maxMegabytes: 50}));
        return ViewerTracker.__openingSetup(count, samples, {spacing: 86400000});
    }, [recordings, samples]);
    Object.assign(result, size);
    const cdp = await page.context().newCDPSession(page);
    if (cpuThrottle > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate: cpuThrottle});
    async function heap() {
        await cdp.send('HeapProfiler.collectGarbage');
        const {usedSize, backingStorageSize} = await cdp.send('Runtime.getHeapUsage');
        return {usedSize, backingStorageSize};
    }
    const action = (id, ready = 'tools-library-usage') => page.evaluate(click, {id, ready, recordings, models});
    const measurement = {beforeHeap: await heap()};
    measurement.open = await action('btn-control-library');
    measurement.openHeap = await heap();
    measurement.refresh = await action('tools-refresh-library');
    measurement.expand = await action('tools-sessions-book-toggle', 'tools-folder-model000');
    measurement.folder = await action('tools-folder-model000', 'tools-model-history');
    measurement.history = await action('tools-model-history', 'tools-history-recording');
    await page.evaluate(() => {
        document.getElementById('tools-close').click();
        if (document.getElementById('tierscope-session-tools')) throw Error('Library did not close');
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    measurement.closedHeap = await heap();
    measurement.reopen = await action('btn-control-library');
    assert.deepEqual(errors, []);
    result.measurements.push(measurement);
    await page.close();
}

(async () => {
    const builds = [process.env.TIERSCOPE_BASELINE, process.env.TIERSCOPE_SOURCE || path.join(__dirname, '../tierscope.user.js')]
        .filter(Boolean).map(build);
    const browser = await chromium.launch({headless: true, executablePath: process.env.TIERSCOPE_CHROMIUM_PATH,
        args: JSON.parse(process.env.TIERSCOPE_CHROMIUM_ARGS || '[]')});
    try {
        for (let i = 0; i < rounds; i++) {
            for (const item of i % 2 ? [...builds].reverse() : builds) await trial(browser, item);
        }
        console.log(JSON.stringify({chromium: browser.version(), cpuThrottle, rounds, models, builds: builds.map(b => b.result)}));
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
