const test=require('node:test'),assert=require('node:assert/strict');
const query=import('../src/library-query.js'),chart=import('../src/analysis-chart-data.js'),analysis=import('../src/session-analysis.js');
function entry(id,room,time,title=id,notes='',modelFavorite=false){return {id,title,notes,modelFavorite,archive:{room,session:{history:{timestamps:[time]}}}};}
test('model cards sum actual covered intervals, preserve date bounds and refresh mutable/replaced histories',async()=>{
 const {createModelCardReader}=await query,{summarizeSession}=await analysis,reader=createModelCardReader();
 const make=(times,breaks)=>({archive:{room:'model',session:{history:{timestamps:times,breaks,total:times.map(()=>10),anonymous:times.map(()=>0),withTokens:times.map(()=>5)},roomTotalHigh:10,sessionHighs:{total:{value:10}}}}});
 const a=make([1000,2000,2000,1500,2500,7000,8000],[false,false,false,false,false,true,false]),b=make([1000,3000],[false,false]);
 const before=JSON.stringify([a,b]),expected=summarizeSession(a.archive).coveredMs+summarizeSession(b.archive).coveredMs;
 assert.deepEqual(reader.read([b,a]),{first:1000,latest:1000,coveredMs:expected});assert.equal(JSON.stringify([a,b]),before);
 b.archive.session.history.timestamps[1]=4000;assert.equal(reader.read([b]).coveredMs,3000);
 const c=make([500,1000],[false,false]);Object.freeze(c.archive.session.history.timestamps);Object.freeze(c.archive.session.history.breaks);Object.freeze(c.archive.session.history);
 assert.deepEqual(reader.read([a,c]),{first:500,latest:1000,coveredMs:summarizeSession(a.archive).coveredMs+500});
 assert.deepEqual(reader.read([{...c,title:'Renamed'}]),reader.read([c]));
 assert.deepEqual(reader.read([make([9000],[false])]),{first:9000,latest:9000,coveredMs:0});assert.deepEqual(reader.read([]),{first:null,latest:null,coveredMs:0});
});
test('inclusive local day ends remain correct through a midnight daylight-saving transition',()=>{
 const {execFileSync}=require('node:child_process'),{pathToFileURL}=require('node:url');
 const url=pathToFileURL(require('node:path').join(__dirname,'../src/library-query.js')).href;
 const output=execFileSync(process.execPath,['--input-type=module','-e',`import {libraryDateBoundary} from ${JSON.stringify(url)}; console.log(JSON.stringify([libraryDateBoundary('2018-11-04'),libraryDateBoundary('2018-11-04',true)]));`],{env:{...process.env,TZ:'America/Sao_Paulo'},encoding:'utf8'});
 const [start,end]=JSON.parse(output);assert.equal(start,Date.UTC(2018,10,4,3));assert.equal(end,Date.UTC(2018,10,5,2));assert.equal(end-start,23*3600000);
});
test('library filters combine model, inclusive local dates, text/notes, favorites and stable sorting without mutation',async()=>{
 const {filterLibraryEntries,libraryDateBoundary}=await query;
 const start=new Date(2026,9,4).getTime(), next=new Date(2026,9,5).getTime();
 const entries=[entry('b','Model',start,'Beta','special show',true),entry('a','model',next-1,'Alpha'),entry('c','other',start),entry('d','model',next)];
 const before=JSON.stringify(entries);
 assert.equal(libraryDateBoundary('2026-10-04'),start);assert.equal(libraryDateBoundary('2026-10-04',true),next);
 assert.deepEqual(filterLibraryEntries(entries,{room:'MODEL',from:'2026-10-04',to:'2026-10-04'}).map(e=>e.id),['a','b']);
 assert.deepEqual(filterLibraryEntries(entries,{query:'special',favorites:true}).map(e=>e.id),['b']);
 assert.deepEqual(filterLibraryEntries(entries,{room:'model',sort:'title'}).map(e=>e.id),['a','b','d']);
 assert.deepEqual(filterLibraryEntries(entries,{room:'model',sort:'oldest'}).map(e=>e.id),['b','a','d']);
 assert.equal(filterLibraryEntries(entries,{sort:'favorites'})[0].id,'b');assert.equal(JSON.stringify(entries),before);
 assert.throws(()=>libraryDateBoundary('2026-02-30'));assert.throws(()=>filterLibraryEntries(entries,{from:'2026-10-05',to:'2026-10-04'}));
});
test('shared cursor holds accepted samples only inside covered intervals, preserving gap and end boundaries',async()=>{
 const {inspectAnalysisSample}=await chart;
 const s={times:[0,1000,1000,4000,9000],values:[10,20,30,40,50],breaks:[false,false,false,true,false],timestamps:[500,1500,1500,4500,9500]};
 assert.equal(inspectAnalysisSample(s,0).value,10);assert.equal(inspectAnalysisSample(s,500).kind,'held');
 assert.equal(inspectAnalysisSample(s,1000).value,30);assert.equal(inspectAnalysisSample(s,2000).kind,'gap');
 assert.equal(inspectAnalysisSample(s,4000).value,40);assert.equal(inspectAnalysisSample(s,8000).timestamp,4500);
 assert.equal(inspectAnalysisSample(s,9000).value,50);assert.equal(inspectAnalysisSample(s,9001).kind,'outside');assert.equal(inspectAnalysisSample(s,-1).kind,'outside');
 assert.equal(inspectAnalysisSample({times:[0],values:[8],breaks:[false],timestamps:[123]},1).kind,'outside');
});
test('zoom stays bounded, anchored and useful for zero/short ranges',async()=>{
 const {zoomAnalysisWindow}=await chart;
 assert.deepEqual(zoomAnalysisWindow(10000,0,10000,.5,5000),[2500,7500]);
 assert.deepEqual(zoomAnalysisWindow(10000,0,10000,.5,0),[0,5000]);
 assert.deepEqual(zoomAnalysisWindow(10000,2500,7500,2,5000),[0,10000]);
 assert.deepEqual(zoomAnalysisWindow(0,0,0,.5,0),[0,0]);assert.deepEqual(zoomAnalysisWindow(100,0,100,.5,0),[0,100]);
 assert.throws(()=>zoomAnalysisWindow(100,0,100,0,0));
});
test('analysis drawing reduction preserves extrema, order, gaps and clipped holds without changing inspection',async()=>{
 const {buildAnalysisPlot,inspectAnalysisSample}=await chart;
 const times=Array.from({length:10000},(_,i)=>i),values=times.map(i=>i%17),breaks=times.map(()=>false);
 values[4001]=100;values[4002]=0;breaks[4003]=true;
 const series={times,values,breaks,timestamps:times.map(t=>100000+t)},before=JSON.stringify(series);
 const {points,maximum}=buildAnalysisPlot(series,0,9999,100);
 assert.equal(maximum,100);assert(points.length<420);assert.equal(points[0].index,0);assert.equal(points.at(-1).index,9999);
 assert(points.some(p=>p.index===4001));assert(points.some(p=>p.index===4002));assert(points.find(p=>p.index===4003).move);
 for(let i=1;i<points.length;i++)assert(points[i].index>points[i-1].index);
 assert.equal(inspectAnalysisSample(series,4001).value,100);assert.equal(JSON.stringify(series),before);
 assert.deepEqual(buildAnalysisPlot({...series,values:Object.freeze(values.slice()),breaks:Object.freeze(breaks.slice())},0,9999,100),{points,maximum});
 const short={times:[0,0,10,30,40],values:[99,2,5,8,9],breaks:[false,false,false,true,false],timestamps:[0,0,10,30,40]};
 assert.equal(buildAnalysisPlot(short,0,40,100).maximum,99);
 assert.deepEqual(buildAnalysisPlot(short,2,5,100).points.map(p=>[p.time,p.value,p.move]),[[2,2,true],[5,2,false]]);
 assert.deepEqual(buildAnalysisPlot(short,12,20,100).points,[]);
 assert.deepEqual(buildAnalysisPlot(short,12,35,1).points.map(p=>[p.time,p.value,p.move]),[[30,8,true],[35,8,false]]);
 assert.deepEqual(buildAnalysisPlot(short,41,50,100).points,[]);
 const isolated={times:[0,1,2],values:[1,2,3],breaks:[false,true,true],timestamps:[0,1,2]};
 assert(buildAnalysisPlot(isolated,0,2,1).points.every(p=>p.move));
});
test('six-record comparison clips every recording to shared coverage independently and keeps full peaks separate',async()=>{
 const {compareRecordingSet}=await analysis;
 const archives=Array.from({length:6},(_,i)=>({room:'model'+i,session:{history:{timestamps:[0,1000,2000+i*1000],breaks:[false,false,i===1],total:[10+i,20+i,100+i],anonymous:[0,0,0],withTokens:[5,10,50]},roomTotalHigh:999,sessionHighs:{total:{value:999}}}}));
 const before=JSON.stringify(archives), shared=compareRecordingSet(archives,'room',20,true);
 assert.equal(shared.axisMs,2000);assert.equal(shared.summaries.length,6);assert.equal(shared.summaries[0].mean,15);
 assert.equal(shared.summaries[1].coveredMs,1000);assert.equal(shared.summaries[1].gapMs,1000);assert.equal(shared.summaries[1].peak,21);assert.equal(shared.summaries[1].sessionPeak,999);
 assert.equal(compareRecordingSet(archives,'room',20,false).axisMs,7000);assert.equal(JSON.stringify(archives),before);
 assert.throws(()=>compareRecordingSet([]));assert.equal(compareRecordingSet(Array.from({length:61},()=>archives[0])).summaries.length,61);
});


test('Sessions Book sorts models by matching session count and alphabetically without changing stored entries',async()=>{
 const {filterLibraryEntries}=await query;
 const entries=[entry('b1','beta',1000,'Zulu'),entry('a1','alpha',2000,'Zulu'),entry('b2','BETA',3000,'Alpha'),entry('a2','alpha',4000,'Alpha'),entry('c1','charlie',5000,'Solo'),entry('b3','beta',6000,'Middle')];
 const before=JSON.stringify(entries), ids=sort=>filterLibraryEntries(entries,{sort}).map(e=>e.id);
 assert.deepEqual(ids('mostSessions'),['b3','b2','b1','a2','a1','c1']);
 assert.deepEqual(ids('fewestSessions'),['c1','a2','a1','b3','b2','b1']);
 assert.deepEqual(ids('alphabetical'),['a2','a1','b3','b2','b1','c1']);
 assert.deepEqual(ids('newest'),['b3','c1','a2','b2','a1','b1']);
 assert.deepEqual(ids('oldest'),['b1','a1','b2','a2','c1','b3']);
 entries[0].modelFavorite=entries[2].modelFavorite=entries[5].modelFavorite=true;
 assert.deepEqual(ids('favorites'),['b3','b2','b1','c1','a2','a1']);
 entries[0].modelFavorite=entries[2].modelFavorite=entries[5].modelFavorite=false;
 const filtered=filterLibraryEntries(entries,{sort:'mostSessions',query:'Alpha'});
 assert.deepEqual(filtered.map(e=>e.id),['a2','a1','b2'],'filtered counts and alphabetical ties');
 assert.deepEqual(filterLibraryEntries(entries,{sort:'mostSessions',query:'Zulu'}).map(e=>e.id),['a1','b1'],'equal counts use model name');
 assert.deepEqual(filterLibraryEntries(entries,{sort:'mostSessions',room:'beta'}).map(e=>e.id),['b3','b2','b1']);
 assert.equal(JSON.stringify(entries),before);
});


test('large comparisons preserve independent statistics without a count cap', async () => {
 const {compareRecordingSet, MAX_COMPARE_RECORDINGS}=await analysis;
 const archives=Array.from({length:30},(_,i)=>({room:i%2?'Model':'model',session:{history:{timestamps:[1000,2000,3000],breaks:[false,false,i===10],total:[i,i+1,i+2],anonymous:[0,0,0],withTokens:[0,0,0]},roomTotalHigh:100,sessionHighs:{total:{value:100}}}}));
 assert.equal(MAX_COMPARE_RECORDINGS,Infinity);
 const firstSix=compareRecordingSet(archives.slice(0,6)), full=compareRecordingSet(archives);
 assert.equal(full.summaries.length,30); assert.deepEqual(full.summaries.slice(0,6),firstSix.summaries);
 assert.equal(full.summaries[10].coveredMs,1000);assert.equal(full.summaries[11].coveredMs,2000);
 assert.equal(compareRecordingSet([...archives,archives[0]]).summaries.length,31);
});

test('mixed-model comparisons have no additional count restriction',async()=>{
 const {comparisonRecordingLimit,compareRecordingSet,MIXED_MODEL_COMPARE_RECORDINGS}=await analysis;
 const make=room=>({room,session:{history:{timestamps:[0,1000],total:[10,20],anonymous:[0,0],withTokens:[5,10]},roomTotalHigh:20,sessionHighs:{}}});
 const same=Array.from({length:30},(_,i)=>make(i%2?'MODEL':'model')),mixed=same.slice(0,12);
 mixed[11]=make('other');
 const before=JSON.stringify([same,mixed]);
 assert.equal(MIXED_MODEL_COMPARE_RECORDINGS,Infinity);
 assert.equal(comparisonRecordingLimit([]),Infinity);assert.equal(comparisonRecordingLimit(same),Infinity);assert.equal(comparisonRecordingLimit(mixed),Infinity);
 assert.equal(compareRecordingSet(mixed).summaries.length,12);
 assert.deepEqual(compareRecordingSet(same).summaries.slice(0,11),compareRecordingSet(mixed).summaries.slice(0,11));
 assert.equal(compareRecordingSet([...mixed,make('model')]).summaries.length,13);
 assert.equal(compareRecordingSet([...same.slice(0,29),make('other')]).summaries.length,30);
 assert.equal(JSON.stringify([same,mixed]),before);
});


test('saved comparison history starts at 75% after the newest line and fades to 25% before the gray background',async()=>{
 const {savedComparisonOpacity,comparisonOpacity,COMPARISON_BACKGROUND_OPACITY}=await chart;
 const saved=Array.from({length:30},(_,i)=>savedComparisonOpacity(i));
 assert.equal(saved[0],1);assert.equal(saved[1],.75);assert.equal(saved[15],.5);assert.equal(saved.at(-1),.25);
 for(let i=1;i<saved.length;i++){assert(saved[i]<saved[i-1]);assert(saved[i]>.12);}
 for(let i=30;i<60;i++)assert.equal(savedComparisonOpacity(i),COMPARISON_BACKGROUND_OPACITY);
 const withOlderOngoing=Array.from({length:30},(_,rank)=>savedComparisonOpacity(rank,0));
 assert.equal(withOlderOngoing[0],.75);assert.equal(withOlderOngoing[29],.25);
 for(let i=1;i<withOlderOngoing.length;i++)assert(withOlderOngoing[i]<withOlderOngoing[i-1]);
 assert.equal(savedComparisonOpacity(30,0),.12);
 assert(Math.abs(comparisonOpacity(1)-(1-.75/29))<1e-12,'Live and Recent retain their existing curve');
 assert.equal(comparisonOpacity(29),.25);assert.equal(comparisonOpacity(30),.12);
});

test('comparison labels stay readable and source IDs remain usable past the alphabet',async()=>{
 const {comparisonLabel}=await chart;
 assert.deepEqual([0,11,25,26,27,29].map(comparisonLabel),['A','L','Z','AA','AB','AD']);
 assert.equal(new Set(Array.from({length:30},(_,i)=>comparisonLabel(i))).size,30);
});
