const test=require('node:test'),assert=require('node:assert/strict');
const modulePromise=import('../src/analysis-follow.js');
test('following replaces supplied display snapshots, freezes and catches up without changing inputs',async()=>{
 const {createAnalysisFollower}=await modulePromise,owner=createAnalysisFollower();
 const old=Object.freeze({sample:1}),next=Object.freeze({sample:2}),entry=Object.freeze({id:'a',archive:old});
 assert(owner.update('room:1','s1',[entry],next));assert.equal(owner.project([entry])[0].archive,next);assert.equal(entry.archive,old);
 assert.equal(owner.update('room:1','s1',[entry],next),false);
 owner.toggle(false);const latest=Object.freeze({sample:3});assert.equal(owner.update('room:1','s2',[entry],latest),false);
 assert.equal(owner.project([entry])[0].archive,next);owner.toggle(true);assert(owner.update('room:1','s2',[entry],latest));
 assert.equal(owner.project([entry])[0].archive,latest);
});
test('reset or another room expires a binding and cannot silently replace its frozen recording',async()=>{
 const {createAnalysisFollower}=await modulePromise,owner=createAnalysisFollower(),entry={id:'a',archive:{sample:1}};
 owner.update('room:1','1',[entry],entry.archive);assert.equal(owner.check('room:2'),false);assert(owner.expired);assert.equal(owner.enabled,false);
 owner.toggle(true);assert.equal(owner.update('room:2','2',[entry],{sample:2}),false);
 assert.equal(owner.project([entry])[0].archive,entry.archive);owner.reset();owner.toggle(true);assert(owner.update('room:2','2',[entry],{sample:2}));
});
const selectionModule=import('../src/analysis-selection.js');
const recording=(id,lineage=id,room='model',sessionStartedAt=42)=>({id,lineage,archive:{room,session:{sessionStartedAt}}});

test('only verified library lineage carries a frozen selection through Auto replacements',async()=>{
 const {createAnalysisFollower}=await modulePromise,owner=createAnalysisFollower();
 const {createAnalysisSelection}=await selectionModule,choices=createAnalysisSelection(),entry=recording('a','original');
 choices.reconcile([entry]);choices.summary.id='a';choices.compare.select(['a','other']);
 const shown={sample:2};owner.update('room:1','2',[entry],shown);owner.toggle(false);
 const replacement=recording('b','original'),aliases=choices.reconcile([replacement]);owner.reconcile(aliases);
 assert.deepEqual([...aliases],[['a','b']]);assert.equal(owner.project([replacement])[0].archive,shown);
 assert.equal(choices.summary.id,'b');assert.deepEqual(choices.compare.ids(),['b','other']);
 const imported=recording('c','new-import'),missing=choices.reconcile([imported]);owner.reconcile(missing);
 assert.equal(missing.size,0);assert.equal(owner.project([imported])[0].archive,imported.archive);
 owner.forget('b');assert.equal(owner.project([replacement])[0].archive,replacement.archive);
});

test('comparison pickers and filters are independent and checked continuations retain order and request export review',async()=>{
 const {createAnalysisSelection}=await selectionModule,choices=createAnalysisSelection();
 choices.summary.id='b';choices.summary.filters.query='only here';
 choices.compare.select(['a','b','c']);choices.compare.filters.room='other';
 assert.equal(choices.compare.filters.query,'');assert.equal(choices.summary.filters.room,'');
 for(const id of ['a','b','c'])choices.selected.add(id);
 choices.reconcile([recording('a'),recording('b'),recording('c')]);
 choices.reconcile([recording('a2','a'),recording('b'),recording('c2','c')]);
 choices.reconcile([recording('a3','a'),recording('b'),recording('c2','c')]);
 assert.equal(choices.summary.id,'b');assert.deepEqual(choices.compare.ids(),['a3','b','c2']);
 assert.deepEqual([...choices.selected],choices.compare.ids());assert.equal(choices.updatedCount(),2);
 choices.selected.delete('c2');assert.equal(choices.updatedCount(),1);
 choices.selected.clear();assert.equal(choices.updatedCount(),0);
});

test('ambiguous, unrelated and reimported records do not take over comparison slots',async()=>{
 const {createAnalysisSelection}=await selectionModule;
 const a=recording('a'),b=recording('b','a'),c=recording('c','a');
 for(const [before,after] of [
  [[a,b],[c]],[[a],[b,c]],[[a],[recording('b','a','unrelated')]],[[a],[recording('b','a','model',43)]],
  [[a],[recording('reimport')]],[[a],[{...b,addedAt:5}]],[[a],[]]
 ]){
  const choices=createAnalysisSelection();choices.summary.id='a';choices.selected.add('a');
  choices.reconcile(before);assert.equal(choices.reconcile(after).size,0);
  assert.equal(choices.summary.id,'a');assert.equal(choices.updatedCount(),0);
 }
 const conflicting=createAnalysisSelection();conflicting.reconcile([a]);
 assert.equal(conflicting.reconcile([b],(id,incoming)=>{assert.equal(id,'a');assert.equal(incoming,b.archive);return false;}).size,0);
});

test('surviving saved lines retain visibility after slot edits while transient sources and zoom reset safely',async()=>{
 const {restoreAnalysisChartState}=await selectionModule;
 const [a,b,c,current]=[{}, {}, {}, {}];
 const state={start:1,end:7,pinned:true,cursor:2,axisMode:'elapsed',axisMs:10,hidden:[0,2]};
 const saved={state,ids:['a','b','current'],archives:[a,b,current]};
 assert.deepEqual(restoreAnalysisChartState(saved,['b','a','current'],[b,a,current],'elapsed',10),{...state,hidden:[1,2]});
 const next=restoreAnalysisChartState(saved,['current','c','a'],[{},c,{}],'elapsed',15);
 assert.deepEqual(next.hidden,[2]);assert.equal(next.start,0);assert.equal(next.end,15);assert.equal(next.pinned,false);
 assert.equal(restoreAnalysisChartState(saved,['c','b'],[c,b],'elapsed',15),null);
});
