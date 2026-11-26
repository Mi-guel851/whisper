import assert from 'node:assert/strict';import test,{before,after} from 'node:test';import {readFileSync} from 'node:fs';import {randomUUID} from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';import {detectLanguage} from '../shared/language.ts';
const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
// Reuse the existing ranking fixture rather than maintain a divergent schema.
const fixture=read('tests/recommendation-engine-postgres.test.mjs').match(/const bootstrapFixtureSql = `([\s\S]*?)`;/)?.[1];assert.ok(fixture);
let engine,db;let owner,other,author;
async function as(user,fn,role='authenticated'){await db.query('begin');try{await db.query("select set_config('request.jwt.claims',$1,true)",[JSON.stringify({sub:user,role})]);await db.query(`set local role ${role}`);const result=await fn();await db.query('commit');return result;}catch(e){await db.query('rollback');throw e;}}
async function profile(){const id=randomUUID();await db.query('insert into auth.users(id) values($1)',[id]);await db.query('insert into profiles(id,username,country_code) values($1,$2,$3)',[id,id,'NG']);return id;}
before(async()=>{
 engine=new PGlite();await engine.waitReady;db={query:(sql,params)=>params===undefined?engine.exec(sql).then(results=>results.at(-1)??{rows:[]}):engine.query(sql,params)};await db.query(fixture);await db.query('alter table profiles add column country_code text');
 for(const name of ['202610310006_personalized_feed_and_reposts.sql','202611010003_reliable_feed_impressions.sql','202611010008_deduplicate_feed_exposures.sql','202611040002_for_you_recommendation_engine.sql','202611240001_language_country_feed_ranking.sql','202611240002_locale_controls_and_language_precision.sql'])await db.query(read('supabase/migrations/'+name));
 await db.query(read('supabase/migrations/202611240002_locale_controls_and_language_precision.sql'));owner=await profile();other=await profile();author=await profile();
});
after(async()=>{await engine?.close();});
test('preferences persist across devices, independently of account/billing country',async()=>{
 let pref=await as(owner,()=>db.query('select locale_preferences_get($1,$2,$3) p',['fr-CA',['fr-CA','en-CA'],owner]));assert.equal(pref.rows[0].p.effective_country,'NG');
 await as(owner,()=>db.query('select locale_preferences_save($1,$2,$3,$4,$5)',['ar',['ar','fr'],'custom','FR',owner]));
 pref=await as(owner,()=>db.query('select locale_preferences_get($1,$2,$3) p',['en-US',['en-US'],owner]));assert.equal(pref.rows[0].p.reply_locale,'ar');assert.deepEqual(pref.rows[0].p.content_languages,['ar','fr']);assert.equal(pref.rows[0].p.effective_country,'FR');assert.equal((await db.query('select country_code from profiles where id=$1',[owner])).rows[0].country_code,'NG');
 await as(owner,()=>db.query('select locale_preferences_save($1,$2,$3,$4,$5)',[null,[],'worldwide',null,owner]));assert.equal((await as(owner,()=>db.query('select locale_preferences_current() p'))).rows[0].p.effective_country,null);
});
test('RLS and owner-bound RPCs reject other accounts and invalid values',async()=>{
 assert.equal((await as(other,()=>db.query('select * from user_locale_preferences where user_id=$1',[owner]))).rows.length,0);
 await assert.rejects(as(other,()=>db.query('select locale_preferences_save($1,$2,$3,$4,$5)',['en',['en'],'profile',null,owner])),/Sign in required/);
 await assert.rejects(as(other,()=>db.query('select locale_preferences_save($1,$2,$3,$4,$5)',['en',['en'],'custom','ZZ',other])),/Invalid/);
 await assert.rejects(as(null,()=>db.query('select locale_preferences_current()'),'anon'),/permission denied/);
 await assert.rejects(as(owner,()=>db.query('update user_locale_preferences set reply_locale=\'es\' where user_id=$1',[owner])),/permission denied/);
});
test('SQL and JS detectors agree on ambiguous, mixed-script and multilingual text',async()=>{
 for(const text of ['यह एक कहानी है और मुझे यह बहुत अच्छा लगता है','यो मेरो कथा हो र हामी यहाँ छ','हे माझे घर आहे आणि मला हे आवडते','یہ میری کہانی ہے اور میں یہاں ہوں','این برای شما است اما من این را دوست دارم','ọjọ́ náà ni mo fẹ́ kí wọ́n pé sí ilé','Đây là một câu chuyện của tôi với những người bạn','这是我们今天想说的话，还没有开始。','這是我們今天想說的話，還沒有開始。','Мілы сябар сёння тут','hello','na para que','Привет друг','Мені дуже подобається ця українська історія','कखगघङ','پچژگ','هذا هو الذي هناك ولكن نحن على الطريق اليوم','This is the story and what you have been waiting for','Este es un mensaje para los amigos con una historia muy bonita','これはとても素晴らしい物語です','This is an English post and the words are English 日本'])assert.equal((await db.query('select detect_feed_language($1) l',[text])).rows[0].l,detectLanguage(text),text);
});
test('soft boosts keep unknown/global posts neutral and exclude anonymous-country inference',async()=>{
 const score=async(lang,version,anon,country,languages,region)=>(await db.query('select feed_locale_boost($1,$2::smallint,$3,$4,$5,$6) score',[lang,version,anon,country,languages,region])).rows[0].score;
 assert.equal(await score('fr',2,false,'NG',['en','fr'],'NG'),.75);assert.equal(await score('de',2,false,'DE',['fr'],'NG'),0);assert.equal(await score(null,2,true,'NG',['fr'],'NG'),0);assert.equal(await score('fr',2,true,'NG',['fr'],'NG'),.45);assert.equal(await score('fr',1,true,'NG',['fr'],'NG'),0);assert.equal(await score('zh-Hant',2,true,'TW',['zh-Hans'],'TW'),0);assert.equal(await score('fr',2,false,'FR',['fr'],''),.45);
});
test('body edits reclassify language; a forged label cannot boost a post',async()=>{
 const id=randomUUID();await db.query('insert into public_feed_posts(id,author_id,body,detected_language) values($1,$2,$3,$4)',[id,author,'This is the story and what you have been waiting for','ar']);let row=(await db.query('select detected_language,language_version from public_feed_posts where id=$1',[id])).rows[0];assert.equal(row.detected_language,'en');assert.equal(row.language_version,2);await db.query('update public_feed_posts set body=$2 where id=$1',[id,'Este es un mensaje para los amigos con una historia muy bonita']);assert.equal((await db.query('select detected_language from public_feed_posts where id=$1',[id])).rows[0].detected_language,'es');
});
test('only own feed sessions invalidate on save; the live ranker remains callable',async()=>{
 const a=(await as(owner,()=>db.query('select feed_recommendation_page(null,0,10) p'))).rows[0].p,b=(await as(other,()=>db.query('select feed_recommendation_page(null,0,10) p'))).rows[0].p;assert.equal(a.strategy,'hybrid_v4_locale_controls');await as(owner,()=>db.query('select locale_preferences_save($1,$2,$3,$4,$5)',['fr',['fr'],'profile',null,owner]));assert.equal((await db.query('select count(*)::int n from feed_rank_sessions where id=$1',[a.session_id])).rows[0].n,0);assert.equal((await db.query('select count(*)::int n from feed_rank_sessions where id=$1',[b.session_id])).rows[0].n,1);
});

test('automatic language is per request and a different device does not destroy active sessions',async()=>{
 await as(owner,()=>db.query('select locale_preferences_save($1,$2,$3,$4,$5)',[null,[],'profile',null,owner]));
 const first=await as(owner,async()=>{const p=await db.query('select feed_recommendation_page_locale(null,0,10,$1) p',[['fr-CA']]);assert.equal((await db.query("select current_setting('whisper.feed_languages') value")).rows[0].value,'["fr-ca"]');return p.rows[0].p;});
 await as(owner,()=>db.query('select locale_preferences_get($1,$2,$3)',['en-US',['en-US'],owner]));
 const second=await as(owner,()=>db.query('select feed_recommendation_page_locale(null,0,10,$1) p',[['en-US']]));
 assert.notEqual(first.session_id,second.rows[0].p.session_id);assert.equal((await db.query('select count(*)::int n from feed_rank_sessions where id=$1',[first.session_id])).rows[0].n,1);
 await as(owner,()=>db.query('select locale_preferences_save($1,$2,$3,$4,$5)',['ar',[],'profile',null,owner]));
 assert.equal((await db.query('select count(*)::int n from feed_rank_sessions where id=$1',[first.session_id])).rows[0].n,1,'translation-only changes preserve feed sessions');
});
