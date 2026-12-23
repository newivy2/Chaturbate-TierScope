const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {instrument, prepareSource} = require('./helpers/instrument.cjs');
const engine = process.env.TIERSCOPE_BROWSER || 'chromium';
const source = prepareSource(fs.readFileSync(path.join(__dirname, '../tierscope.user.js'), 'utf8'))
    .replaceAll('scheduleInit(2000);', '')
    .replace('downloadTrackingReport: downloadTrackingReport,', `__opening(count) {
        loadSession(getModelName());
        const now = Date.now(), h = {timestamps:Array.from({length:30}, (_,i) => now-(29-i)*60000), breaks:Array(30).fill(false)};
        STORAGE_HISTORY_SERIES.forEach(key => h[key] = Array(30).fill(0));
        for (const key of ['red','total','withTokens']) h[key].fill(10);
        restoreSessionState(normalizeStoredSession({timestamp:now,history:h,isPaused:true,pausedElapsedTime:29*60000}));
        isAutoRefreshOn=false; isMinimized=true; createPanel(); toggleView(); repaintLivePresentation();
        const archive = captureSessionFile(), session = archive.session;
        for (let i=0; i<count; i++) {
            archive.room = 'model' + i%100;
            session.timestamp = now-i*3600000;
            session.history.timestamps = h.timestamps.map(t => t-i*3600000);
            session.sessionStartedAt = session.roomTotalHighTime = session.history.timestamps[0];
            for (const high of Object.values(session.sessionHighs)) if (high.value) high.time = session.sessionStartedAt;
            GM_setValue(LIBRARY_PREFIX+String(i).padStart(3,'0'), JSON.stringify({schemaVersion:1, addedAt:session.timestamp, title:'Saved '+i, archive}));
        }
        // Suspend at a real batch boundary, independent of CPU speed.
        const decode = readLibraryRecord, next = yieldLibraryView, read = readSessionLibrary;
        readLibraryRecord = (key,raw) => { window.probe.decodes++; return decode(key,raw); };
        readSessionLibrary = (cache, ...args) => {
            if (cache) window.probe.cache = cache;
            return read(cache, ...args);
        };
        yieldLibraryView = async () => {
            await next();
            if (window.probe.hold && window.probe.decodes >= 2) {
                window.probe.hold = false;
                await new Promise(resolve => window.probe.release = resolve);
            }
        };
    },downloadTrackingReport: downloadTrackingReport,`);

(async () => {
    const browser = await require('playwright')[engine].launch({headless:true, executablePath:process.env.TIERSCOPE_CHROMIUM_PATH,
        args:JSON.parse(process.env.TIERSCOPE_CHROMIUM_ARGS || '[]')});
    try {
        const context = await browser.newContext({viewport:{width:1200,height:1000}}), errors = [];
        await context.route('https://tierscope.test/**', route => route.fulfill({contentType:'text/html', body:'<!doctype html><body></body>'}));
        await context.addInitScript(() => {
            window.probe = {reads:0, decodes:0};
            window.GM_listValues = () => {
                if (probe.listBlocked) throw Error('Storage unavailable');
                return Object.keys(localStorage).sort();
            };
            window.GM_getValue = (key, fallback) => {
                if (key.startsWith('tierscope:library:v1:')) probe.reads++;
                const raw = localStorage.getItem(key);
                return raw === null ? fallback : JSON.parse(raw);
            };
            window.GM_setValue = (key, value) => localStorage.setItem(key, JSON.stringify(value));
            window.GM_deleteValue = key => localStorage.removeItem(key);
        });
        const page = await context.newPage(), count = 650;
        page.on('pageerror', error => errors.push(error.message));
        await page.goto('https://tierscope.test/live_model/');
        await page.addScriptTag({content:instrument(source)});
        await page.evaluate(n => ViewerTracker.__opening(n), count);
        const reset = () => page.evaluate(() => { probe.reads = probe.decodes = 0; });
        const counts = () => page.evaluate(() => [probe.reads,probe.decodes]);
        const openHeld = async () => {
            await reset();
            await page.evaluate(() => { probe.hold = true; probe.release = null; });
            await page.click('#btn-control-library');
            await page.waitForFunction(() => !!probe.release);
            assert.equal(await page.locator('#tools-content').getAttribute('aria-busy'), 'true');
            assert.equal(await page.locator('#tools-content progress').evaluate(element => element.max), count);
            assert.match(await page.locator('#tools-message').textContent(), /Loading saved sessions/);
            assert.equal(await page.locator('#tools-library-usage').count(), 0, 'no partial storage totals');
            assert(await page.locator('#tools-close').isEnabled());
            const [, decoded] = await counts();
            assert(decoded >= 2 && decoded < count);
        };
        const ready = async () => {
            assert.match(await page.locator('#tools-library-usage').textContent(), /^650 \/ /);
            assert.notEqual(await page.locator('#tools-content').getAttribute('aria-busy'), 'true');
            assert.equal(await page.locator('#tools-sessions-book').evaluate(book => book.open), false);
            assert.equal(await page.locator('.tools-folder').count(), 0, 'collapsed Book leaves folders unbuilt');
        };

        await openHeld();
        await page.evaluate(() => { probe.oldRelease = probe.release; });
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('#tierscope-session-tools').count(), 0);
        await openHeld();
        const before = await counts();
        await page.evaluate(async () => { probe.oldRelease(); await new Promise(requestAnimationFrame); });
        assert.deepEqual(await counts(), before, 'a closed dialog cannot resume its storage reads');
        assert.equal(await page.locator('#tools-library-usage').count(), 0, 'the old task cannot replace the new loading view');

        // The first two keys have already been decoded. Change one, delete
        // the other and add a replacement under a different key and model.
        const other = await context.newPage();
        await other.goto('https://tierscope.test/other_room/');
        await other.evaluate(() => {
            const prefix = 'tierscope:library:v1:';
            const edited = JSON.parse(GM_getValue(prefix+'000')), added = JSON.parse(GM_getValue(prefix+'001'));
            edited.title = 'Edited elsewhere';
            added.title = 'Added elsewhere'; added.archive.room = 'model0';
            GM_setValue(prefix+'000', JSON.stringify(edited));
            GM_deleteValue(prefix+'001');
            GM_setValue(prefix+'new', JSON.stringify(added));
        });
        await page.bringToFront();
        await page.waitForFunction(() => localStorage.getItem('tierscope:library:v1:new') !== null);
        await page.evaluate(() => probe.release());
        await ready();
        await reset();
        await page.locator('#tools-sessions-book-toggle').press('Enter');
        await page.locator('#tools-folder-model0').waitFor();
        assert.equal(await page.locator('.tools-folder').count(), 50);
        assert.match(await page.locator('#tools-folder-model0').textContent(), /8 sessions/);
        assert.match(await page.locator('#tools-folder-compare-model0').getAttribute('title'), /8 latest/);
        await page.click('#tools-folder-model0');
        assert.equal(await page.locator('[data-library-id="000"] strong').textContent(), 'Edited elsewhere');
        assert.equal(await page.locator('[data-library-id="new"] strong').textContent(), 'Added elsewhere');
        assert.deepEqual(await counts(), [0,0], 'building the Book and opening a folder reuse the displayed snapshot');

        await reset();
        await page.click('#tools-refresh-library');
        await page.locator('#tools-model-history').waitFor();
        assert.deepEqual(await counts(), [count,0], 'refresh rechecks storage and reuses more than 500 unchanged recordings');
        await reset();
        await page.click('#tools-model-history');
        await page.locator('#tools-history-back').waitFor();
        assert.equal(await page.locator('#tools-history-recording option').count(), 8);
        assert.deepEqual(await counts(), [count,0], 'one fresh Library read per History transition');

        assert.equal(await page.evaluate(() => probe.cache.size), count);
        await page.click('#tools-close');
        assert.equal(await page.evaluate(() => probe.cache.size), 0, 'close clears the previous reader immediately');
        await openHeld();
        await page.click('[data-tools-tab=summary]');
        assert.equal(await page.locator('[data-tools-tab=summary]').getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('#tools-summary-table').count(), 0, 'tab switch waits for the current load');
        await page.evaluate(() => probe.release());
        await page.locator('#tools-summary-table').waitFor();
        assert.equal(await page.locator('[data-tools-tab=summary]').getAttribute('aria-pressed'), 'true');
        assert.equal(await page.locator('#tools-library-usage').count(), 0);
        assert.equal((await counts())[1], count, 'reopening starts without cached histories');
        await page.click('#tools-close');

        await page.evaluate(() => { probe.listBlocked = true; });
        await page.click('#btn-control-library');
        await page.locator('#tools-retry-loading').waitFor();
        assert.match(await page.locator('#tools-message').textContent(), /Storage unavailable/);
        await page.evaluate(() => { probe.listBlocked = false; });
        await page.click('#tools-retry-loading');
        await ready();
        await page.click('#tools-close');

        // Even if the URL returns before normal navigation polling, a load
        // cancelled on the intermediate room must release its dialog.
        await openHeld();
        await page.evaluate(async () => {
            const original = location.href;
            history.pushState({}, '', '/other_room/');
            probe.release();
            await new Promise(requestAnimationFrame);
            history.replaceState({}, '', original);
        });
        assert.equal(await page.locator('#tierscope-session-tools').count(), 0);
        await page.click('#btn-control-library');
        await ready();
        assert.deepEqual(errors, []);
        console.log(engine+': progressive Library cancels stale reads, reconciles tab edits, defers folders and releases cached recordings on close');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
