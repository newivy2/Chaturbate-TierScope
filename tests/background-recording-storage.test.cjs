const test=require('node:test'),assert=require('node:assert/strict');
async function fixture(){
 const {createBackgroundRecordingStore,BACKGROUND_RECORDING_PREFIX:prefix,BACKGROUND_RECORDING_TTL_MS:ttl}=await import('../src/background-recording-storage.js');
 let at=Date.UTC(2026,10,16,12),minimum=3,favorite={favorite:false,autoKeep:false};
 const records=new Map(),kept=[],effects={now:()=>at,get:(key,fallback)=>records.has(key)?records.get(key):fallback,
  set:(key,value)=>records.set(key,value),remove:key=>records.delete(key),list:()=>[...records.keys()],
  validateArchive:archive=>{if(!archive||archive.invalid)throw Error('Invalid archive');return JSON.parse(JSON.stringify(archive));},
  favorite:()=>({...favorite}),minimumMinutes:()=>minimum,keep:archive=>{kept.push(archive);return {added:kept.length===1,updated:kept.length>1,id:'library-entry'};}};
 const store=createBackgroundRecordingStore(effects);
 function payload(room='testroom',duration=180000){const start=at-duration,times=duration?[start,at]:[at],sessionId='background@'+start;
  const archive={room,session:{sessionStartedAt:start,history:{timestamps:times,breaks:times.map(()=>false),total:times.map(()=>10),anonymous:times.map(()=>5)}}};
  const source={version:1,id:'background-test:'+room+':'+sessionId,publisherId:'background-test',room,roomEpoch:'background',sessionId,sessionStartedAt:start,
   kind:'background',status:'tracking',lastSeenAt:at,sampleAt:at,sampleCount:times.length,revision:'1',recordKey:null,recordSavedAt:null};
  const state={room,active:true,status:'tracking',message:'Tracking',sampleCount:times.length,sampleAt:at,nextAt:at+60000};
  return {archive,source,state};}
 return {store,payload,records,effects,kept,prefix,ttl,reopen:()=>createBackgroundRecordingStore(effects),advance:ms=>at+=ms,minimum:n=>minimum=n,favorite:value=>favorite=value};
}

test('aggregate recovery persists three hours without keeping nonfavorite sessions',async()=>{
 const f=await fixture(),p=f.payload();p.source.users=['private-viewer'];p.state.extra='discard';
 assert.equal(f.store.save('testroom',p).saved,true);assert.equal(f.kept.length,0);
 const read=f.store.read('TESTROOM');assert.equal(read.room,'testroom');assert.equal(read.source.users,undefined);assert.equal(read.state.extra,undefined);
 assert(Object.isFrozen(read.archive.session.history.timestamps));
 f.advance(f.ttl);assert(f.store.read('testroom'),'exact recovery boundary remains readable');
 f.advance(1);assert.equal(f.store.read('testroom'),null);assert.equal(f.records.size,1,'ordinary reads preserve originals');
 assert.equal(f.store.cleanupExpired().cleared,1);assert.equal(f.records.size,0);
});

test('favorite automatic keeping respects consent and minimum covered samples, including gaps',async()=>{
 const f=await fixture();f.favorite({favorite:true,autoKeep:false});
 f.store.save('testroom',f.payload());assert.equal(f.kept.length,0,'a star alone is not auto-keep consent');
 f.favorite({favorite:true,autoKeep:true});let p=f.payload('testroom',60000);
 assert.equal(f.store.save('testroom',p).library.waiting,true);assert.equal(f.kept.length,0);
 f.advance(60000);p=f.payload('testroom',180000);p.archive.session.history.breaks[1]=true;
 assert.equal(f.store.save('testroom',p).library.waiting,true,'a recording gap does not qualify');
 p.archive.session.history.breaks[1]=false;
 assert.equal(f.store.save('testroom',p).library.saved,true);assert.equal(f.kept.length,1);
 assert.equal(f.store.save('testroom',p).library.saved,true);assert.equal(f.kept.length,1,'unchanged favorite checkpoint is not rewritten');
 f.minimum(5);assert.equal(f.store.save('testroom',p).library.waiting,true,'fresh saved duration setting controls every attempt');
 f.minimum(0);f.advance(60000);p=f.payload('otherroom',0);assert.equal(f.store.save('otherroom',p).library.saved,true);
});

test('a fuller favorite recording updates through the Library writer and remains kept after recovery expiry',async()=>{
 const f=await fixture();f.favorite({favorite:true,autoKeep:true});const p=f.payload();
 const first=f.store.save('testroom',p);assert.equal(first.library.id,'library-entry');
 f.advance(60000);p.archive.session.history.timestamps.push(p.source.sampleAt+60000);
 p.archive.session.history.breaks.push(false);p.archive.session.history.total.push(12);p.archive.session.history.anonymous.push(6);
 p.source.sampleAt+=60000;p.source.lastSeenAt=p.source.sampleAt;p.source.sampleCount++;p.source.revision='2';
 p.state.sampleAt=p.source.sampleAt;p.state.sampleCount=p.source.sampleCount;p.state.nextAt=p.source.sampleAt+60000;
 const updated=f.store.save('testroom',p);assert.equal(updated.library.id,first.library.id);assert.equal(updated.library.updated,true);
 assert.equal(f.kept.length,2);assert.equal(f.kept[0].session.sessionStartedAt,f.kept[1].session.sessionStartedAt);
 f.advance(f.ttl+1);assert.equal(f.store.cleanupExpired().cleared,1);assert.equal(f.kept.length,2,'recovery cleanup never removes kept Library recordings');
});

test('recovery and favorite Library writes fail independently and never remove accepted data',async()=>{
 const f=await fixture(),p=f.payload();f.favorite({favorite:true,autoKeep:true});
 f.effects.set=()=>{throw Error('Recovery quota');};
 const recoveryFailed=f.store.save('testroom',p);assert.equal(recoveryFailed.saved,false);assert.match(recoveryFailed.error,/quota/);
 assert.equal(recoveryFailed.library.saved,true);assert.equal(f.kept.length,1);
 f.effects.set=(key,value)=>f.records.set(key,value);f.effects.keep=()=>{throw Error('Library full');};
 f.advance(60000);const next=f.payload();next.source.revision='2';
 const libraryFailed=f.store.save('testroom',next);assert.equal(libraryFailed.saved,true);assert.equal(libraryFailed.library.saved,false);
 assert.match(libraryFailed.library.error,/Library full/);assert.equal(f.store.read('testroom').source.revision,'2');
 assert.equal(p.archive.session.history.timestamps.length,2,'input live arrays stay intact');
});

test('favorite keep retries after a stopped recording or reload without extending recovery lifetime',async()=>{
 const f=await fixture();f.favorite({favorite:true,autoKeep:true});const p=f.payload();p.state.active=false;p.state.status='stopped';
 p.state.stoppedReason='manual';p.state.nextAt=null;p.source.status='stopped';
 const writer=f.effects.keep;f.effects.keep=()=>{throw Error('Library full');};
 const saved=f.store.save('testroom',p);assert.equal(saved.saved,true);assert.match(saved.library.error,/Library full/);
 const raw=f.records.get(f.prefix+'testroom'),savedAt=f.store.read('testroom').savedAt;
 f.advance(60000);assert.match(f.store.retryFavorite('testroom').error,/Library full/);
 assert.equal(f.records.get(f.prefix+'testroom'),raw);
 f.effects.keep=writer;const reopened=f.reopen(),retry=reopened.retryFavorite('testroom');
 assert.equal(retry.saved,true);assert.equal(f.kept.length,1);assert.equal(reopened.read('testroom').savedAt,savedAt);
 assert.equal(reopened.retryFavorite('testroom').saved,true);assert.equal(f.kept.length,1,'successful unchanged retries are cached');
 f.advance(f.ttl);assert.equal(reopened.read('testroom'),null);
 assert.match(reopened.retryFavorite('testroom').error,/No recent/);assert.equal(f.records.get(f.prefix+'testroom'),raw);
 assert.equal(f.kept.length,1,'expiry of recovery does not remove the kept favorite');
});

test('favorite-only retries reread consent and minimum coverage without any recovery write',async()=>{
 const f=await fixture(),p=f.payload();assert(f.store.save('testroom',p).saved);
 const raw=f.records.get(f.prefix+'testroom');f.favorite({favorite:true,autoKeep:false});
 assert.equal(f.store.retryFavorite('testroom').saved,false);assert.equal(f.kept.length,0);
 f.favorite({favorite:true,autoKeep:true});f.minimum(5);
 assert.equal(f.store.retryFavorite('testroom').waiting,true);assert.equal(f.kept.length,0);
 f.minimum(3);assert.equal(f.store.retryFavorite('testroom').saved,true);assert.equal(f.kept.length,1);
 assert.equal(f.records.get(f.prefix+'testroom'),raw);
});

test('corrupt or newer recovery records are not overwritten; malformed identity cannot be stored',async()=>{
 const f=await fixture(),key=f.prefix+'testroom',p=f.payload();f.records.set(key,'corrupt');
 assert.throws(()=>f.store.read('testroom'));assert.equal(f.store.save('testroom',p).saved,false);assert.equal(f.records.get(key),'corrupt');
 f.records.delete(key);assert.equal(f.store.save('testroom',p).saved,true);const before=f.records.get(key);
 const invalid=JSON.parse(JSON.stringify(p));invalid.source.room='otherroom';
 assert.equal(f.store.save('testroom',invalid).saved,false);assert.equal(f.records.get(key),before);
 const old=JSON.parse(JSON.stringify(p));old.archive.session.sessionStartedAt-=60000;
 old.source.sessionStartedAt=old.archive.session.sessionStartedAt;old.source.sessionId='background@'+old.source.sessionStartedAt;
 old.source.id=old.source.publisherId+':testroom:'+old.source.sessionId;
 const result=f.store.save('testroom',old);assert.equal(result.saved,false);assert.match(result.error,/newer/);assert.equal(f.records.get(key),before);
});

test('verification failures retain another writer and do not roll back a read that never wrote',async()=>{
 const f=await fixture(),key=f.prefix+'testroom',p=f.payload();f.effects.set=(key,value)=>f.records.set(key,'another-writer');
 assert.equal(f.store.save('testroom',p).saved,false);assert.equal(f.records.get(key),'another-writer');
 f.records.delete(key);f.effects.set=()=>{};assert.equal(f.store.save('testroom',p).saved,false);assert.equal(f.records.size,0);
 f.effects.set=(key,value)=>f.records.set(key,value);assert.equal(f.store.save('testroom',p).saved,true);const before=f.records.get(key);
 let reads=0;f.effects.get=(key,fallback)=>{if(++reads===1)throw Error('Read failed');return f.records.has(key)?f.records.get(key):fallback;};
 assert.equal(f.store.save('testroom',p).saved,false);assert.equal(f.records.get(key),before);
});

test('discovery skips bad records and cleanup rechecks concurrent changes',async()=>{
 const f=await fixture();assert(f.store.save('testroom',f.payload()).saved);assert(f.store.save('otherroom',f.payload('otherroom')).saved);
 f.records.set(f.prefix+'badroom','broken');assert.equal(f.store.readAll().length,2);
 f.advance(f.ttl+1);let reads=0;const get=f.effects.get;
 f.effects.get=(key,fallback)=>{const value=get(key,fallback);if(key===f.prefix+'testroom'&&++reads===2){f.records.set(key,'concurrent-change');return 'concurrent-change';}return value;};
 const result=f.store.cleanupExpired();assert.equal(result.changed,1);assert.equal(result.cleared,1);assert.equal(result.damaged,1);
 assert.equal(f.records.get(f.prefix+'testroom'),'concurrent-change');assert.equal(f.records.get(f.prefix+'badroom'),'broken');
});

test('deleting a stopped Auto session stays effective across tabs until another sample is accepted',async()=>{
 const f=await fixture(),p=f.payload();f.favorite({favorite:true,autoKeep:true});
 p.state.active=false;p.state.status='stopped';p.state.stoppedReason='manual';p.state.nextAt=null;p.source.status='stopped';
 assert.equal(f.store.save('testroom',p).library.saved,true);
 f.kept.length=0; // Remove the Library entry, retaining temporary recovery.
 const next=f.reopen();assert.equal(next.retryFavorite('testroom').error,'');
 assert.equal(f.kept.length,0);
 p.state.active=true;p.state.status=p.source.status='waiting';p.state.stoppedReason=null;p.source.revision='2';
 assert.equal(next.save('testroom',p).saved,true);assert.equal(f.kept.length,0,'an ownership change alone cannot re-create a recording');
 f.advance(60000);p.source.sampleAt+=60000;p.source.lastSeenAt=p.state.sampleAt=p.source.sampleAt;
 p.source.revision='3';p.state.sampleCount=++p.source.sampleCount;
 const h=p.archive.session.history;h.timestamps.push(p.source.sampleAt);h.total.push(12);h.anonymous.push(4);h.breaks.push(true);
 assert.equal(next.save('testroom',p).library.saved,true);assert.equal(f.kept.length,1,'a genuinely new sample qualifies');
 f.advance(f.ttl+1);assert.equal(next.cleanupExpired().cleared,1);assert.equal(f.records.size,0,'success marker expires with recovery');
});

test('a failed Auto marker write retries only the marker, without rewriting the Library',async()=>{
 const f=await fixture(),p=f.payload(),write=f.effects.set;f.favorite({favorite:true,autoKeep:true});
 f.effects.set=(key,value)=>{if(key.startsWith(f.prefix))write(key,value);};
 const result=f.store.save('testroom',p);
 assert(result.saved&&result.library.saved);assert.match(result.library.error,/verified/);assert.equal(f.kept.length,1);
 f.effects.set=write;
 assert.equal(f.store.retryFavorite('testroom').error,'');
 assert.equal(f.reopen().retryFavorite('testroom').error,'');
 assert.equal(f.kept.length,1);
});

test('repeated discovery reads each nonfavorite once, reuses unchanged validated histories and evicts failures',async()=>{
 const f=await fixture(),key=f.prefix+'testroom';f.store.save('testroom',f.payload());
 let reads=0,validations=0;const get=f.effects.get,validate=f.effects.validateArchive;
 f.effects.get=(k,d)=>{if(k===key)reads++;return get(k,d);};
 f.effects.validateArchive=a=>{validations++;return validate(a);};
 const [first]=f.store.cleanupExpired().records;assert(first);
 assert.equal(f.store.retryFavorite('testroom',first).saved,false);
 const [next]=f.store.readAll();assert.equal(next,first);f.store.retryFavorite('testroom',next);
 assert.equal(reads,2);assert.equal(validations,1);assert(Object.isFrozen(first.archive));
 f.effects.get=()=>{throw Error('Transient read failure');};
 assert.deepEqual(f.store.readAll(),[]);
 f.effects.get=get;assert.notEqual(f.store.readAll()[0],first);assert.equal(validations,2);
 const raw=f.records.get(key);f.records.set(key,'corrupt');
 assert.deepEqual(f.store.readAll(),[]);assert.equal(f.records.get(key),'corrupt');
 f.records.set(key,raw);assert.equal(f.store.readAll().length,1);
 f.advance(-6000);assert.equal(f.store.readAll().length,0,'revalidate future timestamps after clock rollback');
});

test('pending Auto writes recheck a stale discovery result, expiry and consent before saving',async()=>{
 const f=await fixture(),room='testroom',key=f.prefix+room;f.store.save(room,f.payload());
 const [older]=f.store.readAll();f.advance(60000);f.store.save(room,f.payload());
 f.favorite({favorite:true,autoKeep:true});
 const get=f.effects.get;
 f.effects.get=(k,d)=>{if(k===key)f.favorite({favorite:true,autoKeep:false});return get(k,d);};
 assert.equal(f.store.retryFavorite(room,older).saved,false);assert.equal(f.kept.length,0,'revoked consent stops the retry');
 f.effects.get=get;f.favorite({favorite:true,autoKeep:true});
 assert.equal(f.store.retryFavorite(room,older).saved,true);assert.equal(f.kept.length,1);
 assert.equal(f.kept[0].session.sessionStartedAt,older.archive.session.sessionStartedAt+60000,'newer recording wins');
 f.advance(f.ttl+1);assert.match(f.store.retryFavorite(room,older).error,/No recent/);
});

test('unreadable or changing keep markers stop Auto before a Library write and never overwrite another tab',async()=>{
 const f=await fixture(),room='testroom',key='tierscope:background-kept:v1:'+room;
 f.store.save(room,f.payload());f.favorite({favorite:true,autoKeep:true});
 const get=f.effects.get;
 f.effects.get=(k,d)=>{if(k===key)throw Error('Temporary read failure');return get(k,d);};
 assert.match(f.reopen().retryFavorite(room).error,/Temporary read failure/);
 f.effects.get=get;f.records.set(key,'corrupt marker');
 assert.match(f.reopen().retryFavorite(room).error,/Invalid background keep marker/);
 assert.equal(f.records.get(key),'corrupt marker');f.records.delete(key);
 let reads=0;f.effects.get=(k,d)=>{if(k===key&&++reads===2)f.records.set(k,'other writer');return get(k,d);};
 assert.match(f.reopen().retryFavorite(room).error,/changed in another tab/);
 assert.equal(f.records.get(key),'other writer');assert.equal(f.kept.length,0);
});
