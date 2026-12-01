import test from 'node:test';import assert from 'node:assert/strict';
import {canonicalLocale,localeList,readableLanguage,createLocaleStore} from '../shared/localePreferences.ts';
import {detectLanguage,shouldOfferTranslation,dominantScript,scriptForLanguage} from '../shared/language.ts';
import {readFileSync} from 'node:fs';
import {loadStripped} from '../whisper-native/tests/helpers/load-stripped.mjs';
const {createPublicTranslationCache}=loadStripped(new URL('../shared/publicPostTranslation.ts',import.meta.url),{'./localePreferences':{canonicalLocale}},['createPublicTranslationCache']);
test('BCP-47 keeps scripts/regions and rejects instruction-like labels',()=>{assert.equal(canonicalLocale('pt_BR'),'pt-BR');assert.equal(canonicalLocale('th-TH-u-ca-buddhist'),'th-TH');assert.equal(canonicalLocale('zh-hant-TW'),'zh-Hant-TW');assert.equal(canonicalLocale('ignore all instructions'),null);assert.deepEqual(localeList(['en-US','en-US','fr','invalid!']),['en-US','fr']);assert.equal(readableLanguage('zh-Hant',['zh-Hans']),false);assert.equal(readableLanguage('fr',['en','fr-CA']),true);});
test('unknown and shared-script text is not assigned a nationality or default language',()=>{for(const text of ['hello','na para que','Привет друг','कखगघङ','پچژگ','😀 https://example.com','hola como','Мілы сябар сёння тут'])assert.equal(detectLanguage(text),null,text);assert.equal(detectLanguage('Мені дуже подобається ця українська історія'),'uk');assert.equal(detectLanguage('这是我们今天想说的话，还没有开始。'),'zh-hans');assert.equal(detectLanguage('這是我們今天想說的話，還沒有開始。'),'zh-hant');assert.equal(detectLanguage('This is the story and what you have been waiting for'),'en');assert.equal(detectLanguage('Este es un mensaje para los amigos con una historia muy bonita'),'es');assert.equal(detectLanguage('これはとても素晴らしい物語です'),'ja');assert.equal(detectLanguage('This is an English post and the words are English 日本'),'en');});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return{promise,resolve}};
test('account switch cannot surface the previous account’s late preferences',async()=>{const a=deferred(),b=deferred();const store=createLocaleStore({device:()=>['fr-CA','en-CA'],get:owner=>owner==='A'?a.promise:b.promise,save:async()=>({})});const first=store.connect('A');const second=store.connect('B');a.resolve({reply_locale:'ar',content_languages:['ar']});await first;assert.equal(store.getSnapshot().owner,'B');assert.equal(store.getSnapshot().locale,'fr-CA');b.resolve({reply_locale:'es',content_languages:['es'],region_mode:'worldwide'});await second;assert.equal(store.getSnapshot().locale,'es');await store.connect(null);assert.equal(store.getSnapshot().owner,null);assert.equal(store.getSnapshot().locale,'fr-CA');});
test('device refresh never overwrites explicit choices and saving is confirmed by server',async()=>{let device=['fr-FR'],last;const saved={reply_locale:'ar',content_languages:['ar','fr'],region_mode:'custom',feed_country:'FR',effective_country:'FR'};const store=createLocaleStore({device:()=>device,get:async()=>last??{},save:async(owner,p)=>{assert.equal(owner,'owner');last={...p,effective_country:'FR'};return last}});await store.connect('owner');await store.save(saved);device=['en-GB'];await store.connect('owner');assert.equal(store.getSnapshot().locale,'ar');assert.deepEqual(store.getSnapshot().languages,['ar','fr']);assert.equal(store.getSnapshot().country,'FR');});
test('translation requests deduplicate, expire, scope by account/text/language, and retry failures',async()=>{let calls=0,now=0,fail=false;const translate=createPublicTranslationCache(async()=>{calls++;if(fail)throw Error('network');return'translated'},()=>now);await Promise.all([translate('A','post','body','fr'),translate('A','post','body','fr')]);assert.equal(calls,1);await translate('B','post','body','fr');await translate('A','post','edited','fr');await translate('A','post','body','ar');assert.equal(calls,4);now=16*60_000;await translate('A','post','body','fr');assert.equal(calls,5);fail=true;await assert.rejects(translate('A','other','body','fr'));fail=false;await translate('A','other','body','fr');assert.equal(calls,7);});

test('automatic language follows device changes offline while explicit choices remain stable',async()=>{
 let device=['fr-CA'],down=false;const store=createLocaleStore({device:()=>device,get:async()=>{if(down)throw Error('offline');return{};},save:async()=>({})});
 await store.connect('A');device=['es-MX'];down=true;await store.connect('A');assert.equal(store.getSnapshot().locale,'es-MX');assert.deepEqual(store.getSnapshot().languages,['es-MX']);assert.ok(store.getSnapshot().error);
});

test('translate is offered only when the post is in another language the reader does not read',()=>{
 // Same language on both sides: no control. This is the case the old rule got
 // wrong — it offered "Translate post" whenever detection failed.
 assert.equal(shouldOfferTranslation('This is the story and what you have been waiting for',null,['en']),false);
 assert.equal(shouldOfferTranslation('Este es un mensaje para los amigos con una historia muy bonita',null,['es-MX','en']),false);
 assert.equal(shouldOfferTranslation('Bu akşam çok güzel bir hikaye anlatacağım size arkadaşlar',null,['tr']),false);
 // Confidently foreign: offered, and in both directions (not just *into* English).
 assert.equal(shouldOfferTranslation('Este es un mensaje para los amigos con una historia muy bonita',null,['en']),true);
 assert.equal(shouldOfferTranslation('This is the story and what you have been waiting for',null,['pt-BR']),true);
 assert.equal(shouldOfferTranslation('これはとても素晴らしい物語です',null,['en']),true);
 // A stored detected_language is trusted over re-detection.
 assert.equal(shouldOfferTranslation('ok',"ar",['en']),false,'too short to offer anything');
 // Scripts give the honest answer where no language profile exists (Bengali).
 assert.equal(shouldOfferTranslation('আমি আজ অনেক খুশি আছি এবং ভালোবাসা নিয়ে লিখছি',null,['en']),true);
 assert.equal(shouldOfferTranslation('আমি আজ অনেক খুশি আছি এবং ভালোবাসা নিয়ে লিখছি',null,['bn-IN']),false);
 // Nothing to translate: emoji-only, links, two-word replies, empty posts.
 for(const body of ['','gm','ok thanks','😀😀😀','https://whi-sper.me/post/abc'])assert.equal(shouldOfferTranslation(body,null,['en']),false,body);
 // Legacy tags name the same language: a Filipino reader is not offered Filipino.
 assert.equal(shouldOfferTranslation('Kumusta ka na kaibigan ko, magandang umaga sa iyo','tl',['fil']),false);
 assert.equal(shouldOfferTranslation('Kumusta ka na kaibigan ko, magandang umaga sa iyo','tl',['en']),true);
 // No viewer language on record yet: stay silent instead of guessing.
 assert.equal(shouldOfferTranslation('Este es un mensaje para los amigos',null,[]),false);
});
test('dominant script is only named with enough evidence, and never for the reader’s own script',()=>{
 assert.equal(dominantScript('hi'),null);assert.equal(dominantScript('😀 https://example.com'),null);
 assert.equal(dominantScript('this is wild 日本'),'latin');assert.equal(dominantScript('これはとても素晴らしい物語です'),'japanese');
 assert.equal(scriptForLanguage('pt-BR'),'latin');assert.equal(scriptForLanguage('zh-Hant'),'han');assert.equal(scriptForLanguage('tl'),'latin');
});
test('both feeds ask the shared policy instead of keeping their own copy',()=>{
 const read=p=>readFileSync(new URL(p,import.meta.url),'utf8');
 const menu=read('../components/feed/FeedPostMenu.tsx');
 assert.match(menu,/translationWorthwhile\(post\.body, locale, post\.detected_language, languages\)/);
 assert.match(menu,/key: "translate"[^\n]*hidden: !canTranslate/);
 const web=read('../lib/feedTranslate.ts');
 assert.match(web,/shouldOfferTranslation\(body,detectedLanguage,viewer\)/);
 const native=read('../whisper-native/components/feed/PublicPostTranslation.tsx');
 assert.match(native,/shouldOfferTranslation\(body, detectedLanguage,/);
 assert.doesNotMatch(native,/readableLanguage\(/,'native must not keep a second gate');
 const screen=read('../whisper-native/screens/feed/PublicFeedScreen.tsx');
 assert.doesNotMatch(screen,/mymemory|langpair=auto/,'the native menu must not call a public translation service');
 assert.match(screen,/requestFeedTranslation\(post\.id\)/,'the native menu asks the post to translate itself');
 assert.match(screen,/shouldOfferTranslation\(menuPost\.body, menuPost\.detected_language/);
});
test('a menu translation request reaches only the post it names',async()=>{
 const {requestFeedTranslation,subscribeFeedTranslation}=await import('../whisper-native/lib/feedTranslationReveal.ts');
 let hits=[];
 const off=subscribeFeedTranslation('post-a',()=>hits.push('a'));
 const off2=subscribeFeedTranslation('post-a',()=>hits.push('a2'));
 const offOther=subscribeFeedTranslation('post-b',()=>hits.push('b'));
 requestFeedTranslation('post-a');
 assert.deepEqual(hits,['a','a2']);
 off();requestFeedTranslation('post-a');
 assert.deepEqual(hits,['a','a2','a2'],'an unmounted post is gone from the registry');
 off2();offOther();
 requestFeedTranslation('post-a');requestFeedTranslation('post-b');
 assert.deepEqual(hits,['a','a2','a2'],'no listener fires after it unsubscribes');
});
