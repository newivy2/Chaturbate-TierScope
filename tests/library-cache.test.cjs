const test=require('node:test'),assert=require('node:assert/strict');
const {harness,source}=require('./helpers/harness.cjs');
const clean=value=>JSON.parse(JSON.stringify(value));
const extra=source.replace('downloadTrackingReport: downloadTrackingReport,',`__libraryCache:{createLibraryReader,readSessionLibrary,captureSessionFile,keepSessionInLibrary,renameLibrarySession,removeLibrarySession,createTierScopeBackup,restoreTierScopeBackup,LIBRARY_CACHE_MAX_BYTES,
 countValidations(){let calls=0;const validate=validateSessionFile;validateSessionFile=file=>{calls++;return validate(file);};return ()=>calls;}},downloadTrackingReport: downloadTrackingReport,`);
function fresh(){const h=harness(new Map(),extra);h.d=h.api.__libraryCache;h.t.initPanel();h.t.sample(2);h.advance(60000);h.t.sample(4);return h;}
function seed(h,id='one',room=id,title='Recording '+id){
 const archive=clean(h.d.captureSessionFile());archive.room=room;
 const raw=JSON.stringify({schemaVersion:1,addedAt:h.context.Date.now(),title,archive}),key='tierscope:library:v1:'+id;
 h.storage.set(key,raw);return {key,raw,archive};
}

test('one open Library reuses unchanged validated records, but returns isolated grouping containers',()=>{
 const h=fresh();seed(h);seed(h,'two');const calls=h.d.countValidations(),reader=h.d.createLibraryReader();
 const first=reader.read();assert.equal(calls(),2);const archive=first.entries[0].archive;
 assert(Object.isFrozen(archive));assert(Object.isFrozen(archive.session));assert(Object.isFrozen(archive.session.history.red));assert(Object.isFrozen(archive.session.sessionHighs.red));
 assert.throws(()=>archive.session.history.red.push(999),{name:'TypeError'});
 first.entries[0].title='wrong';first.entries[0].records.length=0;first.entries.length=0;
 const again=reader.read();assert.equal(calls(),2);assert.equal(again.entries.length,2);assert.notEqual(again.entries[0].title,'wrong');assert.equal(again.entries[0].records.length,1);
 assert.equal(again.entries[0].archive,archive);
 reader.clear();reader.read();assert.equal(calls(),4,'closing/clearing releases the cache');
 h.d.createLibraryReader().read();assert.equal(calls(),6,'a new Library starts fresh');
});

test('raw changes, deleted keys, missing values and unreadable values cannot reuse cached recordings',()=>{
 const h=fresh(),one=seed(h),two=seed(h,'two'),reader=h.d.createLibraryReader(),calls=h.d.countValidations();
 reader.read();assert.equal(calls(),2);
 h.storage.set(one.key,JSON.stringify({...JSON.parse(one.raw),title:'Changed elsewhere'}));
 assert.equal(reader.read().entries.find(e=>e.id==='one').title,'Changed elsewhere');assert.equal(calls(),3);
 h.storage.delete(two.key);assert.equal(reader.read().entries.length,1);
 h.storage.set(two.key,two.raw);reader.read();assert.equal(calls(),4,'reappearing key is validated anew');
 const get=h.context.GM_getValue;h.context.GM_getValue=(key,fallback)=>{if(key===one.key)throw Error('cannot read');return get(key,fallback);};
 const unavailable=reader.read();assert.deepEqual(clean(unavailable.unavailable),[one.key]);assert.equal(unavailable.entries.length,1);
 h.context.GM_getValue=get;reader.read();assert.equal(calls(),5);
 h.context.GM_getValue=(key,fallback)=>key===one.key?undefined:get(key,fallback);assert.equal(reader.read().entries.length,1);
 h.context.GM_getValue=get;reader.read();assert.equal(calls(),6);
 h.storage.set(one.key,'{bad');assert.deepEqual(clean(reader.read().damaged),[one.key]);
 h.storage.set(one.key,one.raw);reader.read();assert.equal(calls(),7);
 const list=h.context.GM_listValues;h.context.GM_listValues=()=>{throw Error('list failed');};assert.throws(()=>reader.read(),/list failed/);
 h.context.GM_listValues=list;reader.read();assert.equal(calls(),9,'failed listing discards all cached data');
});

test('cached reads preserve deduplication, fuller updates, titles, restore and capacity accounting',()=>{
 const h=fresh(),one=seed(h,'one','testroom','Keep this name'),reader=h.d.createLibraryReader();
 reader.read();h.storage.set('tierscope:library:v1:duplicate',one.raw);
 assert.deepEqual(clean(reader.read()),clean(h.d.readSessionLibrary()));assert.equal(reader.read().entries.length,1);
 h.advance(60000);h.t.sample(8);h.d.keepSessionInLibrary(h.d.captureSessionFile());
 const updated=reader.read();assert.equal(updated.entries.length,1);assert.equal(updated.entries[0].title,'Keep this name');assert.equal(updated.entries[0].archive.session.history.red.at(-1),8);
 h.d.renameLibrarySession(updated.entries[0].id,'Changed title');assert.equal(reader.read().entries[0].title,'Changed title');
 const backup=h.d.createTierScopeBackup();h.d.removeLibrarySession(reader.read().entries[0].id);assert.equal(reader.read().count,0);
 h.d.restoreTierScopeBackup(backup);assert.deepEqual(clean(reader.read()),clean(h.d.readSessionLibrary()));
 const live=h.t.state().history.red;assert.deepEqual(clean(live),[2,4,8]);
});

test('UTF-8 library size remains exact for non-ASCII titles, including surrogate replacement',()=>{
 const h=fresh();const entry=seed(h,'unicode','testroom','Café 日本 💗 \ud800');
 // Also exercise a literal lone surrogate in a string field ignored by validation.
 const raw=entry.raw.slice(0,-1)+',"extra":"\ud800"}';h.storage.set(entry.key,raw);
 const reader=h.d.createLibraryReader(),expected=new Blob([raw]).size;
 assert.equal(reader.read().bytes,expected);assert.equal(reader.read().bytes,expected);assert.equal(h.d.readSessionLibrary().bytes,expected);
 h.storage.set(entry.key,JSON.stringify({...JSON.parse(entry.raw),title:'短い'}));
 assert.equal(reader.read().bytes,new Blob([h.storage.get(entry.key)]).size);
});

test('the reader bounds cached records without hiding an over-capacity library',()=>{
 const h=fresh(),entry=seed(h);for(let i=1;i<=500;i++)h.storage.set('tierscope:library:v1:extra'+i,JSON.stringify({...JSON.parse(entry.raw),archive:{...entry.archive,room:'extra'+i}}));
 const calls=h.d.countValidations(),reader=h.d.createLibraryReader();assert.equal(reader.read().count,501);assert.equal(calls(),501);
 assert.equal(reader.read().count,501);assert.equal(calls(),502,'only 500 records can be retained in the cache');
});

test('the open Library caches up to 2,000 recordings and discards them all on clear',()=>{
 const h=fresh(), entry=seed(h), calls=h.d.countValidations();
 for(let i=1;i<=2000;i++)h.storage.set('tierscope:library:v1:r'+i,entry.raw.replace('"room":"one"','"room":"r'+i+'"'));
 const reader=h.d.createLibraryReader({forView:true});
 assert.equal(reader.read().count,2001);assert.equal(calls(),2001);
 assert.equal(reader.read().count,2001);assert.equal(calls(),2002,'one recording exceeds the count limit');
 reader.clear();assert.equal(reader.read().count,2001);assert.equal(calls(),4003);
});

test('oversized raw records are readable but cannot consume the entire cache budget',()=>{
 const h=fresh(),entry=seed(h),reader=h.d.createLibraryReader();
 h.storage.set('tierscope:library:v1:oversized',JSON.stringify({...JSON.parse(entry.raw),padding:'x'.repeat(h.d.LIBRARY_CACHE_MAX_BYTES),archive:{...entry.archive,room:'huge'}}));
 const calls=h.d.countValidations();assert.equal(reader.read().count,2);assert.equal(calls(),2);
 assert.equal(reader.read().count,2);assert.equal(calls(),3,'oversized record is not retained');
 const view=h.d.createLibraryReader({forView:true});
 assert.equal(view.read().count,2);assert.equal(view.read().count,2);assert.equal(calls(),6,'the view still honors the byte limit');
});

test('Last 24h refreshes validate only changed or newly relevant records beyond the Library cache', () => {
 const h = fresh(), reader = h.d.createLibraryReader(), one = seed(h);
 const day = 86400000, at = h.context.Date.now(), calls = h.d.countValidations();
 for (let i = 1; i <= 500; i++) {
  const record = JSON.parse(one.raw);
  record.archive.room = 'model_' + i;
  h.storage.set('tierscope:library:v1:extra' + i, JSON.stringify(record));
 }
 assert.equal(reader.readRecent(at + day + 1, day).entries.length, 0);
 assert.equal(calls(), 501);
 for (let i = 1; i <= 5; i++) {
  assert.equal(reader.readRecent(at + day + 1 + i * 10000, day).entries.length, 0);
 }
 assert.equal(calls(), 501, 'unchanged expired sessions are not decoded again');
 const rewound = reader.readRecent(at + day, day);
 assert.equal(rewound.entries.length, 501, 'the cutoff is inclusive even after a clock correction');
 const first = rewound.entries[0];
 assert(Object.isFrozen(first.archive.session.history.total));
 assert.equal(reader.readRecent(at, day).entries[0].archive, first.archive);
 assert.equal(calls(), 1002);
 h.storage.set(one.key, JSON.stringify({...JSON.parse(one.raw), title:'Renamed'}));
 assert.equal(reader.readRecent(at, day).entries.find(e => e.id === 'one').title, 'Renamed');
 assert.equal(calls(), 1003, 'only the changed value was validated');
 reader.clear();
 assert.equal(reader.readRecent(at, day).entries.length, 501);
 assert.equal(calls(), 1504);
});

test('a partial Last 24h read retains only the failing source and continues accepting additions and deletions', () => {
 const h = fresh(), first = seed(h), second = seed(h, 'two'), reader = h.d.createLibraryReader();
 const read = () => reader.readRecent(h.context.Date.now(), 86400000);
 const initial = read(), original = initial.entries.find(entry => entry.id === 'one');
 const get = h.context.GM_getValue;
 h.context.GM_getValue = (key, fallback) => {
  if (key === first.key) throw Error('unavailable');
  return get(key, fallback);
 };
 h.storage.delete(second.key);
 seed(h, 'three');
 const partial = read();
 assert.equal(partial.errors, 1);
 assert.equal(partial.retained, 1);
 assert.equal(partial.entries.length, 2);
 assert.equal(partial.entries.find(entry => entry.id === 'one').archive, original.archive);
 assert(partial.entries.some(entry => entry.id === 'three'));
 assert.equal(reader.read().entries.length, 1, 'the editable Library never substitutes a previous value');
 h.context.GM_getValue = get;
 h.storage.set(first.key, '{bad');
 assert.equal(read().retained, 1);
 h.storage.delete(first.key);
 const recovered = read();
 assert.equal(recovered.errors, 0);
 assert.equal(recovered.entries.length, 1);
 assert.equal(recovered.entries[0].id, 'three');
});

test('Last 24h groups compatible copies before filtering and rechecks future timestamps', () => {
 const h = fresh(), first = seed(h), reader = h.d.createLibraryReader();
 h.storage.set('tierscope:library:v1:copy', first.raw);
 const now = h.context.Date.now(), day = 86400000;
 assert.equal(reader.readRecent(now - day, day).entries.length, 0);
 const [entry] = reader.readRecent(now, day).entries;
 assert.equal(entry.records.length, 2);
 h.storage.delete(first.key);
 assert.equal(reader.readRecent(now, day).entries[0].id, 'copy');
});
