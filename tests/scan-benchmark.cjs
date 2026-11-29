const {instrument, prepareSource} = require('./helpers/instrument.cjs');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const {chromium} = require('playwright');
const throttle = Number(process.env.TIERSCOPE_CPU_THROTTLE || 1);
const rounds = Number(process.env.TIERSCOPE_BENCH_ROUNDS || 3), scans = Number(process.env.TIERSCOPE_BENCH_SCANS || 5);
const siblings = Number(process.env.TIERSCOPE_BENCH_SIBLINGS || 0), samples = 10000, viewers = 5000;
assert(Number.isFinite(throttle) && throttle >= 1, 'TIERSCOPE_CPU_THROTTLE must be at least 1');
for (const [name, value, minimum] of [['rounds', rounds, 1], ['scans', scans, 1], ['siblings', siblings, 0]])
    assert(Number.isSafeInteger(value) && value >= minimum, name + ' must be a whole number at least ' + minimum);
const file = process.env.TIERSCOPE_SOURCE || path.join(__dirname, '../tierscope.user.js'), original = fs.readFileSync(file, 'utf8');
const source = instrument(prepareSource(original).replaceAll('scheduleInit(2000);', '').replace('downloadTrackingReport: downloadTrackingReport,', `
__scanBenchmark: {
 setup(samples, siblings) {
  loadSession(getModelName()); const now=Date.now(), h={timestamps:[],breaks:[]}; STORAGE_HISTORY_SERIES.forEach(key=>h[key]=[]);
  for(let i=0;i<samples;i++) {
   h.timestamps.push(now-(samples-i)*60000); h.breaks.push(false);
   STORAGE_HISTORY_SERIES.forEach((key,j)=>h[key].push(Math.round(60+j*10+25*Math.sin(i*.02+j))));
  }
  restoreSessionState(normalizeStoredSession({timestamp:now,history:h,isPaused:true,sessionStartedAt:now-samples*60000,sessionStartEstimated:false}));
  isAutoRefreshOn=false; isMinimized=true; createPanel(); toggleView(); collapsedRows=new Set(); applyRowLayout();
  const saved=saveSession(getModelName()); if(saved?.status!=='saved')throw Error('Could not seed the scan session');
  const prefix='tierscope:tab:v2:'+getModelName()+':', key=GM_listValues().find(key=>key.startsWith(prefix)), raw=GM_getValue(key);
  for(let i=0;i<siblings;i++)GM_setValue(prefix+'benchmark-sibling-'+i,raw);
 },
 async scan() {
  window.benchmarkNow+=60000; const start=performance.now(); await performScanThenReturn(); const end=performance.now();
  return {start,end,ms:end-start,samples:history.timestamps.length,lastSample:history.timestamps.at(-1),now:Date.now(),viewers:users.size,scanning:isScanning};
 }
},downloadTrackingReport: downloadTrackingReport,`));
const response = '500,benchmark_model|o|f|0,' + Array.from({length:viewers}, (_, i) =>
    'viewer_' + i + '|' + ['m','f','l','p','tr','t','g'][i % 7] + '|' + ['m','f','s','c'][i % 4] + '|0').join(',');
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
(async () => {
    const browser = await chromium.launch({headless:true, executablePath:process.env.TIERSCOPE_CHROMIUM_PATH,
        args:JSON.parse(process.env.TIERSCOPE_CHROMIUM_ARGS || '[]')});
    const results = [];
    try {
        for (let round = 0; round < rounds; round++) {
            const page = await browser.newPage({viewport:{width:1400,height:1100}}), errors = []; let requests = 0;
            page.on('pageerror', error => errors.push(error.message));
            await page.route('https://tierscope.test/**', route => {
                const api = route.request().url().includes('/api/'); if (api) requests++;
                return route.fulfill({contentType:api ? 'text/plain' : 'text/html', body:api ? response : '<!doctype html><body></body>'});
            });
            await page.goto('https://tierscope.test/benchmark_model/');
            await page.evaluate(() => {
                window.benchmarkNow=Date.UTC(2026,10,29,12); Date.now=()=>benchmarkNow; const store=new Map();
                window.GM_getValue=(key,fallback)=>store.has(key) ? store.get(key) : fallback;
                window.GM_setValue=(key,value)=>store.set(key,value); window.GM_deleteValue=key=>store.delete(key); window.GM_listValues=()=>[...store.keys()];
                window.benchmarkTasks=[]; new PerformanceObserver(list=>benchmarkTasks.push(...list.getEntries().map(entry=>({start:entry.startTime,ms:entry.duration}))))
                    .observe({type:'longtask',buffered:false});
            });
            await page.addScriptTag({content:source});
            const cdp = await page.context().newCDPSession(page);
            if (throttle > 1) await cdp.send('Emulation.setCPUThrottlingRate', {rate:throttle});
            await page.evaluate(([samples,siblings])=>ViewerTracker.__scanBenchmark.setup(samples,siblings), [samples,siblings]);
            await page.evaluate(()=>ViewerTracker.__scanBenchmark.scan()); await page.waitForTimeout(100);
            const before = await cdp.send('Runtime.getHeapUsage'), measurements = [];
            for (let scan = 0; scan < scans; scan++) {
                await page.evaluate(()=>{benchmarkTasks=[];});
                const measured = await page.evaluate(()=>ViewerTracker.__scanBenchmark.scan());
                assert.equal(measured.samples,samples); assert.equal(measured.lastSample,measured.now);
                assert.equal(measured.viewers,viewers+1); assert.equal(measured.scanning,false);
                await page.waitForTimeout(100); // Deliver long-task observer entries after the scan task completes.
                const tasks = await page.evaluate(([start,end])=>benchmarkTasks.filter(task=>task.start<end&&task.start+task.ms>start), [measured.start,measured.end]);
                measurements.push({ms:measured.ms,longTasks:tasks.map(task=>task.ms)});
            }
            const after = await cdp.send('Runtime.getHeapUsage');
            assert.equal(requests,scans+1,'one API request per scan, including warmup'); assert.deepEqual(errors,[]);
            results.push({round,measurements,heapUsedBefore:before.usedSize,heapUsedAfter:after.usedSize}); await page.close();
        }
        const times=results.flatMap(result=>result.measurements.map(scan=>scan.ms));
        const tasks=results.flatMap(result=>result.measurements.flatMap(scan=>scan.longTasks));
        console.log(JSON.stringify({source:file,sha256:crypto.createHash('sha256').update(original).digest('hex'),cpuThrottle:throttle,
            rounds,scansPerRound:scans,samples,viewers:viewers+1,siblings,summary:{medianMs:median(times),minMs:Math.min(...times),maxMs:Math.max(...times),
                longTaskCount:tasks.length,medianLongTaskMs:tasks.length ? median(tasks) : 0,maxLongTaskMs:Math.max(0,...tasks)},results}));
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
