const {instrument, prepareSource} = require('./helpers/instrument.cjs');
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto'), assert = require('node:assert/strict');
const {chromium} = require('playwright');
const throttle = Number(process.env.TIERSCOPE_CPU_THROTTLE || 1);
const rounds = Number(process.env.TIERSCOPE_BENCH_ROUNDS || 3), scans = Number(process.env.TIERSCOPE_BENCH_SCANS || 5);
const siblings = Number(process.env.TIERSCOPE_BENCH_SIBLINGS || 0), samples = 10000, viewers = 5000;
const view = process.env.TIERSCOPE_BENCH_SCAN_VIEW || 'closed';
const comparisonCount = Number(process.env.TIERSCOPE_BENCH_COMPARE_COUNT || 30);
assert(['closed', 'saved', 'timeline', 'live'].includes(view), 'TIERSCOPE_BENCH_SCAN_VIEW must be closed, saved, timeline or live');
assert(Number.isSafeInteger(comparisonCount) && comparisonCount >= 2 && comparisonCount <= 30, 'comparison count must be 2–30');
// Optional counters measure inclusive derived-data work; nested times must not be added together.
const workHooks = ['analysisSeries', 'summarizeSession', 'compareRecordingSet', 'buildLiveModelSeries', 'buildAnalysisPlot', 'keepFavoriteSession']
    .map(name => `{const original=${name}; ${name}=function(...args){
      if(!window.benchmarkWork)return original.apply(this,args);
      const work=window.benchmarkWork, entry=work['${name}']||={calls:0,ms:0,archives:0}; entry.calls++;
      if(Array.isArray(args[0]))entry.archives+=args[0].length;
      const archives=Array.isArray(args[0])?args[0]:[args[0]];
      for(const archive of archives){const time=archive?.session?.history?.timestamps.at(-1);if(Number.isFinite(time))work.latestSample=Math.max(work.latestSample||0,time);}
      const start=performance.now();try{return original.apply(this,args);}finally{entry.ms+=performance.now()-start;}
    };}`).join('');
assert(Number.isFinite(throttle) && throttle >= 1, 'TIERSCOPE_CPU_THROTTLE must be at least 1');
for (const [name, value, minimum] of [['rounds', rounds, 1], ['scans', scans, 1], ['siblings', siblings, 0]])
    assert(Number.isSafeInteger(value) && value >= minimum, name + ' must be a whole number at least ' + minimum);
const file = process.env.TIERSCOPE_SOURCE || path.join(__dirname, '../tierscope.user.js'), original = fs.readFileSync(file, 'utf8');
const source = instrument(prepareSource(original).replaceAll('scheduleInit(2000);', '').replace('downloadTrackingReport: downloadTrackingReport,', `
__scanBenchmark: {
 setup(samples, siblings, view, count) {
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
  window.benchmarkView=view; window.benchmarkWork=null; window.benchmarkLiveSources=[];
  if(view==='closed')return;
  ${workHooks}
  const render=renderAnalysisChart; renderAnalysisChart=function(...args){window.benchmarkChart=render(...args);return window.benchmarkChart;};
  const base=captureLiveSessionFile();
  for(let i=0;i<(view==='timeline'?count:count-1);i++){
   const archive=JSON.parse(JSON.stringify(base)),session=archive.session;
   const shift=view==='saved'?(i+1)*86400000:(i+1)*60000;
   if(view!=='saved')archive.room='comparison_model_'+String(i).padStart(2,'0');
   session.timestamp=now; session.sessionStartedAt-=shift;session.history.timestamps=session.history.timestamps.map(time=>time-shift);
   if(session.roomTotalHighTime!==null)session.roomTotalHighTime-=shift;
   Object.values(session.sessionHighs).forEach(high=>{if(high.time!==null)high.time-=shift;});
   validateSessionFile(archive);
   if(view==='live'){
    const publisherId='benchmark-publisher-'+i,recordKey='tierscope:tab:v2:'+archive.room+':'+publisherId;
    session.roomEpoch='legacy';GM_setValue(recordKey,JSON.stringify(session));
    const key='tierscope:live:v1:source:'+publisherId;
    GM_setValue(key,{version:1,id:publisherId+':'+archive.room+':legacy@'+session.sessionStartedAt,publisherId,room:archive.room,
     roomEpoch:'legacy',sessionId:'legacy@'+session.sessionStartedAt,sessionStartedAt:session.sessionStartedAt,status:'paused',lastSeenAt:now,
     sampleAt:session.history.timestamps.at(-1),sampleCount:samples,revision:publisherId+':seed',recordKey,recordSavedAt:now});
    benchmarkLiveSources.push(key);
   }else GM_setValue('tierscope:library:v1:benchmark-comparison-'+i,JSON.stringify({schemaVersion:1,addedAt:now,title:'Benchmark comparison '+i,archive}));
  }
  if(view==='saved')setModelFavorite(getModelName(),true,true); // Follow live requires explicit automatic-keeping consent.
  document.getElementById('btn-control-library').click();
 },
 openComparison(view) {
  if(view==='saved')document.getElementById('tools-compare-previous').click();
  else{
   document.querySelector('[data-tools-tab=compare]').click();document.getElementById('tools-compare-'+(view==='live'?'live':'recent')).click();
   if(view==='timeline'){const range=document.getElementById('tools-recent-range');range.value='86400000';range.dispatchEvent(new Event('change'));}
  }
  if(!window.benchmarkChart)throw Error('The benchmark comparison did not open');
 },
 async scan() {
  window.benchmarkNow+=60000;
  // These metadata heartbeats represent the other tabs; they do not supply new samples.
  for(const key of benchmarkLiveSources){const source=GM_getValue(key);GM_setValue(key,{...source,lastSeenAt:Date.now()});}
  window.benchmarkWork=benchmarkView==='closed'?null:{};
  const start=performance.now(); await performScanThenReturn(); const end=performance.now();
  const derived=window.benchmarkWork,checkpoint=automaticLibraryStatus(getModelName());
  const pendingKeeping=benchmarkView==='saved'&&checkpoint.savedAt!==Date.now();
  window.benchmarkWork=pendingKeeping?{}:null;
  return {start,end,ms:end-start,samples:history.timestamps.length,lastSample:history.timestamps.at(-1),now:Date.now(),viewers:users.size,scanning:isScanning,
   derived,pendingKeeping,chartLines:document.querySelectorAll('#tools-chart-inspection tbody tr').length,
   timelineRange:document.getElementById('tools-recent-range')?.value,keepingError:checkpoint.error||''};
 },
 async settleKeeping(measured){
  if(benchmarkView!=='saved')return null;
  while(true){
   const checkpoint=automaticLibraryStatus(getModelName());if(checkpoint.error)throw Error(checkpoint.error);
   if(checkpoint.savedAt===measured.now)break;
   if(performance.now()-measured.end>30000)throw Error('Automatic keeping did not finish the accepted sample');
   await new Promise(resolve=>setTimeout(resolve,0));
  }
  const end=measured.pendingKeeping?performance.now():measured.end,derived=window.benchmarkWork;window.benchmarkWork=null;
  return{start:measured.end,end,ms:end-measured.end,derived};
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
            await page.evaluate(([samples,siblings,view,count])=>ViewerTracker.__scanBenchmark.setup(samples,siblings,view,count), [samples,siblings,view,comparisonCount]);
            if (view !== 'closed') {
                await page.waitForSelector('#tools-library-usage', {state:'attached'});
                await page.evaluate(view=>ViewerTracker.__scanBenchmark.openComparison(view), view);
            }
            const warmup=await page.evaluate(()=>ViewerTracker.__scanBenchmark.scan());
            await page.evaluate(measured=>ViewerTracker.__scanBenchmark.settleKeeping(measured),warmup); await page.waitForTimeout(100);
            const before = await cdp.send('Runtime.getHeapUsage'), measurements = [];
            for (let scan = 0; scan < scans; scan++) {
                await page.evaluate(()=>{benchmarkTasks=[];});
                const measured = await page.evaluate(()=>ViewerTracker.__scanBenchmark.scan());
                assert.equal(measured.samples,samples); assert.equal(measured.lastSample,measured.now);
                assert.equal(measured.viewers,viewers+1); assert.equal(measured.scanning,false);
                if(view!=='closed'){
                    assert.equal(measured.chartLines,comparisonCount,'all selected comparison lines remain available');
                    assert.equal(measured.keepingError,'');
                    if(view==='timeline')assert.equal(measured.timelineRange,'86400000');
                    else assert.equal(measured.derived.latestSample,measured.now,'the open comparison processes the accepted sample');
                }
                // A deferred favorite checkpoint must finish before another measured scan starts.
                const settled=await page.evaluate(measured=>ViewerTracker.__scanBenchmark.settleKeeping(measured),measured);
                await page.waitForTimeout(100); // Deliver observer entries after all measured tasks complete.
                const tasks = await page.evaluate(([start,end])=>benchmarkTasks.filter(task=>task.start<end&&task.start+task.ms>start), [measured.start,measured.end]);
                if(settled)settled.longTasks=await page.evaluate(([start,end])=>benchmarkTasks.filter(task=>task.start>=start&&task.start<end).map(task=>task.ms),[settled.start,settled.end]);
                measurements.push({ms:measured.ms,longTasks:tasks.map(task=>task.ms),...(measured.derived?{derived:measured.derived}:{}),...(settled?{checkpointAfterScan:settled}:{})});
            }
            const after = await cdp.send('Runtime.getHeapUsage');
            assert.equal(requests,scans+1,'one API request per scan, including warmup'); assert.deepEqual(errors,[]);
            results.push({round,measurements,heapUsedBefore:before.usedSize,heapUsedAfter:after.usedSize}); await page.close();
        }
        const times=results.flatMap(result=>result.measurements.map(scan=>scan.ms));
        const tasks=results.flatMap(result=>result.measurements.flatMap(scan=>scan.longTasks));
        const checkpoints=results.flatMap(result=>result.measurements.flatMap(scan=>scan.checkpointAfterScan?[scan.checkpointAfterScan]:[]));
        const deferredTasks=checkpoints.flatMap(checkpoint=>checkpoint.longTasks);
        console.log(JSON.stringify({source:file,sha256:crypto.createHash('sha256').update(original).digest('hex'),cpuThrottle:throttle,
            rounds,scansPerRound:scans,samples,viewers:viewers+1,siblings,view,comparisonCount:view==='closed'?0:comparisonCount,automaticKeeping:view==='saved',summary:{medianMs:median(times),minMs:Math.min(...times),maxMs:Math.max(...times),
                longTaskCount:tasks.length,medianLongTaskMs:tasks.length ? median(tasks) : 0,maxLongTaskMs:Math.max(0,...tasks),
                ...(checkpoints.length?{medianCheckpointAfterScanMs:median(checkpoints.map(checkpoint=>checkpoint.ms)),deferredLongTaskCount:deferredTasks.length,maxDeferredLongTaskMs:Math.max(0,...deferredTasks)}:{})},results}));
    } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
