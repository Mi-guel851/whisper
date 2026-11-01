import assert from 'node:assert/strict';
import {test} from 'node:test';
import {performance} from 'node:perf_hooks';
import {loadStripped} from '../whisper-native/tests/helpers/load-stripped.mjs';
const load=(path,names,mocks={},globals={})=>loadStripped(new URL('../'+path,import.meta.url),mocks,names,globals);
test('20,000 photo/text posts page through a bounded window; replies and duplicate events never become roots',()=>{
 const {appendRootWindow,retainRootContexts}=load('shared/feedWindow.ts',['appendRootWindow','retainRootContexts']);
 let rows=[],added=0;const start=performance.now();
 for(let i=0;i<20000;i+=40){const page=Array.from({length:40},(_,j)=>({id:String(i+j),parent_post_id:null,body:'post',image_preview:j%2?'https://image.test/photo':null}));const result=appendRootWindow(rows,page);rows=result.rows;added+=result.added.length;assert.ok(rows.length<=1000);}
 assert.equal(added,20000);assert.equal(rows[0].id,'19000');assert.equal(rows.at(-1).id,'19999');
 const result=appendRootWindow(rows,[{id:'reply',parent_post_id:'19999'},rows[0]]);assert.equal(result.added.length,0);
 assert.equal(retainRootContexts([...rows,{id:'reply',parent_post_id:'19999'},{id:'orphan',parent_post_id:'missing'}],rows).length,1001);
 console.log('20k dataset traversal with 1k window:',Math.round(performance.now()-start),'ms (Node, not device frame times)');
});
test('20,000 nested replies flatten without recursion overflow, loss, orphan promotion or cycles',()=>{
 const {flattenThread}=load('whisper-native/lib/threadTree.ts',['flattenThread']);
 const rows=Array.from({length:20000},(_,i)=>({id:String(i),parent_post_id:i===0?'root':String(i-1),created_at:'2026-11-01T00:00:00Z'}));
 const result=flattenThread('root',[...rows,{id:'orphan',parent_post_id:'unknown',created_at:''}]);assert.equal(result.length,20000);assert.equal(result.at(-1).depth,20000);
});
test('reply counts update on submit, survive a stale read, confirm once and roll back failures/retries',()=>{
 let now=0;const {createReplyCountLedger}=load('whisper-native/lib/replyCountsCore.ts',['createReplyCountLedger']);const counts=createReplyCountLedger(()=>now);
 assert.equal(counts.seed([{id:'p',reply_count:7}]).p,7);
 const optimistic={kind:'optimistic',post:{id:'pending',parent_post_id:'p'}};assert.equal(counts.event(optimistic).count,8);
 assert.equal(counts.seed([{id:'p',reply_count:7}]).p,8);assert.equal(counts.event(optimistic).count,8);
 assert.equal(counts.event({kind:'confirmed',tempId:'pending',post:{id:'real',parent_post_id:'p'}}).count,8);
 assert.equal(counts.event({kind:'created',post:{id:'real',parent_post_id:'p'}}).count,8);
 now=6000;assert.equal(counts.seed([{id:'p',reply_count:8}]).p,8);
 assert.equal(counts.event({kind:'optimistic',post:{id:'failed',parent_post_id:'p'}}).count,9);
 assert.equal(counts.event({kind:'failed',tempId:'failed',post:{id:'failed',parent_post_id:'p'}}).count,8);
 assert.equal(counts.event({kind:'optimistic',post:{id:'failed',parent_post_id:'p'}}).count,9);
});
test('a missing direct-boot column retains the saved sound preference; network errors do not silently default it',async()=>{
 const calls=[];let fail=true;
 const db={from:()=>({select:columns=>({eq:async()=>{calls.push(columns);return columns.includes('direct_boot_ready')?{error:{code:'42703',message:'column device_tokens.direct_boot_ready does not exist'}}:{data:[{fcm_token:'token',notification_sounds:{message:'ring_burst'}}]};}})})};
 const {readPushDeviceTokens}=load('supabase/functions/_shared/deviceTokens.ts',['readPushDeviceTokens']);
 const rows=await readPushDeviceTokens(db,'user');assert.equal(rows[0].notification_sounds.message,'ring_burst');assert.equal(calls.length,2);assert.match(calls[1],/notification_sounds/);
 await assert.rejects(readPushDeviceTokens({from:()=>({select:()=>({eq:async()=>({error:{code:'503',message:'offline'}})})})},'user'));
});
test('password changes reauthenticate the same user, reject weak passwords, and never update a different account',async()=>{
 const calls=[];let user='user';const supabase={auth:{getSession:async()=>({data:{session:{user:{id:user,email:'user@test.invalid'}}},error:null}),signInWithPassword:async args=>{calls.push('reauth');return{data:{user:{id:user}},error:null};},updateUser:async args=>{calls.push(['update',args]);return{data:{},error:null};}}};
 const {changeSignedInPassword}=load('whisper-native/lib/passwordChange.ts',['changeSignedInPassword'],{'./supabase':{supabase,authRequest:async(_,fn)=>{const r=await fn();if(r.error)throw r.error;return r;}},'./passwordStrength':{checkPassword:value=>({valid:value.length>=8}),PASSWORD_RULE_MESSAGE:'weak'}});
 await assert.rejects(changeSignedInPassword('user','old','weak'),/weak/);assert.equal(calls.length,0);
 await changeSignedInPassword('user','old','LongEnough1!');assert.equal(calls[0],'reauth');assert.equal(calls[1][0],'update');
 user='other';await assert.rejects(changeSignedInPassword('user','old','LongEnough1!'),/Sign in again/);assert.equal(calls.length,2);
});
test('drawer completion watchdog parks a closed panel and releases postponed work when native completion is lost',()=>{
 let listener;const timers=new Map();let id=0,paused=false;
 const values={};const motions={cancelAnimation(){},Easing:{bezier:()=>null},ReduceMotion:{Never:0},makeMutable:value=>({value}),runOnJS:fn=>fn,runOnUI:fn=>fn,withTiming:target=>target};
 const core=load('whisper-native/lib/feedDrawerMotionCore.ts',['DRAWER_EASE','drawerRestingX','planDrawerMotion','drawerTravelDuration']);
 const api=load('whisper-native/lib/feedDrawerMotion.ts',['runDrawerMotion','drawerMotionPhase','drawerSlide','drawerScrim'],{'react-native-reanimated':motions,'./feedDrawerStore':{observeFeedDrawerMotion:fn=>listener=fn},'./feedDrawerMotionCore':core,'./uiWork':{pauseUiWork:()=>{paused=true;},resumeUiWork:()=>{paused=false;}}},{setTimeout:(fn)=>{const n=++id;timers.set(n,fn);return n;},clearTimeout:n=>timers.delete(n)});
 listener(true);listener(false);assert.equal(api.drawerMotionPhase(),'closing');assert.equal(paused,true);
 for(const fn of [...timers.values()])fn();assert.equal(api.drawerMotionPhase(),'closed');assert.equal(paused,false);assert.ok(api.drawerSlide.value<0);assert.equal(api.drawerScrim.value,0);
});
test('a burst snapshot stays scoped to both conversation members and includes five recent lines plus the full unread count',async()=>{
 const calls=[];let members={user_a:'recipient',user_b:'sender'};
 const previews=Array.from({length:5},(_,i)=>({id:String(10-i),content:'text '+(10-i),created_at:'2026-11-01T00:00:00Z',image_path:i===0?'private-path':null}));
 const db={from:table=>{calls.push(['table',table]);const query={select:(...args)=>{calls.push(['select',...args]);return query;},eq:(...args)=>{calls.push(['eq',...args]);return query;},is:(...args)=>{calls.push(['is',...args]);return query;},order:()=>query,limit:async n=>{assert.equal(n,5);return{data:previews,count:17};},maybeSingle:async()=>({data:members})};return query;}};
 const {unreadMessageSnapshot}=load('supabase/functions/_shared/messageSnapshot.ts',['unreadMessageSnapshot']);
 const snapshot=await unreadMessageSnapshot(db,'recipient','conversation','sender');
 assert.equal(snapshot.count,17);assert.equal(snapshot.messages.length,5);assert.equal(snapshot.messages[0].text,'text 6');assert.equal(snapshot.messages.at(-1).text,'Photo');
 assert.ok(calls.some(args=>args[0]==='eq'&&args[1]==='conversation_id'&&args[2]==='conversation'));assert.ok(calls.some(args=>args[0]==='eq'&&args[1]==='sender_id'&&args[2]==='sender'));
 assert.ok(calls.some(args=>args[0]==='is'&&args[1]==='read_at'&&args[2]===null));assert.ok(!JSON.stringify(snapshot).includes('private-path'));
 members={user_a:'other',user_b:'sender'};const before=calls.filter(x=>x[1]==='direct_messages').length;
 assert.equal(await unreadMessageSnapshot(db,'recipient','conversation','sender'),null);assert.equal(calls.filter(x=>x[1]==='direct_messages').length,before);
});
test('new conversation pages keep their real like/reply counts, photo access, poll state and quote/repost/save actions',async()=>{
 const {readFileSync}=await import('node:fs');const {loadStrippedSource}=await import('../whisper-native/tests/helpers/load-stripped.mjs');
 const source=readFileSync(new URL('../whisper-native/app/whisper-detail.tsx',import.meta.url),'utf8');
 const start=source.indexOf('  const loadMoreReplies = useCallback('),end=source.indexOf('  const trackVisible',start);
 const state={replies:[],liked:{busy:true},likeCounts:{busy:9},replyCounts:{photo:6},imageState:{},pollChoices:{},pollCounts:{},quotedPosts:{}};
 const rows=[{id:'photo',author_id:'viewer',has_image:true,like_count:12,viewer_liked:true,reply_count:3,poll_counts:[4,2],viewer_vote:1},{id:'busy',author_id:'other',like_count:0,viewer_liked:false}];
 const called=[],globals={useCallback:fn=>fn,pagingBusy:{current:false},moreReplies:true,pageCursor:{current:{id:'cursor',created_at:'time'}},isOnline:()=>true,loadAliveRef:{current:true},postId:'root',userId:'viewer',likesInFlight:{current:new Set(['busy'])},
 setPagingReplies:()=>{},setMoreReplies:()=>{},fetchConversationPage:async()=>({rows,cursor:null,hasMore:false}),showToast:()=>{},markReposts:async values=>called.push(['reposts',values.length]),markSaved:async values=>called.push(['saved',values.length]),fetchQuoteRefs:async()=>({photo:'original'}),fetchPostsByIds:async()=>[{id:'original'}]};
 for(const name of Object.keys(state))globals['set'+name[0].toUpperCase()+name.slice(1)]=update=>{state[name]=update(state[name]);};
 const api=loadStrippedSource(source.slice(start,end),{},['loadMoreReplies'],globals);
 await api.loadMoreReplies();for(let i=0;i<10;i++)await Promise.resolve();
 assert.equal(state.replies.length,2);assert.equal(state.liked.photo,true);assert.equal(state.likeCounts.photo,12);assert.equal(state.likeCounts.busy,9,'in-flight like is preserved');
 assert.equal(state.replyCounts.photo,6,'late page cannot erase an optimistic reply');assert.equal(state.imageState.photo,'spent');assert.equal(state.pollChoices.photo,1);assert.deepEqual(Array.from(state.pollCounts.photo),[4,2]);
 assert.equal(state.quotedPosts.photo.id,'original');assert.equal(called.length,2);
});
