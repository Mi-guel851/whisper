const { test }=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript');
const root=path.resolve(__dirname,'..'),read=p=>fs.readFileSync(path.join(root,p),'utf8');
function compile(source,context={},imports={}){
 const module={exports:{}};const code=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
 vm.runInNewContext(`(function(require,module,exports){${code}\n})`,{console,URL,Blob,File,AbortController,setTimeout,clearTimeout,Error,...context})(id=>{if(id in imports)return imports[id];throw Error('Unexpected import '+id);},module,module.exports);return module.exports;
}
function declaration(file,name){const source=read(file),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let result;function visit(node){if((ts.isFunctionDeclaration(node)||ts.isVariableDeclaration(node))&&node.name?.getText(ast)===name)result=ts.isFunctionDeclaration(node)?node.getText(ast):`const ${node.getText(ast)};`;ts.forEachChild(node,visit);}visit(ast);assert.ok(result,name);return result;}
const {createRemovalLedger,subtreeIds}=compile(read('shared/optimisticRemoval.ts'));
const {withOperationDeadline}=compile(read('shared/operationDeadline.ts'));
const policy=compile(read('shared/feedImagePolicy.ts'));
const flush=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return{promise,resolve,reject};};
test('pending deletion filters stale reads, rejects duplicate taps and restores only removed rows',()=>{
 const ledger=createRemovalLedger(),before=[{id:'a',body:'old a'},{id:'b'},{id:'c'}];
 assert.equal(ledger.begin('b',before),true);assert.equal(ledger.begin('b',before),false);
 assert.deepEqual(Array.from(ledger.filter([...before]),r=>r.id),['a','c']);
 const newer=[{id:'new'},{id:'a',body:'edited a'},{id:'c'}];
 const restored=ledger.rollback('b',newer);
 assert.deepEqual(Array.from(restored,r=>r.id),['new','a','b','c']);assert.equal(restored[1].body,'edited a');
});
test('server-confirmed deletion cannot be rolled back by a late request failure',()=>{
 const ledger=createRemovalLedger(),before=[{id:'a'},{id:'b'}];ledger.begin('a',before);ledger.remote('a');
 assert.deepEqual(Array.from(ledger.rollback('a',ledger.filter(before)),r=>r.id),['b']);
 assert.deepEqual(Array.from(ledger.filter(before),r=>r.id),['b']);
});
test('deletion journal stays bounded over a long session and cascade removal includes descendants',()=>{
 const ledger=createRemovalLedger(32);
 for(let i=0;i<10000;i++){const row={id:String(i)};ledger.begin(row.id,[row]);ledger.confirm(row.id);}
 assert.equal(ledger.size,32);
 const rows=[{id:'root'},{id:'child',parent_post_id:'root'},{id:'grandchild',parent_post_id:'child'},{id:'other'}];
 assert.deepEqual(Array.from(subtreeIds(rows,'root')),['root','child','grandchild']);
});
test('background operations abort on deadline and resolve normally without lingering timers',async()=>{
 let signal;await assert.rejects(withOperationDeadline(s=>{signal=s;return new Promise(()=>{});},5),/timed out/);assert.equal(signal.aborted,true);
 assert.equal(await withOperationDeadline(async()=>42,1000),42);
});
function rowsHarness(rows){const ledger=createRemovalLedger();const ref={current:rows};const context={removals:ledger,currentRemovalScope:{current:ledger},messagesRef:ref,postsRef:ref,setMessages(action){ref.current=ledger.filter(typeof action==='function'?action(ref.current):action);},setPosts(action){ref.current=ledger.filter(typeof action==='function'?action(ref.current):action);},showToast(){},withOperationDeadline,subtreeIds};return{context,ref,ledger};}
test('web DM leaves immediately before session lookup; refusal restores without losing a new message',async()=>{
 const auth=deferred(),h=rowsHarness([{id:'a'},{id:'b'}]);
 const context={...h.context,setDeleteConfirm(){},supabase:{auth:{getSession:()=>auth.promise}},fetch:async()=>({ok:false,status:403})};
 const remove=compile(declaration('app/chat/[conversationId]/page.tsx','deleteMessage')+'\nmodule.exports=deleteMessage;',context);
 const work=remove({id:'a'});assert.deepEqual(Array.from(h.ref.current,r=>r.id),['b']);
 h.context.setMessages(current=>[...current,{id:'new'}]);auth.resolve({data:{session:{access_token:'test'}}});await work;
 assert.deepEqual(Array.from(h.ref.current,r=>r.id),['a','b','new']);
});
test('late web DM failure cannot restore an old conversation into a newly opened chat',async()=>{
 const auth=deferred(),h=rowsHarness([{id:'a'}]);const context={...h.context,setDeleteConfirm(){},supabase:{auth:{getSession:()=>auth.promise}}};
 const remove=compile(declaration('app/chat/[conversationId]/page.tsx','deleteMessage')+'\nmodule.exports=deleteMessage;',context);
 const work=remove({id:'a'});context.currentRemovalScope.current=createRemovalLedger();h.ref.current=[{id:'new-chat'}];auth.resolve({data:{session:null}});await work;
 assert.deepEqual(Array.from(h.ref.current,r=>r.id),['new-chat']);
});
test('web feed deletes a loaded subtree before confirmation and restores it on rejection',async()=>{
 const request=deferred(),h=rowsHarness([{id:'root'},{id:'child',parent_post_id:'root'},{id:'other'}]);
 const context={...h.context,deletingPosts:{current:new Set()},setDeleteTarget(){},setRootOrder(){},supabase:{rpc:()=>({abortSignal:()=>request.promise})}};
 const remove=compile(declaration('app/public-feed/FeedClient.tsx','deletePost')+'\nmodule.exports=deletePost;',context);
 const work=remove('root');assert.deepEqual(Array.from(h.ref.current,r=>r.id),['other']);await flush();request.resolve({error:{message:'forbidden'},data:null});await work;
 assert.deepEqual(Array.from(h.ref.current,r=>r.id),['root','child','other']);
});
test('native profile hides the row before a pending RPC and accepts already-deleted confirmation',async()=>{
 const request=deferred(),h=rowsHarness([{id:'a'},{id:'b'}]);
 const context={...h.context,deleteTarget:{id:'a'},profileScope:'own',profileScopeRef:{current:'own'},setDeleteTarget(){},setDeleting(){},setPins(){},setStats(){},loadStats:async()=>{},supabase:{rpc:()=>({abortSignal:()=>request.promise})}};
 const remove=compile(declaration('whisper-native/screens/profile/ProfileScreen.tsx','removePost')+'\nmodule.exports=removePost;',context);
 const work=remove();assert.deepEqual(Array.from(h.ref.current,r=>r.id),['b']);await flush();request.resolve({error:null,data:{success:false,error:'not_found'}});await work;
 assert.deepEqual(Array.from(h.ref.current,r=>r.id),['b']);assert.equal(h.ledger.size,1);
});
function imageHarness(sizes){let released=0,encodes=0;const canvases=[];
 const mod=compile(read('lib/imagePreview.ts'),{
  createImageBitmap:async()=>({width:5000,height:3000,close(){released++;}}),
  document:{createElement(){const canvas={width:0,height:0,getContext:()=>({drawImage(){},fillRect(){}}),toDataURL:()=> 'data:image/jpeg;base64,AAAA',toBlob(cb){cb(new Blob([new Uint8Array(sizes[Math.min(encodes++,sizes.length-1)])],{type:'image/jpeg'}));}};canvases.push(canvas);return canvas;}},
 },{'@/shared/feedImagePolicy':policy});
 return{mod,canvases,released:()=>released,encodes:()=>encodes};
}
test('static feed photos fit the shared byte/pixel budget and free preview/encoding surfaces',async()=>{
 const h=imageHarness([policy.FEED_IMAGE_MAX_BYTES+1,200000]);const result=await h.mod.prepareFeedImage(new File(['photo'],'photo.jpg',{type:'image/jpeg'}));
 assert.ok(result.upload.size<=policy.FEED_IMAGE_MAX_BYTES);assert.equal(result.width,1280);assert.equal(result.height,768);assert.equal(h.encodes(),2);assert.equal(h.released(),1);assert.ok(h.canvases.every(c=>c.width===0&&c.height===0));
 assert.deepEqual({...policy.fitImage(200,100,1280)},{width:200,height:100});
});
test('uncompressible photos fail closed after bounded attempts and release their decoder',async()=>{
 const h=imageHarness([policy.FEED_IMAGE_MAX_BYTES+1]);await assert.rejects(h.mod.prepareFeedImage(new File(['photo'],'photo.jpg',{type:'image/jpeg'})),/reduce this photo safely/);assert.equal(h.encodes(),4);assert.equal(h.released(),1);assert.ok(h.canvases.every(c=>c.width===0));
});
test('profile thumbnails use a bounded variant without inventing URLs for unknown sources',()=>{
 const {feedPhotoThumbnailUrl}=compile(read('lib/feedPhotoVariants.ts'));
 const original='https://res.cloudinary.com/whisper/image/upload/v123/whisper/feed-photos/a/photo.jpg';
 assert.match(feedPhotoThumbnailUrl(original,'grid'),/w_320,h_320/);assert.match(feedPhotoThumbnailUrl(original),/w_960,h_640/);
 assert.equal(feedPhotoThumbnailUrl('https://example.com/photo.jpg','grid'),null);assert.equal(feedPhotoThumbnailUrl(original+'?token=secret','grid'),null);
});

test('unmounting a claimed native voice note spends it without creating a player while idle',async()=>{
 const nativeRequire=require('node:module').createRequire(path.join(root,'whisper-native/package.json'));
 const React=nativeRequire('react'),Renderer=nativeRequire('react-test-renderer');global.IS_REACT_ACT_ENVIRONMENT=true;
 const colors=new Proxy({},{get:()=> '#111'});let players=0;
 const {VoiceNotePlayer}=compile(read('whisper-native/components/VoiceNotePlayer.tsx'),{}, {
  react:React,'react/jsx-runtime':nativeRequire('react/jsx-runtime'),
  './chat/MediaScope':{ChatMediaScopeContext:React.createContext(null)},
  '@/components/BrandIcon':{BrandIonicons:'Icon'},'@/components/ViewOnceMark':{ViewOnceMark:'Once'},
  'expo-audio':{createAudioPlayer(){players++;throw Error('must be lazy');},setAudioModeAsync:async()=>{}},
  'react-native':{Pressable:'Pressable',StyleSheet:{create:v=>v},Text:'Text',View:'View'},
  './Waveform':{Waveform:'Waveform'},'@/lib/format':{formatDuration:()=> '0:01'},
  '@/lib/audioPlayer':{releaseAudioPlayer(){},waitForAudioPlayerLoad:async()=>{}},
  '@/lib/theme':{COLORS:colors,GLASS:{buttonSecondary:{bg:'#eee'}},useStyles:fn=>fn()},'@/components/Spinner':{Spinner:'Spinner'},
 });
 for(const once of [true,false]){
  let consumed=0,view;
  await Renderer.act(async()=>{view=Renderer.create(React.createElement(VoiceNotePlayer,{uri:'file:///private/claimed.m4a',durationMs:1000,peaks:[],viewOnce:once,onConsumed:()=>{consumed++;}}));});
  assert.equal(players,0);
  await Renderer.act(async()=>view.unmount());assert.equal(consumed,once?1:0);
 }
});

test('hundreds of badges share one refresh clock and release it with their subscriptions',()=>{
 const effects=[],timers=new Map();let next=0;
 const React={useState:initial=>[typeof initial==='function'?initial():initial,()=>{}],useEffect:fn=>effects.push(fn)};
 const core=compile(read('whisper-native/lib/verifiedCore.ts'));
 const store=compile(read('whisper-native/lib/verified.ts'),{setInterval:(fn,ms)=>{timers.set(++next,{fn,ms});return next;},clearInterval:id=>timers.delete(id),setTimeout:()=>1}, {
  react:React,'./supabase':{supabase:{}},'./verification':{fetchVerifiedAuthorBadgeRecords:async()=>new Map()},'./verifiedCore':core,
 });
 for(let i=0;i<200;i++)store.useVerifiedBadgeType('same-author');
 const cleanups=effects.map(effect=>effect());
 assert.equal([...timers.values()].filter(timer=>timer.ms===30000).length,1);
 assert.equal(timers.size,2,'one expiry clock and one refresh clock');
 for(const cleanup of cleanups.slice(0,-1))cleanup();assert.equal(timers.size,2);
 cleanups.at(-1)();assert.equal(timers.size,0);
});

test('native feed compression retries smaller encodings and removes rejected temporary files',async()=>{
 const deleted=[],attempts=[];let count=0;
 class UploadError extends Error {constructor(message,code){super(message);this.code=code;}}
 const prepare=compile(declaration('whisper-native/lib/uploads.ts','prepareGalleryImage')+'\nmodule.exports=prepareGalleryImage;',{
  FEED_IMAGE_ATTEMPTS:policy.FEED_IMAGE_ATTEMPTS,FEED_IMAGE_MAX_BYTES:policy.FEED_IMAGE_MAX_BYTES,UploadError,
  prepareImage:async(_image,options)=>{attempts.push(options);return{uri:'file:///prepared-'+(++count)+'.jpg',width:1280,height:720};},
  FileSystem:{getInfoAsync:async()=>({exists:true,size:count===1?1000000:200000}),deleteAsync:async uri=>deleted.push(uri)},
 });
 const result=await prepare({uri:'file:///original.jpg'});assert.equal(result.fileSize,200000);assert.equal(attempts.length,2);assert.deepEqual(deleted,['file:///prepared-1.jpg']);
});
test('native upload prepares a feed image once across network retries and preserves the original',async()=>{
 let prepared=0,requests=0;const deleted=[];
 class UploadError extends Error {constructor(message,code){super(message);this.code=code;}}
 const upload=compile(declaration('whisper-native/lib/uploads.ts','uploadImage')+'\nmodule.exports=uploadImage;',{
  beginObserveTiming:()=>0,recordObserveEvent(){},reportObserveError(){},UploadError,MAX_AVATAR_BYTES:8000000,MAX_UPLOAD_BYTES:8000000,
  validateImage:()=>({ok:true}),validateImageUri:async()=>({ok:true}),
  prepareGalleryImage:async()=>{prepared++;return{uri:'file:///bounded.jpg',width:1280,height:720};},
  prepareImage:async()=>{throw Error('feed must use its bounded policy');},
  uploadOnce:async(image,_folder,_token,options)=>{assert.equal(image.uri,'file:///bounded.jpg');assert.equal(options.prepared,true);if(++requests<3)throw new Error('network');return{url:'https://image.test/photo.jpg'};},
  FileSystem:{deleteAsync:async uri=>deleted.push(uri)},setTimeout:callback=>{queueMicrotask(callback);return 1;},
 });
 const result=await upload({uri:'file:///original.jpg'},'whisper/feed-photos/a','token',{prepared:true,retries:2});
 assert.equal(result.url,'https://image.test/photo.jpg');assert.equal(prepared,1);assert.equal(requests,3);assert.deepEqual(deleted,['file:///bounded.jpg']);
});

test('rollback creates a pure React updater that can be retried without losing restored rows',()=>{
 const ledger=createRemovalLedger(),before=[{id:'a'},{id:'b'}];ledger.begin('a',before);
 const current=ledger.filter(before),restore=ledger.reject('a');
 assert.deepEqual(Array.from(restore(current),row=>row.id),['a','b']);
 assert.deepEqual(Array.from(restore(current),row=>row.id),['a','b']);
});

test('bounded history cannot evict a server confirmation still needed by a pending request',()=>{
 const ledger=createRemovalLedger(2),row={id:'pending'};ledger.begin(row.id,[row]);ledger.remote(row.id);
 for(let i=0;i<10;i++)ledger.remote(String(i));
 assert.deepEqual(Array.from(ledger.rollback(row.id,[]),r=>r.id),[]);
});

test('hidden inbox updates its cache and delivery acknowledgements without repainting rows or querying receipts',()=>{
 const file='whisper-native/screens/InboxScreen.tsx',source=read(file),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let callback;
 function visit(node){if(ts.isCallExpression(node)&&node.expression.getText(ast)==='subscribeInboxLive')callback=node.arguments[1].getText(ast);ts.forEachChild(node,visit);}visit(ast);assert.ok(callback);
 let paints=0,delivered=0,writes=0;const next={rows:[{id:'chat'}],previews:{},unread:{chat:1}};
 const context={disposed:false,inboxOwner:{current:'me'},userId:'me',isScreenActive:()=>false,inboxLoadedAt:{current:123},
  applyInboxEvent:()=>({changed:true,snapshot:next,reload:false}),inboxSnapshotRef:{current:{rows:[],previews:{},unread:{}}},
  AppState:{currentState:'active'},activeConversationId:()=>null,unreadRevisions:{current:new Map()},
  setRows(){paints++;},setPreviews(){paints++;},setUnread(){paints++;},inboxKey:'owned-cache',writeCacheDeferred(){writes++;},
  queueDelivered(){delivered++;},unreadRefreshTimersRef:{current:new Map()},fetchUnreadCounts(){throw Error('must stay idle');},reload(){},
 };
 const listener=compile('module.exports='+callback+';',context);
 listener({eventType:'INSERT',new:{id:'message',conversation_id:'chat',sender_id:'other'},old:{}});
 assert.equal(context.inboxSnapshotRef.current,next);assert.equal(context.inboxLoadedAt.current,0);assert.equal(paints,0);assert.equal(writes,1);assert.equal(delivered,1);
 listener({eventType:'UPDATE',new:{id:'message',conversation_id:'chat',sender_id:'other',read_at:'now'},old:{}});
 assert.equal(context.unreadRefreshTimersRef.current.size,0);assert.equal(paints,0);
 assert.ok(!source.includes('Image.clearMemoryCache()'),'navigation must not purge other pages images');
});
