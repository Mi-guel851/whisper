const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), vm = require('node:vm');
const { DatabaseSync } = require('node:sqlite');
const ts = require('typescript');
const owner = '00000000-0000-0000-0000-000000000001', other = '00000000-0000-0000-0000-000000000002';
function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper-owned-')); const dbs=[];
  const sqlite={ openDatabaseAsync: async name => {
    const db = new DatabaseSync(path.join(root,name)); dbs.push(db);
    return { execAsync: async sql => db.exec(sql), runAsync: async (sql,params=[])=>db.prepare(sql).run(...params), getFirstAsync: async(sql,params=[])=>db.prepare(sql).get(...params), getAllAsync: async(sql,params=[])=>db.prepare(sql).all(...params), withTransactionAsync: async task=>{db.exec('BEGIN');try{await task();db.exec('COMMIT')}catch(e){db.exec('ROLLBACK');throw e}} };
  }};
  const kv=new Map();
  function load(file, missingSqlite=false, cache=new Map()) {
    file=path.resolve(__dirname,'..',file);if(cache.has(file))return cache.get(file).exports;
    const module={exports:{}};cache.set(file,module);
    const code=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText;
    const req=id=>{
      if(id==='expo-sqlite'){if(missingSqlite)throw Error('missing binary');return sqlite;}
      if(id==='./storage')return {kvGet:k=>kv.get(k)??null,kvGetAsync:async k=>kv.get(k)??null,kvSetAsync:async(k,v)=>kv.set(k,v),kvDeleteAsync:async k=>kv.delete(k),kvKeysAsync:async()=>[...kv.keys()]};
      if(id==='./net')return {isOnline:()=>false,isTransportError:()=>true,reportReachable(){},reportUnreachable(){}};
      if(id==='./errors')return {reportError(){}};
      if(id==='./uiWork')return {scheduleUiWork:task=>{task();return {cancel(){}}}};
      if(id.startsWith('.'))return load(path.relative(path.resolve(__dirname,'..'),path.resolve(path.dirname(file),id+'.ts')),missingSqlite,cache);
      return require(id);
    };
    vm.runInNewContext('(function(require,module,exports){'+code+'\n})',{console,setTimeout,clearTimeout,Map,Set,Date,Promise})(req,module,module.exports);return module.exports;
  }
  return {load,kv,close(){dbs.forEach(db=>db.close());fs.rmSync(root,{recursive:true,force:true})}};
}
const row = i => ({id:String(i).padStart(8,'0')+'-0000-0000-0000-000000000000',created_at:new Date(Date.UTC(2026,0,1,0,0,i)).toISOString(),message:'saved '+i,image_url:null,is_read:false});
test('account snapshots survive process restart and never cross account boundaries',async()=>{const f=fixture();try{let s=f.load('lib/privateSnapshotStore.ts');await s.writePrivateSnapshot(owner,'account:'+owner,'offline');assert.equal(await s.readPrivateSnapshot(other,'account:'+owner),null);s=f.load('lib/privateSnapshotStore.ts');assert.equal(await s.readPrivateSnapshot(owner,'account:'+owner),'offline');}finally{f.close()}});
test('SQL-looking input remains data and filenames reject unsafe owners',async()=>{const f=fixture();try{const s=f.load('lib/privateSnapshotStore.ts'),key="x'); DROP TABLE snapshots;--";await s.writePrivateSnapshot(owner,key,key);assert.equal(await s.readPrivateSnapshot(owner,key),key);await assert.rejects(s.writePrivateSnapshot('../escape','key','x'));await s.writePrivateSnapshot(owner,'literal%_one','one');await s.writePrivateSnapshot(owner,'literalABone','two');await s.dropPrivateSnapshotPrefix('literal%_');assert.equal(await s.readPrivateSnapshot(owner,'literal%_one'),null);assert.equal(await s.readPrivateSnapshot(owner,'literalABone'),'two');assert.equal(s.privateSnapshotOwner('transcript:old-conversation'),null);}finally{f.close()}});
test('whisper archive retains old pages, projects private rows, and clears confirmed deletions',async()=>{const f=fixture();try{let s=f.load('lib/privateSnapshotStore.ts');await s.archiveWhispers(owner,Array.from({length:450},(_,i)=>({...row(i),sender_id:'do-not-store'})));s=f.load('lib/privateSnapshotStore.ts');const recent=await s.readLatestWhispers(owner);assert.equal(recent.length,300);assert.equal(recent[0].id,row(449).id);assert.equal('sender_id' in recent[0],false);const older=await s.readOlderWhispers(owner,recent.at(-1));assert.equal(older.length,100);assert.equal(older[0].id,row(149).id);assert.equal((await s.readLatestWhispers(other)).length,0);await s.writePrivateSnapshot(owner,'activity:'+owner,'warm');await s.dropPrivateSnapshotPrefix('');assert.equal((await s.readLatestWhispers(owner)).length,300);await s.deleteArchivedWhispers(owner,[row(449).id]);assert.equal((await s.readLatestWhispers(owner))[0].id,row(448).id);await s.syncWhisperPage(owner,[row(448),row(446)]);assert.equal((await s.readLatestWhispers(owner)).some(x=>x.id===row(447).id),false);assert.equal((await s.readOlderWhispers(owner,row(150))).length,100);}finally{f.close()}});
test('page reconciliation preserves same-timestamp rows outside its cursor range',async()=>{const f=fixture();try{const s=f.load('lib/privateSnapshotStore.ts');const rows=[1,2,3,4].map(i=>({...row(i),created_at:row(1).created_at}));await s.archiveWhispers(owner,rows);await s.syncWhisperPage(owner,[rows[1],rows[2]]);assert.equal((await s.readLatestWhispers(owner)).length,4);}finally{f.close()}});
test('cold offline cache restores private SQLite snapshots with bounded warm whisper data',async()=>{const f=fixture();try{let c=f.load('lib/offlineCache.ts');await c.writeCache('activity:'+owner,{whispers:Array.from({length:500},(_,i)=>row(i)),alerts:[]});c=f.load('lib/offlineCache.ts');const result=await c.readCache('activity:'+owner);assert.equal(result.data.whispers.length,300);assert.equal(f.kv.has('whisper-cache:activity:'+owner),false);}finally{f.close()}});
test('missing native SQLite falls back without crashing bootstrap',async()=>{const f=fixture();try{const c=f.load('lib/offlineCache.ts',true);await c.writeCache('account:'+owner,{username:'saved'});assert.equal((await f.load('lib/offlineCache.ts',true).readCache('account:'+owner)).data.username,'saved');}finally{f.close()}});
test('owned transcript survives reopen and a second account cannot read it',async()=>{const f=fixture();try{let s=f.load('lib/messageStore.ts');await s.saveTranscript(owner,'conversation',[{id:'one',conversation_id:'conversation',sender_id:owner,content:'offline',created_at:row(1).created_at}]);s=f.load('lib/messageStore.ts');assert.equal((await s.loadTranscript(owner,'conversation'))[0].content,'offline');assert.equal(await s.loadTranscript(other,'conversation'),null);assert.equal(await s.loadTranscript(null,'conversation'),null);const core=f.load('lib/messageStoreCore.ts');assert.equal(core.ownsOfflineConversation(other,{id:'conversation',user_a:owner,user_b:owner},'conversation'),false);}finally{f.close()}});
