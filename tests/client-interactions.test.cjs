const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), ts = require('typescript');
const root = path.resolve(__dirname, '..');
const deferred = () => { let resolve, reject; const promise = new Promise((a,b) => { resolve=a; reject=b; }); return {promise,resolve,reject}; };
const flush = async () => { for(let i=0;i<12;i++) await Promise.resolve(); };
function compile(source, bindings={}) {
  const module = {exports:{}};
  const js = ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext('(function(require,module,exports){'+js+'\n})',{console,setTimeout,clearTimeout,Map,Set,Promise,Date,...bindings})(id=>bindings.require?bindings.require(id):require(id),module,module.exports);
  return module.exports;
}
function library(file, bindings={}) { return compile(fs.readFileSync(path.join(root,file),'utf8'),bindings); }
function handler(file,name,bindings={},context={}) {
  const source=fs.readFileSync(path.join(root,file),'utf8'),ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX);let value;
  function visit(node){if(node.name?.getText(ast)===name){if(ts.isFunctionDeclaration(node))value=node.getText(ast).replace(/^export\s+/, '');else if(node.initializer){value=ts.isCallExpression(node.initializer)?node.initializer.arguments[0].getText(ast):node.initializer.getText(ast);}}ts.forEachChild(node,visit)}visit(ast);assert.ok(value,'production handler '+name+' exists');
  return compile('module.exports = function(){ return ('+value+'); };',bindings).call(context);
}

test('feed timestamp boundary and HD eligibility use actual dimensions',()=>{
 const feed=library('shared/feedPresentation.ts'),quality=library('shared/imageQuality.ts');const now=Date.UTC(2026,10,15);
 assert.equal(feed.showFeedTimestamp(new Date(now-86400000+1).toISOString(),now),true);
 assert.equal(feed.showFeedTimestamp(new Date(now-86400000).toISOString(),now),false);
 assert.equal(feed.showFeedTimestamp('bad date',now),false);
 for(const [w,h] of [[0,300],[undefined,300],[1280,720],[NaN,200]]) assert.equal(quality.canUseHD(w,h),false);
 assert.equal(quality.canUseHD(900,2000),true);
});

test('reveal waits for foreground preparation, purchase success and completed opening',()=>{
 const {createRevealClock}=library('shared/revealClock.ts'),clock=createRevealClock(1000,400);
 assert.equal(clock.advance(1e8,'preparing',false).prepared,false);
 for(let i=0;i<3;i++) assert.equal(clock.advance(250,'preparing').prepared,false);
 assert.equal(clock.advance(250,'preparing').justPrepared,true);
 assert.equal(clock.advance(1e6,'pending').revealed,false);
 assert.equal(clock.advance(1e6,'success',false).revealed,false);
 assert.equal(clock.advance(200,'success').revealed,false);
 assert.equal(clock.advance(200,'success').justRevealed,true);
 assert.equal(clock.advance(200,'success').justRevealed,false);
 assert.equal(clock.advance(200,'error').revealed,false);
});
test('early backend success never bypasses an uncompleted animation',()=>{
 const clock=library('shared/revealClock.ts').createRevealClock(1000,400);
 for(let i=0;i<20;i++)assert.equal(clock.advance(250,'success').revealed,false);
});

test('thread cache deduplicates, isolates owners, expires and bounds retained rows',async()=>{
 let now=0,calls=0;const cache=library('shared/boundedReadCache.ts').createBoundedReadCache(2,100,()=>now),slow=deferred();
 const first=cache.read('owner-a:post',()=>{calls++;return slow.promise}),second=cache.read('owner-a:post',()=>{calls++;return Promise.resolve('wrong')});
 assert.equal(first,second);slow.resolve('a');assert.equal(await first,'a');assert.equal(calls,1);
 assert.equal(await cache.read('owner-b:post',async()=> 'b'),'b');
 await cache.read('other',async()=> 'c');await cache.read('owner-a:post',async()=>{calls++;return 'new'});assert.equal(calls,2);
 now=200;assert.equal(await cache.read('owner-a:post',async()=> 'expired'),'expired');
});
test('feed, profile and saved-history pagination lock duplicate requests before React rerenders',()=>{
 const webFeed=fs.readFileSync(path.join(root,'app/public-feed/FeedClient.tsx'),'utf8');
 const profile=fs.readFileSync(path.join(root,'components/profile/ProfileContent.tsx'),'utf8');
 const webCoins=fs.readFileSync(path.join(root,'app/coins/page.tsx'),'utf8');
 const nativeSaved=fs.readFileSync(path.join(root,'whisper-native/app/saved.tsx'),'utf8');
 const nativeCoins=fs.readFileSync(path.join(root,'whisper-native/app/coins.tsx'),'utf8');
 for(const source of [webFeed,profile,webCoins,nativeSaved,nativeCoins]){
  assert.match(source,/const loadingMoreRef = useRef\(false\)/);
  assert.match(source,/loadingMoreRef\.current = true/);
  assert.match(source,/loadingMoreRef\.current = false/);
 }
 assert.match(webFeed,/loadingMoreRef\.current \|\| !moreAvailable/);
 assert.match(profile,/loadingMoreRef\.current \|\| !hasMore/);
 assert.match(nativeSaved,/loadingMoreRef\.current \|\| loading/);
});
test('cache invalidation rejects late stale writes and failed reads retry',async()=>{
 const cache=library('shared/boundedReadCache.ts').createBoundedReadCache(),slow=deferred();
 const stale=cache.read('p',()=>slow.promise);cache.invalidate();await cache.read('p',async()=> 'fresh');slow.resolve('old');await stale;
 assert.equal(await cache.read('p',async()=> 'unexpected'),'fresh');
 await assert.rejects(cache.read('fail',async()=>{throw Error('network')}));assert.equal(await cache.read('fail',async()=> 'retry'),'retry');
});

test('technical diagnostics are hidden for ordinary users and retained for allowed operators',()=>{
 const errors=library('shared/displayErrors.ts');
 for(const message of ['PGRST202: missing relation','TypeError: undefined is not a function','column public.avatar does not exist','duplicate key value violates unique constraint','Error: native module failed','SQLSTATE 42501','permission denied for table profiles','SELECT token FROM private_rows']){
  assert.equal(errors.displayMessage(message),errors.STANDARD_ERROR,message);assert.equal(errors.displayMessage(message,true),message);
 }
 for(const message of ['Your photo is ready to retry.','Connect to the internet to continue.','Password updated.','You need 10 coins.'])assert.equal(errors.displayMessage(message),message);
});

test('web pasted screenshot follows the same validated image attachment path',()=>{
 let selected=null,prevented=false;const paste=handler('app/chat/[conversationId]/page.tsx','pasteChatImage',{selectChatImage:file=>selected=file});const file={type:'image/png',size:300};
 paste({clipboardData:{items:[{kind:'file',type:'image/png',getAsFile:()=>file}]},preventDefault(){prevented=true}});assert.equal(selected,file);assert.equal(prevented,true);
 prevented=false;paste({clipboardData:{items:[{kind:'string',type:'text/plain'}]},preventDefault(){prevented=true}});assert.equal(prevented,false);
 const messages=[];let pending=null;const select=handler('app/chat/[conversationId]/page.tsx','selectChatImage',{uploadingPhoto:false,pendingPhoto:null,URL:{createObjectURL:()=> 'blob:preview'},showToast:m=>messages.push(m),setPendingPhoto:p=>pending=p,setShowAttachSheet(){}});
 select({type:'image/png',size:9*1024*1024});assert.equal(pending,null);assert.equal(messages.length,1);select(file);assert.equal(pending.previewUrl,'blob:preview');
});

test('native Paste accepts a bounded file handoff and opens the protected photo editor',async()=>{
 let edited=null;const paste=handler('whisper-native/app/conversation.tsx','pasteImage',{conversationId:'chat',pasteContext:{current:{conversationId:'chat',userId:'me',blocked:false}},isScreenActive:()=>true,pastedFiles:{current:new Set()},NativeModules:{},Platform:{OS:"ios"},pasteImageBusy:{current:false},blockState:{either:false},userId:'me',session:{access_token:'token'},FileSystem:{deleteAsync:async()=>{}},prepareEditorImage:async(uri,width,height)=>({uri,width,height}),openPhotoEditor:p=>edited=p,showToast(){}});
 await paste({uri:'file:///tmp/whisper-paste-image.jpg',width:800,height:1200});assert.equal(edited.width,800);assert.equal(edited.mimeType,'image/jpeg');assert.equal(edited.uri,'file:///tmp/whisper-paste-image.jpg');
});

test('native post paints local ordinary photo and closes before upload resolves',async()=>{
 const upload=deferred(),events=[],requests=[];
 const submit=handler('whisper-native/app/create-whisper.tsx','submit',{
  optimisticFeedIdentity:library('whisper-native/lib/feedIdentity.ts').optimisticFeedIdentity,ownProfile:null,userId:'me',submitting:false,canPost:true,affordable:true,session:{access_token:'token'},body:'Hello',parentPostIdString:null,isQuote:false,quotePostId:null,isReply:false,topic:'thoughts',pollOptions:null,filledPoll:[],featured:false,isAnonymous:true,photoModeOffered:true,additionalImages:[],viewOncePhoto:false,image:{uri:'file:///cache/bounded.jpg'},ownLink:'https://app/u/me',PUBLIC_FEED_TTL_MS:604800000,draftEligible:false,
  pendingPostId:()=> 'pending-photo',registerPostRetry(){},clearPostRetry(){},emitOwnPostEvent:e=>events.push(e),vibrate(){},router:{back:()=>events.push({kind:'back'})},uploadPendingImages:()=>upload.promise,createFeedPost:async payload=>{requests.push(payload);return{post:{id:'real'}}},sanitizePost:p=>p,fetchWallet:async()=>({balance:1}),setBalance(){},showToast(){},safeErrorMessage:()=> 'error',clearComposerDraft(){},
 });
 await submit();assert.equal(events[0].kind,'optimistic');assert.equal(events[0].post.image_url,'file:///cache/bounded.jpg');assert.equal(events[1].kind,'back');assert.equal(requests.length,0);
 upload.resolve(['https://images.test/owned.jpg']);await flush();assert.equal(requests[0].imageUrl,'https://images.test/owned.jpg');assert.equal(JSON.stringify(requests).includes('file:///'),false);assert.equal(events.at(-1).kind,'confirmed');
});

test('web photo send drops a view-once placeholder before session/upload work and reconciles once',async()=>{
 const auth=deferred();let messages=[],pending={file:{type:'image/png'},previewUrl:'blob:private'},draft='caption',sent=null;const notice=[];
 const bindings={pendingPhoto:pending,myId:'me',photoSendingBusy:{current:false},shouldShowUnlockGate:false,photoClientRef:{current:null},crypto:{randomUUID:()=> 'id'},input:draft,replyingTo:null,conversationId:'chat',setUploadingPhoto(){},setMessages:fn=>messages=fn(messages),setPendingPhoto:fn=>pending=typeof fn==='function'?fn(pending):fn,setInput:fn=>draft=typeof fn==='function'?fn(draft):fn,setReplyingTo(){},supabase:{auth:{getSession:()=>auth.promise},rpc:async(name,payload)=>{sent=payload;return{data:{success:true,message:{id:'real',sender_id:'me',image_path:'owned',is_view_once:true}},error:null}}},uploadToCloudinary:async()=>({url:'https://images.test/private.jpg'}),CLOUDINARY_FOLDERS:{viewOnce:'private'},discardCloudinaryUpload:async()=>{},stampConversationFallback(){},URL:{revokeObjectURL(){}},showToast:m=>notice.push(m),safeErrorMessage:()=> 'error'};
 const send=handler('app/chat/[conversationId]/page.tsx','sendPendingPhoto',bindings);const task=send();assert.equal(messages.length,1);assert.equal(messages[0].is_view_once,true);assert.equal(messages[0].media_url,null);assert.equal(JSON.stringify(messages).includes('blob:private'),false);assert.equal(pending,null);assert.equal(draft,'');
 auth.resolve({data:{session:{access_token:'token'}}});await task;assert.equal(messages.length,1);assert.equal(messages[0].id,'real');assert.equal(sent.p_client_id,'id');assert.equal(notice.length,0);
});

test('native speaker UI changes only after successful routing, and refusal preserves state',async()=>{
 const routing=deferred(),session={state:{status:'in_call',speakerOn:false},speakerSwitching:false,publish(){this.published=true}};
 const toggle=handler('whisper-native/lib/calls/callSession.ts','toggleSpeaker',{setForcedSpeaker(){},routeOSCallSpeaker:async()=>{},setCallSpeaker:()=>routing.promise,InCallManager:{setForceSpeakerphoneOn(){},setSpeakerphoneOn(){}}},session);const task=toggle();assert.equal(session.state.speakerOn,false);routing.resolve(true);await task;assert.equal(session.state.speakerOn,true);assert.equal(session.published,true);
 let refusalNotice;const refused={notice:message=>refusalNotice=message,state:{status:'in_call',speakerOn:false},speakerSwitching:false,publish(){throw Error('must not publish')}};await handler('whisper-native/lib/calls/callSession.ts','toggleSpeaker',{setForcedSpeaker(){},routeOSCallSpeaker:async()=>{},setCallSpeaker:async()=>false,InCallManager:{setForceSpeakerphoneOn(){},setSpeakerphoneOn(){}}},refused)();assert.equal(refused.state.speakerOn,false);assert.match(refusalNotice,/Couldn't change the call audio/);
});

test('browser output control selects an actual speaker and can return to default',async()=>{
 const outputs=[],session={remoteAudio:{setSinkId:async id=>outputs.push(id)},state:{speakerOn:false},resumeRemoteAudio(){},publish(){}};
 const toggle=handler('lib/calls/callSession.ts','toggleSpeaker',{navigator:{mediaDevices:{enumerateDevices:async()=>[{kind:'audiooutput',deviceId:'speaker',label:'Built-in speakers'}]}},vibrate(){},HAPTIC:{tap:1}},session);
 await toggle();assert.equal(outputs[0],'speaker');assert.equal(session.state.speakerOn,true);await toggle();assert.equal(outputs[1],'default');assert.equal(session.state.speakerOn,false);
});

test('Android caret spark uses returned caret geometry and ignores obsolete measurements',async()=>{
 let frame,resolve,emitted=[];const input={isFocused:()=>true,measureInWindow:done=>done(0,0,400,400)};const module=library('whisper-native/lib/typingCaret.ts',{requestAnimationFrame:fn=>frame=fn,require:id=>id==='react-native'?{Platform:{OS:'android'},findNodeHandle:()=>17,NativeModules:{WhisperCallService:{measureTypingCaret:()=>new Promise(done=>resolve=done)}}}:{emitTypingSpark:event=>emitted.push(event)}});
 module.emitSparkAtCaret(input,'purple');frame();resolve({x:83,y:142,localX:83,localY:142,height:18});await flush();assert.equal(emitted[0].x,83);assert.equal(emitted[0].y,142);
 module.emitSparkAtCaret(input);frame();const obsolete=resolve;module.emitSparkAtCaret(input);obsolete({x:999,y:999,localX:999,localY:999,height:18});await flush();assert.equal(emitted.length,1);
});

test('image preparation resolves dimensions and never upscales a portrait during compression',async()=>{
 let measured=false,compressedWidth=null;
 const prepare=handler('whisper-native/lib/uploads.ts','prepareImageCore',{COMPRESS_MAX_DIM:1600,COMPRESS_QUALITY:.82,NativeImage:{getSize(uri,done){measured=true;done(3000,6000)}},prepareEditorImage:async()=>({uri:'file:///cache/bounded.jpg',width:800,height:1600}),tryCompress:async(uri,mime,width)=>{compressedWidth=width;return{uri,width,height:1600}},FileSystem:{},UploadError:Error});
 const result=await prepare({uri:'file:///source.jpg',mimeType:'image/jpeg',fileName:'source.jpg'});assert.equal(measured,true);assert.equal(compressedWidth,800);assert.equal(result.height,1600);
});
test('unsafe photo preparation fails closed instead of uploading the original file',async()=>{
 const prepare=handler('whisper-native/lib/uploads.ts','prepareImageCore',{COMPRESS_MAX_DIM:1600,COMPRESS_QUALITY:.82,prepareEditorImage:async()=>{throw Error('decoder refused')},NativeImage:{},tryCompress:async()=>null,FileSystem:{},UploadError:Error});
 await assert.rejects(prepare({uri:'file:///huge.jpg',width:12000,height:10000,mimeType:'image/jpeg'}));
});
test('additional schema/native failure shapes are sanitized without masking ordinary messages',()=>{
 const errors=library('shared/displayErrors.ts');for(const message of ['Could not find the function public.public_feed_thread(p_post_id)','invalid input syntax for type uuid','Cannot read properties of undefined','SQLITE_ERROR: no such column','42501'])assert.equal(errors.displayMessage(message),errors.STANDARD_ERROR,message);
 assert.equal(errors.displayMessage('Your photo is ready to retry.'),'Your photo is ready to retry.');
});

test('native signup consent gate prevents OAuth, and a successful click routes by profile state',async()=>{
 let invoked=0,destination=null,busy=[];const common={busy:false,setBusy:value=>busy.push(value),vibrate(){},signInWithGoogle:async()=>{invoked++;return{status:'success',userId:'me'}},destinationAfterAuth:async()=> '/complete-profile',router:{replace:p=>destination=p},showToast(){},safeErrorMessage:()=> 'standard'};
 await handler('whisper-native/app/(auth)/signup.tsx','signupWithGoogle',{...common,agreed:false})();assert.equal(invoked,0);
 await handler('whisper-native/app/(auth)/signup.tsx','signupWithGoogle',{...common,agreed:true})();assert.equal(invoked,1);assert.equal(destination,'/complete-profile');assert.equal(busy.at(-1),false);
});
test('native forced password change validates confirmation and retries finishing without resetting the password',async()=>{
 let updated=0,finished=0;const common={busy:false,passwordUpdated:false,check:{valid:true},password:'Password123',confirm:'Password123',setError(){},showToast(){},FORCED_PASSWORD_RULE_MESSAGE:'Password invalid',setBusy(){},withAuthTimeout:async(_,work)=>work(),supabase:{auth:{updateUser:async()=>{updated++;return{error:null}}}},setPasswordUpdated(){},clearFlagAndFinish:async()=>finished++,safeErrorMessage:()=> 'error'};
 await handler('whisper-native/app/change-password.tsx','save',{...common,confirm:'different'})();assert.equal(updated,0);
 await handler('whisper-native/app/change-password.tsx','save',common)();assert.equal(updated,1);assert.equal(finished,1);
 await handler('whisper-native/app/change-password.tsx','save',{...common,passwordUpdated:true})();assert.equal(updated,1);assert.equal(finished,2);
});
test('iOS caret bridge is used when available without guessing text widths',async()=>{
 let frame,point=null;const module=library('whisper-native/lib/typingCaret.ts',{requestAnimationFrame:fn=>frame=fn,require:id=>id==='react-native'?{Platform:{OS:'ios'},findNodeHandle:()=>8,NativeModules:{WhisperTypingCaret:{measureTypingCaret:async()=>({x:41,y:83,localX:41,localY:83,height:20})}}}:{emitTypingSpark:e=>point=e}});
 module.emitSparkAtCaret({isFocused:()=>true,measureInWindow:done=>done(0,0,400,400)});frame();await flush();assert.equal(point.x,41);assert.equal(point.y,83);
});
test('iOS caret plugin writes and registers the module in the app build target',()=>{
 const os=require('node:os');const directory=fs.mkdtempSync(path.join(os.tmpdir(),'whisper-caret-'));const linked=[];
 try {
  const plugin=library('whisper-native/plugins/withWhisperTypingCaret.js',{require:id=>id==='@expo/config-plugins'?{withXcodeProject:(config,run)=>run(config),createRunOncePlugin:fn=>fn,IOSConfig:{XcodeUtils:{addBuildSourceFileToGroup:file=>linked.push(file)}}}:require(id)});
  plugin({modRequest:{projectName:'Whisper',platformProjectRoot:directory},modResults:{hasFile:()=>false,addFramework(){}}});
  assert.ok(fs.existsSync(path.join(directory,'Whisper/WhisperTypingCaret.m')));assert.equal(linked.length,1);assert.equal(linked[0].filepath,'WhisperTypingCaret.m');assert.equal(linked[0].groupName,'Whisper');
 }finally{fs.rmSync(directory,{recursive:true,force:true})}
});

test('Android Paste decodes the bounded native file without copying image bytes through JS',async()=>{
 let editor=null,prepared=null,deleted=null;
 const paste=handler('whisper-native/app/conversation.tsx','pasteImage',{conversationId:'chat',pasteContext:{current:{conversationId:'chat',userId:'me',blocked:false}},isScreenActive:()=>true,pastedFiles:{current:new Set()},NativeModules:{WhisperPhotoPrep:{prepare:async(...args)=>{prepared=args;return{uri:'file:///cache/small.jpg',width:2048,height:1638}}}},Platform:{OS:'android'},pasteImageBusy:{current:false},blockState:{either:false},userId:'me',session:{access_token:'token'},FileSystem:{deleteAsync:async uri=>deleted=uri},openPhotoEditor:p=>editor=p,showToast(){}});
 await paste({uri:'file:///cache/whisper-paste-image.img'});assert.equal(prepared[0],'file:///cache/whisper-paste-image.img');assert.equal(prepared[1],2048);assert.equal(editor.width,2048);assert.equal(editor.uri,'file:///cache/small.jpg');assert.equal(deleted,'file:///cache/whisper-paste-image.img');
});

test('profile completion can retry after the password was already saved',async()=>{
 let step=null;const notices=[];const chain={select(){return this},eq(){return this},neq(){return this},maybeSingle:async()=>({data:null,error:null}),update(){return{eq:async()=>({error:null})}}};
 const save=handler('whisper-native/app/complete-profile.tsx','saveStep1',{consented:true,usernameError:null,confirmPassword:'Password123',checkPassword:()=>({valid:true}),setDetailsPage(){},userId:'me',step1Valid:true,savingStep1:false,setSavingStep1(){},username:'person',password:'Password123',countryCode:'NG',country:{dialCode:'+234'},phone:'1234567890',countryNameFromCode:()=> 'Nigeria',supabase:{from:()=>chain,auth:{updateUser:async()=>({error:{code:'same_password'}})}},grantConsent:async()=>true,setStep:value=>step=value,showToast:m=>notices.push(m),safeErrorMessage:()=> 'error',rawErrorText:String});
 await save();assert.equal(step,2);assert.equal(notices.length,0);
});


test('hint copy cannot announce success during preparation or pending confirmation',()=>{
 for(const file of ['components/hint/HintUnlockCeremony.tsx','whisper-native/components/hint/HintUnlockCeremony.tsx']){
  const source=fs.readFileSync(path.join(root,file),'utf8');
  assert.match(source,/const presentationTime = backend === "success" \? elapsed : Math.min\(elapsed, CEREMONY_HOLD_AT_MS\)/);
  assert.match(source,/ceremonyMessageAt\(presentationTime\)/);
 }
 const lib=library('lib/hintCeremony.ts');
 for(const elapsed of [22000,26000,30000,60000]) assert.doesNotMatch(lib.ceremonyMessageAt(Math.min(elapsed,lib.CEREMONY_HOLD_AT_MS)),/successfully unlocked/i);
});

test('native paste completing after navigation discards both local files without opening an editor',async()=>{
 const work=deferred(),deleted=[],scope={current:{conversationId:'chat',userId:'me',blocked:false}};let edited=false;
 const paste=handler('whisper-native/app/conversation.tsx','pasteImage',{conversationId:'chat',pasteContext:scope,isScreenActive:()=>true,pastedFiles:{current:new Set()},NativeModules:{WhisperPhotoPrep:{prepare:()=>work.promise}},Platform:{OS:'android'},pasteImageBusy:{current:false},blockState:{either:false},userId:'me',session:{access_token:'token'},FileSystem:{deleteAsync:async uri=>deleted.push(uri)},openPhotoEditor(){edited=true;},showToast(){}});
 const pending=paste({uri:'file:///cache/whisper-paste-old.img'});scope.current={conversationId:'different',userId:'me',blocked:false};work.resolve({uri:'file:///cache/prepared.jpg',width:2048,height:1024});await pending;
 assert.equal(edited,false);assert.deepEqual(deleted,['file:///cache/prepared.jpg','file:///cache/whisper-paste-old.img']);
});
