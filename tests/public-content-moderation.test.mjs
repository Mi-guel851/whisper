import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { loadStripped } from '../whisper-native/tests/helpers/load-stripped.mjs';
const allow={verdict:'allow',category:null,reason:null,confidence:1};
const block={verdict:'block',category:'hate',reason:'Policy violation',confidence:1};
const preview='data:image/jpeg;base64,AQID';
const cloudinaryMod=loadStripped(new URL('../lib/cloudinary.ts',import.meta.url),{},['isCloudinaryUrl','cloudinaryPublicId'],{process:{env:{NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME:'project'}},URL});
function harness({env={OPENAI_API_KEY:'server-secret'},local=allow,status=200,payload={results:[{flagged:false,categories:{hate:false}}]},reject=false,dbError=null,strikes=1,banned=false,failMultiImage=true}={}) {
  const requests=[],rpcs=[],suspensions=[],images=[];
  const admin={rpc:async(name,args)=>{rpcs.push({name,args});return{error:dbError,data:name==='record_public_moderation_violation'?{strikes,banned,ban_id:banned?'ban-id':null}:null}},auth:{admin:{updateUserById:async(...args)=>{suspensions.push(args);return{error:null}}}}};
  const api=loadStripped(new URL('../lib/moderation/publicContent.ts',import.meta.url),{
    '@/lib/supabase/admin':{getSupabaseAdmin:()=>admin},'node:crypto':{createHash},
    '@/lib/cloudinary':cloudinaryMod,
    '@/lib/cloudinary.server':{fetchCloudinaryImage:async path=>{images.push(path);return{bytes:new Uint8Array([1,2,3]).buffer,contentType:'image/jpeg'}}},
    './engine':{moderateText:async()=>local,MODERATION_BLOCK_MESSAGE:'Guidelines violation.'},
  },['moderatePublicContent','approvePublicContent','blockedPublicContentResponse'],{process:{env},Buffer,AbortSignal,Response,setTimeout,
    fetch:async(url,init)=>{requests.push({url,init});if(reject)throw Error('timeout');const parsed=JSON.parse(init.body);const imgCount=(parsed.input??[]).filter(item=>item.type==='image_url').length;if(failMultiImage&&imgCount>1)return{ok:false,status:400,json:async()=>({error:{message:'At most 1 image_url per moderation call'}})};return{ok:status===200,status,json:async()=>payload}},console:{warn(){}}});
  return {...api,requests,rpcs,suspensions,images};
}
test('missing configuration blocks publication without calling OpenAI or issuing a strike',async()=>{
  const h=harness({env:{}});assert.equal((await h.moderatePublicContent('hello')).verdict,'unavailable');assert.equal(h.requests.length,0);assert.equal(h.rpcs.length,0);
});
test('keyword rejection precedes external requests, and explicit rollback still keeps that layer',async()=>{
  const h=harness({local:block});assert.equal((await h.moderatePublicContent('blocked')).verdict,'block');assert.equal(h.requests.length,0);
  const rollback=harness({env:{OPENAI_MODERATION_ENABLED:'false'},local:block});assert.equal((await rollback.moderatePublicContent('blocked')).verdict,'block');
});
test('moderation sends only submitted content using the fixed server endpoint and model',async()=>{
  const h=harness();assert.equal((await h.moderatePublicContent('public post')).verdict,'allow');
  const {url,init}=h.requests[0];assert.equal(url,'https://api.openai.com/v1/moderations');assert.equal(init.headers.Authorization,'Bearer server-secret');assert.equal(init.redirect,'error');
  assert.deepEqual(JSON.parse(init.body),{model:'omni-moderation-latest',input:[{type:'text',text:'public post'}]});
});
test('actual photo bytes and the displayed preview are checked with at most one image_url per OpenAI request; client previews cannot replace originals',async()=>{
  const h=harness();const verdict=await h.moderatePublicContent('caption',['https://res.cloudinary.com/project/image/upload/v1/feed/user/asset.jpg'],[preview]);
  assert.equal(verdict.verdict,'allow');assert.equal(h.images.length,1);assert.equal(h.requests.length,2);
  const first=JSON.parse(h.requests[0].init.body);const second=JSON.parse(h.requests[1].init.body);
  assert.deepEqual(first.input,[{type:'text',text:'caption'},{type:'image_url',image_url:{url:preview}}]);
  assert.deepEqual(second.input,[{type:'image_url',image_url:{url:preview}}]);
  const bad=harness();assert.equal((await bad.moderatePublicContent('caption',['https://res.cloudinary.com/project/image/upload/v1/feed/user/asset.jpg'],['https://arbitrary.example/image'])).verdict,'unavailable');assert.equal(bad.requests.length,0);
});
test('multi-photo web galleries and native pinned Cloudinary blurred previews succeed without exceeding 1 image per moderation call',async()=>{
  const webGallery=harness();
  const threeUrls=[1,2,3].map(n=>`https://res.cloudinary.com/project/image/upload/v1/feed/user/photo_${n}.jpg`);
  const threePreviews=[preview,preview,'data:image/png;base64,AQID'];
  assert.equal((await webGallery.moderatePublicContent('three photos',threeUrls,threePreviews)).verdict,'allow');
  assert.equal(webGallery.images.length,3);assert.equal(webGallery.requests.length,6);
  for(const req of webGallery.requests){const body=JSON.parse(req.init.body);assert.ok(body.input.filter(i=>i.type==='image_url').length<=1);}

  const nativeGallery=harness();
  const nativeOrigins=[1,2,3].map(n=>`https://res.cloudinary.com/project/image/upload/v1/feed/user/native_${n}.jpg`);
  const nativePreviews=[1,2,3].map(n=>`https://res.cloudinary.com/project/image/upload/e_blur:900,w_96,q_35,f_auto/v1/feed/user/native_${n}.jpg`);
  assert.equal((await nativeGallery.moderatePublicContent('native photos',nativeOrigins,nativePreviews)).verdict,'allow');
  assert.equal(nativeGallery.images.length,3);assert.equal(nativeGallery.requests.length,3);

  const mismatched=harness();
  assert.equal((await mismatched.moderatePublicContent('spoof',['https://res.cloudinary.com/project/image/upload/v1/feed/user/safe.jpg'],['https://res.cloudinary.com/project/image/upload/e_blur:900,w_96,q_35,f_auto/v1/feed/user/other.jpg'])).verdict,'unavailable');
  assert.equal(mismatched.requests.length,0);

  const goldTen=harness();
  const tenUrls=Array.from({length:10},(_,i)=>`https://res.cloudinary.com/project/image/upload/v1/feed/user/gold_${i}.jpg`);
  assert.equal((await goldTen.moderatePublicContent('ten photos',tenUrls,tenUrls)).verdict,'allow');
  assert.equal((await goldTen.moderatePublicContent('eleven photos',[...tenUrls,'https://res.cloudinary.com/project/image/upload/v1/feed/user/gold_10.jpg'])).verdict,'unavailable');
});
test('AI flags block with bounded internal confidence; local review is retained for safe content',async()=>{
  const h=harness({payload:{results:[{flagged:true,categories:{'harassment/threatening':true},category_scores:{'harassment/threatening':0.95}}]}});
  const check=await h.moderatePublicContent('post');assert.equal(check.verdict,'block');assert.equal(check.category,'openai:harassment/threatening');assert.equal(check.confidence,0.95);
  const review=harness({local:{...allow,verdict:'review'}});assert.equal((await review.moderatePublicContent('post')).verdict,'review');
});
test('timeouts, rate limits, authorization failures and malformed responses never create strikes or allow a post',async()=>{
  for(const options of [{reject:true},{status:429},{status:401},{payload:{}},{payload:{results:[]}},{payload:{results:[{flagged:'no',categories:{}}]}}]){
    const h=harness(options);assert.equal((await h.moderatePublicContent('post')).verdict,'unavailable');assert.equal(h.rpcs.length,0);
  }
});
test('approval includes exact author, text, poll, originals and previews and reports DB failures',async()=>{
  const h=harness();assert.equal(await h.approvePublicContent({authorId:'a',text:'post',imagePaths:['asset'],imagePreviews:[preview],pollOptions:['one','two']}),true);
  assert.deepEqual(JSON.parse(JSON.stringify(h.rpcs[0])),{name:'approve_feed_content',args:{p_author_id:'a',p_body:'post',p_image_paths:['asset'],p_image_previews:[preview],p_poll_options:['one','two']}});
  assert.equal(await harness({dbError:{code:'PGRST202'}}).approvePublicContent({authorId:'a',text:'post'}),false);
});
test('first and second violations return warnings without suspending an account',async()=>{
  for(const strikes of [1,2]){const h=harness({strikes});const r=await h.blockedPublicContentResponse(block,{authorId:'a',text:'post'});const data=await r.json();assert.equal(r.status,400);assert.equal(data.strikes,strikes);assert.equal(data.remaining,3-strikes);assert.equal(h.suspensions.length,0);assert.match(h.rpcs[0].args.p_attempt_hash,/^[a-f0-9]{64}$/)}
});
test('same content retries have the same digest; changed content has a different digest',async()=>{
  const h=harness();for(const text of ['same','same','different'])await h.blockedPublicContentResponse(block,{authorId:'a',text});
  assert.equal(h.rpcs[0].args.p_attempt_hash,h.rpcs[1].args.p_attempt_hash);assert.notEqual(h.rpcs[0].args.p_attempt_hash,h.rpcs[2].args.p_attempt_hash);
});
test('third violation returns a restriction and asks GoTrue to suspend; DB failure never claims a ban',async()=>{
  const h=harness({strikes:3,banned:true});const response=await h.blockedPublicContentResponse(block,{authorId:'a',text:'post'});assert.equal(response.status,403);assert.equal((await response.json()).banned,true);assert.equal(h.suspensions[0][1].ban_duration,'876000h');assert.equal(h.rpcs[1].name,'admin_mark_sessions_revoked');
  const broken=harness({dbError:{code:'offline'}});assert.equal((await broken.blockedPublicContentResponse(block,{authorId:'a',text:'post'})).status,503);assert.equal(broken.suspensions.length,0);
});
test('an existing temporary restriction is never extended to a long auth suspension by a blocked retry',async()=>{
  const h=harness({strikes:1,banned:true});const r=await h.blockedPublicContentResponse(block,{authorId:'a',text:'post'});assert.equal(r.status,403);assert.equal(h.suspensions.length,0);
});
test('DB receipts bind every visible content field and deny unapproved direct writes and gallery changes',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/202611010001_public_content_moderation_gate.sql',import.meta.url),'utf8');
  assert.match(sql,/sha256\(convert_to\(jsonb_build_array\(p_author, btrim\(coalesce\(p_body,''\)\), p_image, p_poll, p_preview\)/);
  assert.match(sql,/before insert or update of author_id,body,image_path,image_preview,poll_options/);assert.match(sql,/before insert or update of image_path,image_preview,post_id/);
  assert.match(sql,/revoke all on function public\.approve_feed_content[\s\S]*from public, anon, authenticated/);assert.match(sql,/a\.expires_at>now\(\)/);
});
test('three-strike DB transaction serializes per user, deduplicates retries and creates a permanent ban',()=>{
  const sql=readFileSync(new URL('../supabase/migrations/202611010002_public_moderation_three_strikes.sql',import.meta.url),'utf8');
  assert.equal((sql.match(/pg_advisory_xact_lock/g)??[]).length,2);assert.match(sql,/interval '60 seconds'/);assert.match(sql,/v_strikes := least\(3,v_strikes\+1\)/);assert.match(sql,/if v_strikes>=3 then/);assert.match(sql,/'permanent',null,true/);assert.match(sql,/'user.auto_banned'/);
  assert.match(sql,/revoke all on function public\.record_public_moderation_violation[\s\S]*from public,anon,authenticated/);
  const admin=sql.slice(sql.indexOf('create or replace function public.admin_unban_user'));assert.match(admin,/auth.role\(\) is distinct from 'service_role'/);assert.match(admin,/set strikes=0/);assert.match(admin,/'user.unbanned'/);
  const route=readFileSync(new URL('../app/api/admin/bans/[userId]/route.ts',import.meta.url),'utf8');assert.match(route,/await requireAdmin\(req\)/);
});

function routeHarness({check=allow,approval=true,local=allow,abuse=null}={}) {
  const calls=[],user={id:'11111111-1111-4111-8111-111111111111'};
  const post={id:'22222222-2222-4222-8222-222222222222',author_id:user.id,body:'hello',created_at:new Date().toISOString(),image_path:null,image_preview:null,poll_options:null};
  class NextResponse extends Response {static json(value,options){return Response.json(value,options)}}
  const db={auth:{getUser:async()=>({data:{user},error:null})},rpc:async(name,args)=>{
    calls.push(name);return {error:null,data:name==='user_is_banned'?false:name==='edit_own_feed_post'?[{body:args.p_body}]:100};
  },from(table){let inserted=false;const result=()=>({error:null,data:table==='profiles'?{username:'handle',is_verified:false}:table==='public_feed_posts'?post:null});
    const q={select(){return q},eq(){return q},maybeSingle:async()=>result(),single:async()=>result(),insert(){inserted=true;calls.push(`insert:${table}`);return q},then(resolve,reject){return Promise.resolve(result()).then(resolve,reject)}};return q;
  }};
  const publicApi={MODERATION_UNAVAILABLE_MESSAGE:'Check unavailable.',moderatePublicContent:async()=>{calls.push('moderate');return check},approvePublicContent:async()=>{calls.push('approve');return approval},blockedPublicContentResponse:async()=>{calls.push('strike');return Response.json({error:'Blocked',strikes:1},{status:400})}};
  const mocks={'next/server':{NextResponse},'@supabase/supabase-js':{createClient:()=>db},'@/lib/coins':{feedPostCost:n=>n?20:0},
    '@/lib/cloudinary':{CLOUDINARY_FOLDERS:{feedPhotos:'feed'},cloudinaryPublicId:path=>path},'@/lib/cloudinary.server':{cloudinaryImageExists:async()=>true,destroyCloudinaryUrl:async()=>({ok:true})},
    '@/lib/errorTextFor':{errorTextFor:(_,__,fallback)=>fallback},'@/lib/admin/auth':{BANNED_MESSAGE:'Restricted'},
    '@/lib/serverRateLimit':{checkActionCooldown:async()=>({allowed:true})},'@/lib/apiGuard':{consume:async()=>null},
    '@/lib/moderation/engine':{moderateText:async()=>local},'@/lib/moderation/publicContent':publicApi,'@/lib/supabase/admin':{getSupabaseAdmin:()=>db},
    '@/shared/language':{detectLanguage:()=> 'en'},
    /* Structural abuse: allow by default, so these tests exercise the semantic
       layer. The refusal path is asserted on its own below. */
    '@/lib/moderation/feedAbuse':{
      checkFeedAbuse:async()=>abuse??{verdict:'allow',rejections:[],reviews:[],accountAgeHours:null,contextIncomplete:false},
      abuseMessage:verdict=>verdict.rejections?.[0]?.message??'This can\'t be published as written.',
      logFeedAbuse:async()=>{calls.push('abuse-log')},
    }};
  const run=async(path,body)=>{
    const api=loadStripped(new URL(`../${path}`,import.meta.url),mocks,['POST'],{process:{env:{NEXT_PUBLIC_SUPABASE_URL:'url',NEXT_PUBLIC_SUPABASE_ANON_KEY:'anon',SUPABASE_SERVICE_ROLE_KEY:'server'}},Response});
    return api.POST({headers:new Headers({authorization:'Bearer session'}),json:async()=>body});
  };
  return{calls,user,post,run};
}
test('the actual shared publishing route refuses unavailable/flagged content before debit or insert',async()=>{
  for(const check of [{verdict:'unavailable'},block]){const h=routeHarness({check});const r=await h.run('app/api/coins/feed-post/route.ts',{message:'hello'});assert.equal(r.status,check.verdict==='block'?400:503);assert.equal(h.calls.includes('debit_whisper_coins'),false);assert.equal(h.calls.includes('insert:public_feed_posts'),false);assert.equal(h.calls.filter(c=>c==='strike').length,check.verdict==='block'?1:0)}
});
test('the actual route publishes safe text after moderation and DB approval, and fails closed on missing receipts',async()=>{
  const h=routeHarness();assert.equal((await h.run('app/api/coins/feed-post/route.ts',{message:'hello'})).status,200);assert.ok(h.calls.indexOf('moderate')<h.calls.indexOf('approve'));assert.ok(h.calls.indexOf('approve')<h.calls.indexOf('insert:public_feed_posts'));
  const broken=routeHarness({approval:false});assert.equal((await broken.run('app/api/coins/feed-post/route.ts',{message:'hello'})).status,503);assert.equal(broken.calls.includes('insert:public_feed_posts'),false);
});
test('photo ownership is checked before AI; safe photo moderation/approval happens before charging',async()=>{
  const h=routeHarness();const response=await h.run('app/api/coins/feed-post/route.ts',{message:'hello',imagePath:`feed/${h.user.id}/photo.jpg`,imagePreview:preview});assert.equal(response.status,200);assert.ok(h.calls.indexOf('approve')<h.calls.indexOf('debit_whisper_coins'));
  const other=routeHarness();assert.equal((await other.run('app/api/coins/feed-post/route.ts',{message:'hello',imagePath:'feed/someone-else/image.jpg',imagePreview:preview})).status,403);assert.equal(other.calls.includes('moderate'),false);
});
test('legacy replies and native edits reject AI flags before writing; the creator route is gone',async()=>{
  for(const path of ['app/api/coins/reply/route.ts','app/api/feed/edit/route.ts']){const h=routeHarness({check:block});const r=await h.run(path,{message:'hello',postId:h.post.id});assert.equal(r.status,400,path);assert.equal(h.calls.includes('strike'),true,path);assert.equal(h.calls.includes('insert:public_feed_posts'),false);assert.equal(h.calls.includes('edit_own_feed_post'),false)}
  /* The Creator Console publishing route is deleted, not a moderation bypass. */
  assert.equal(existsSync(new URL('../app/api/creator/post/route.ts',import.meta.url)),false);
});

test('a structurally abusive draft is refused before the provider, the debit and the insert',async()=>{
  const rejection={verdict:'reject',reviews:[],rejections:[{code:'mention_spam',severity:'reject',category:'mention_spam',message:'Too many mentions — up to 5 per post.'}]};
  for(const path of ['app/api/coins/feed-post/route.ts','app/api/coins/reply/route.ts']){
    const h=routeHarness({abuse:rejection});
    const response=await h.run(path,{message:'@a @b @c @d @e @f hi'});
    assert.equal(response.status,422,path);
    assert.equal((await response.json()).code,'mention_spam',path);
    assert.equal(h.calls.includes('moderate'),false,`${path} never reaches the provider`);
    assert.equal(h.calls.includes('debit_whisper_coins'),false,`${path} never charges`);
    assert.equal(h.calls.includes('insert:public_feed_posts'),false,`${path} never writes`);
    assert.equal(h.calls.filter(c=>c==='strike').length,0,`${path} does not add a strike for a fixable draft`);
  }
});
