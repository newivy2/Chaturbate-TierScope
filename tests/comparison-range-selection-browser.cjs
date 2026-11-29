const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {instrument, prepareSource} = require('./helpers/instrument.cjs');
const engine = process.env.TIERSCOPE_BROWSER || 'chromium';
const injected = prepareSource(fs.readFileSync(process.env.TIERSCOPE_SOURCE || path.join(__dirname, '../tierscope.user.js'), 'utf8'))
    .replaceAll('scheduleInit(2000);', '')
    .replace('capture: () =>', 'capture: window.rangeChartCapture = () =>')
    .replace('downloadTrackingReport: downloadTrackingReport,', `__rangeTest:{
        setup(){
            loadSession(getModelName());isPaused=true;isAutoRefreshOn=false;isMinimized=true;
            createPanel();toggleView();stopCountdown();
            const now=Date.now();
            for(const [room,start,end,value]of [['long_model',now-10800000,now-3600000,10],
                ['medium_model',now-3600000,now-600000,20],['recent_model',now-1200000,now-120000,30]]){
                const timestamps=[start,Math.floor((start+end)/2),end],history={timestamps,breaks:[false,false,false]};
                STORAGE_HISTORY_SERIES.forEach(key=>history[key]=[0,0,0]);
                history.total=[value,value+1,value+2];history.red=history.total.slice();history.withTokens=history.total.slice();history.anonymous=[5,5,5];
                const session=normalizeStoredSession({timestamp:now,history,sessionStartedAt:start,sessionStartEstimated:false,
                    isPaused:true,pausedElapsedTime:end-start,roomTotalHigh:value+7,roomTotalHighTime:end});
                const publisherId='range-'+room.replaceAll('_','-'),recordId=publisherId,recordKey='tierscope:tab:v2:'+room+':'+recordId;
                session.schemaVersion=runtime.STORAGE_SCHEMA_VERSION;session.roomEpoch='legacy';
                validateSessionFile({format:runtime.SESSION_FILE_FORMAT,formatVersion:runtime.SESSION_FILE_VERSION,
                    producerVersion:runtime.TIERSCOPE_VERSION,room,session});
                GM_setValue(recordKey,JSON.stringify(session));
                GM_setValue('tierscope:live:v1:source:'+publisherId,{version:1,id:publisherId+':'+room+':legacy@'+start,
                    publisherId,room,roomEpoch:'legacy',sessionId:'legacy@'+start,sessionStartedAt:start,status:'paused',lastSeenAt:now,
                    sampleAt:end,sampleCount:3,revision:recordId+':3',recordKey,recordSavedAt:now});
            }
        }, state:()=>({history:JSON.stringify(history),paused:isPaused,mode:presentationMode}),
        extendRecent(){
            window.testNow+=60000;const key='tierscope:live:v1:source:range-recent-model',source=GM_getValue(key),session=JSON.parse(GM_getValue(source.recordKey));
            session.timestamp=Date.now();session.history.timestamps.push(Date.now());session.history.breaks.push(true);
            STORAGE_HISTORY_SERIES.forEach(key=>session.history[key].push(session.history[key].at(-1)));
            GM_setValue(source.recordKey,JSON.stringify(session));GM_setValue(key,{...source,lastSeenAt:Date.now(),sampleAt:Date.now(),sampleCount:4,
                recordSavedAt:Date.now(),revision:'range-recent-model:4'});
        },
        publishArrival(room){
            const now=Date.now(),start=now-450000,end=now-30000;
            const template=GM_getValue('tierscope:live:v1:source:range-medium-model');
            const session=JSON.parse(GM_getValue(template.recordKey));
            session.timestamp=now;session.sessionStartedAt=start;session.pausedElapsedTime=end-start;
            session.history.timestamps=[start,Math.floor((start+end)/2),end];session.roomTotalHighTime=end;
            const publisherId='range-'+room.replaceAll('_','-'),recordKey='tierscope:tab:v2:'+room+':'+publisherId;
            validateSessionFile({format:runtime.SESSION_FILE_FORMAT,formatVersion:runtime.SESSION_FILE_VERSION,
                producerVersion:runtime.TIERSCOPE_VERSION,room,session});
            GM_setValue(recordKey,JSON.stringify(session));
            GM_setValue('tierscope:live:v1:source:'+publisherId,{...template,id:publisherId+':'+room+':legacy@'+start,
                publisherId,room,sessionId:'legacy@'+start,sessionStartedAt:start,lastSeenAt:now,sampleAt:end,
                revision:publisherId+':3',recordKey,recordSavedAt:now});
            GM_setValue('tierscope:live:v1:changed',{version:1,at:now,token:publisherId});
        },
        cleanup(){shutdownBackgroundTracking();stopLiveModelSources();}
    },downloadTrackingReport: downloadTrackingReport,`);
assert(injected.includes('capture: window.rangeChartCapture ='), 'the test copy exposes the existing chart capture surface');
const source = instrument(injected);

(async () => {
    const browser = await require('playwright')[engine].launch({headless:true, executablePath:process.env.TIERSCOPE_CHROMIUM_PATH,
        args:JSON.parse(process.env.TIERSCOPE_CHROMIUM_ARGS || '[]')});
    try {
        const context = await browser.newContext({viewport:{width:1450,height:1100},timezoneId:'UTC'});
        const page = await context.newPage(), errors = []; let requests = 0;
        context.setDefaultTimeout(12000);page.on('pageerror',error=>errors.push(error.message));
        await context.route('https://tierscope.test/**',route=>{
            if (route.request().url().includes('/api/')) requests++;
            return route.fulfill({contentType:'text/html',body:'<!doctype html><body style="background:#303846"></body>'});
        });
        await context.addInitScript(()=>{
            window.testNow=Date.UTC(2026,10,16,12);Date.now=()=>testNow;
            window.GM_getValue=(key,fallback)=>localStorage.getItem(key)===null?fallback:JSON.parse(localStorage.getItem(key));
            let listenerId=0;const listeners=new Map();
            window.GM_addValueChangeListener=(key,changed)=>{listeners.set(++listenerId,{key,changed});return listenerId;};
            window.GM_removeValueChangeListener=id=>listeners.delete(id);
            window.GM_setValue=(key,value)=>{
                const previous=GM_getValue(key);localStorage.setItem(key,JSON.stringify(value));
                for(const listener of listeners.values())if(listener.key===key)listener.changed(key,previous,value,false);
            };
            window.GM_deleteValue=key=>localStorage.removeItem(key);window.GM_listValues=()=>Object.keys(localStorage);
        });
        await page.goto('https://tierscope.test/chart_host/');await page.addScriptTag({content:source});
        await page.evaluate(()=>ViewerTracker.__rangeTest.setup());
        const original = await page.evaluate(()=>ViewerTracker.__rangeTest.state());
        const library = () => page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([key])=>key.startsWith('tierscope:library:v1:'))));
        const stored = await library();
        await page.click('#btn-control-library');await page.click('#tools-compare-live');
        const sourceCheck = room => page.locator('.tools-live-source[data-live-room="'+room+'"] input[data-live-source]');
        const lineCheck = room => page.locator('.tools-chart-legend label').filter({hasText:room}).locator('input');
        const showChooser = () => page.locator('#tools-live-chooser').evaluate(element=>element.open=true);
        const selected = () => page.locator('[data-live-source]').evaluateAll(nodes=>nodes.map(node=>[node.closest('[data-live-room]').dataset.liveRoom,node.checked]));
        const chart = () => page.evaluate(()=>{
            if(typeof window.rangeChartCapture !== 'function') throw new Error('No comparison chart: '+document.getElementById('tools-live-models')?.textContent);
            return window.rangeChartCapture();
        });
        const now = Date.UTC(2026,10,16,12);
        async function bounds(start,end,reason){
            const captured=await chart();
            assert.equal(captured.originAt+captured.start,start,reason+' — first visible sample');
            assert.equal(captured.originAt+captured.end,end,reason+' — last visible sample');
        }
        const presets = [['900000','15 minutes'],['3600000','1 hour'],['14400000','4 hours'],
            ['43200000','12 hours'],['86400000','24 hours'],['Infinity','Full range']];
        assert.deepEqual(await page.locator('#tools-live-window option').evaluateAll(options=>options.map(option=>[option.value,option.textContent])),
            presets,'Live exposes the standard chart ranges in the same order');
        await page.selectOption('#tools-live-window','Infinity');
        await bounds(now-10800000,now-120000,'Full range includes all initially selected recordings');
        await showChooser();await sourceCheck('long_model').uncheck();
        await bounds(now-3600000,now-120000,'Removing the longest source contracts Full range');
        await lineCheck('medium_model').uncheck();
        await bounds(now-1200000,now-120000,'Hiding the remaining older line contracts Full range');
        const chosen = await selected();
        for(const [value,label]of presets){
            await page.selectOption('#tools-live-window',value);
            assert.deepEqual(await selected(),chosen,label+' keeps selected and deselected sources');
            assert.equal(await lineCheck('medium_model').isChecked(),false,label+' keeps a hidden line hidden');
            assert.equal(await lineCheck('recent_model').isChecked(),true,label+' keeps a visible line selected');
            if(value==='Infinity') await bounds(now-1200000,now-120000,'Full range uses the visible recording');
            else await bounds(now-Number(value),now,label+' retains its wall-clock anchor');
        }

        // Inserting a source before a hidden line changes its chart index. Its
        // stable source identity must keep that same model hidden.
        await sourceCheck('long_model').check();
        assert.equal(await lineCheck('medium_model').isChecked(),false,'adding another source retains hidden choices by identity');
        await bounds(now-10800000,now-120000,'adding the older visible source expands Full range');
        await sourceCheck('long_model').uncheck();
        assert.equal(await lineCheck('medium_model').isChecked(),false,'removing another source retains hidden choices by identity');
        await bounds(now-1200000,now-120000,'removing the older source restores the shorter visible range');
        await page.click('#tools-live-metric-total');
        assert.equal(await lineCheck('medium_model').isChecked(),false,'changing metrics retains hidden lines');
        await bounds(now-1200000,now-120000,'metric changes preserve the selected time extent');
        await lineCheck('medium_model').check();
        await bounds(now-3600000,now-120000,'showing the line again expands Full range');
        await lineCheck('medium_model').uncheck();
        await page.click('[data-tools-tab=library]');await page.click('#tools-compare-live');
        assert.deepEqual(await selected(),chosen,'switching away and back preserves source selection');
        assert.equal(await lineCheck('medium_model').isChecked(),false,'switching away and back preserves line visibility');
        await bounds(now-1200000,now-120000,'reopening Live comparison fits the same visible recording');

        await showChooser();await sourceCheck('long_model').check();
        await lineCheck('recent_model').uncheck();
        await sourceCheck('long_model').uncheck();
        assert.equal(await lineCheck('medium_model').isChecked(),false);
        assert.equal(await lineCheck('recent_model').isChecked(),false,'removing the sole visible source does not silently show another line');
        for(const [value,label]of presets){
            await page.selectOption('#tools-live-window',value);
            assert.deepEqual(await selected(),chosen,label+' retains source choices while all lines are hidden');
            assert.equal(await lineCheck('medium_model').isChecked(),false);
            assert.equal(await lineCheck('recent_model').isChecked(),false,label+' preserves a fully hidden chart');
        }
        await lineCheck('recent_model').check();
        await bounds(now-1200000,now-120000,'explicitly restoring one line fits its full recording');

        await showChooser();await page.click('#tools-live-clear');
        assert.equal(await page.locator('#tools-analysis-chart').count(),0);
        for(const [value,label]of presets){
            await page.selectOption('#tools-live-window',value);
            assert((await selected()).every(([,checked])=>!checked),label+' preserves an explicitly empty selection');
            assert.equal(await page.locator('#tools-analysis-chart').count(),0,label+' does not create an unselected chart');
        }
        await sourceCheck('recent_model').check();
        await bounds(now-1200000,now-120000,'a single reselected recording determines its full range');
        await page.selectOption('#tools-live-window','3600000');
        await page.locator('#tools-analysis-chart').focus();await page.keyboard.press('End');await page.click('#tools-chart-zoom-in');
        const zoomed=await chart();
        await page.evaluate(()=>ViewerTracker.__rangeTest.extendRecent());await page.click('#tools-live-refresh');
        const updated=await chart();
        assert.equal(updated.originAt+updated.start,zoomed.originAt+zoomed.start,'new samples preserve an explicitly zoomed absolute start');
        assert.equal(updated.originAt+updated.end,zoomed.originAt+zoomed.end,'new samples preserve an explicitly zoomed absolute end');
        assert.equal(updated.originAt+updated.cursor,zoomed.originAt+zoomed.cursor,'new samples preserve a pinned timestamp');

        // An automatically discovered tab appends a trace without undoing a
        // source exclusion, a hidden legend line or a pinned manual viewport.
        await showChooser();await sourceCheck('medium_model').check();await lineCheck('medium_model').uncheck();
        assert.equal(await sourceCheck('long_model').isChecked(),false);
        await page.locator('#tools-analysis-chart').focus();await page.keyboard.press('End');await page.click('#tools-chart-zoom-in');
        const beforeArrival=await chart(),choicesBeforeArrival=await selected();
        const lineStyle=room=>page.locator('.tools-chart-legend label').filter({hasText:room}).evaluate(label=>({
            color:label.style.color,dash:label.querySelector('.tools-series-swatch').style.borderTopStyle,
            opacity:label.querySelector('.tools-series-swatch').style.opacity}));
        const stylesBeforeArrival=await Promise.all(['medium_model','recent_model'].map(lineStyle));
        const metricBeforeArrival=await page.locator('#tools-live-metric [aria-checked=true]').getAttribute('data-metric');
        assert.equal(beforeArrival.pinned,true,'the regression starts with a pinned cursor');
        await page.click('#tools-chart-only');
        await page.waitForFunction(()=>document.getElementById('tierscope-session-tools').dataset.chartOnly==='true');
        await page.evaluate(()=>ViewerTracker.__rangeTest.publishArrival('arriving_model'));
        await page.waitForFunction(()=>document.querySelector('.tools-live-source[data-live-room="arriving_model"] input[data-live-source]')?.checked&&
            [...document.querySelectorAll('.tools-chart-legend label')].some(label=>label.textContent.includes('arriving_model')));
        const afterArrival=await chart();
        assert.equal(afterArrival.sourceIds.length,beforeArrival.sourceIds.length+1,'a newly published source joins without a manual selection');
        assert.equal(await sourceCheck('arriving_model').isChecked(),true);
        assert.deepEqual((await selected()).filter(([room])=>room!=='arriving_model'),choicesBeforeArrival,
            'automatic inclusion preserves all existing source checkbox choices');
        assert.equal(await sourceCheck('long_model').isChecked(),false,'a new source cannot reselect an excluded model');
        assert.equal(await lineCheck('medium_model').isChecked(),false,'a new source cannot show a hidden line');
        assert.equal(await lineCheck('recent_model').isChecked(),true,'the existing visible line stays selected');
        assert.deepEqual(await Promise.all(['medium_model','recent_model'].map(lineStyle)),stylesBeforeArrival,
            'existing model colors, opacity and stroke style survive automatic inclusion');
        assert.equal(afterArrival.originAt+afterArrival.start,beforeArrival.originAt+beforeArrival.start,'automatic inclusion retains the absolute zoom start');
        assert.equal(afterArrival.originAt+afterArrival.end,beforeArrival.originAt+beforeArrival.end,'automatic inclusion retains the absolute zoom end');
        assert.equal(afterArrival.originAt+afterArrival.cursor,beforeArrival.originAt+beforeArrival.cursor,'automatic inclusion retains the pinned timestamp');
        assert.equal(afterArrival.pinned,true);
        assert.equal(await page.locator('#tools-live-metric [aria-checked=true]').getAttribute('data-metric'),metricBeforeArrival);
        assert.equal(await page.locator('#tierscope-session-tools').getAttribute('data-chart-only'),'true','automatic inclusion keeps chart-only view open');
        await page.click('#tools-chart-only');
        await page.waitForFunction(()=>document.getElementById('tierscope-session-tools').dataset.chartOnly==='false');
        assert.equal(await lineCheck('medium_model').isChecked(),false,'expanding the chart retains the earlier hidden line');
        assert.equal(requests,0,'range, visibility and automatic discovery add no API scans');
        assert.deepEqual(await library(),stored,'chart customization does not write recordings');
        assert.deepEqual(await page.evaluate(()=>ViewerTracker.__rangeTest.state()),original,'chart customization leaves the live owner unchanged');
        assert.deepEqual(errors,[]);await page.evaluate(()=>ViewerTracker.__rangeTest.cleanup());
        await context.close();
        console.log(engine+': Full range follows selected visible recordings; presets and automatic arrivals retain source/line choices, pinned zoom and chart-only view without scans or session changes');
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
