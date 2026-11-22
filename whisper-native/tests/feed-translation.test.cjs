const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const load=require('./helpers/load-tsx.cjs');
test('public-post translations deduplicate, cache by body and bound transmitted text',async()=>{
 const old=global.fetch;let calls=0;
 global.fetch=async(url,options)=>{calls++;assert.ok(options.signal);assert.ok(new URL(url).searchParams.get('q').length<=500);return{ok:true,json:async()=>({responseStatus:200,responseData:{translatedText:'Translated'}})}};
 try{const {translatePublicPost}=load(path.resolve(__dirname,'../lib/feedTranslation.ts'),{});const a=translatePublicPost('one','public '.repeat(100),'EN');const b=translatePublicPost('one','public '.repeat(100),'EN');assert.equal(a,b);assert.equal(await a,'Translated');assert.equal(await translatePublicPost('one','public '.repeat(100),'EN'),'Translated');assert.equal(calls,1);await translatePublicPost('one','edited public body','EN');assert.equal(calls,2)}finally{global.fetch=old}
});
test('translation rejection leaves a safe error and permits a deliberate retry',async()=>{
 const old=global.fetch;let calls=0;
 global.fetch=async()=>({ok:true,json:async()=>++calls===1?{responseStatus:500,responseDetails:'internal provider details'}:{responseStatus:200,responseData:{translatedText:'Ready'}}});
 try{const {translatePublicPost}=load(path.resolve(__dirname,'../lib/feedTranslation.ts'),{});await assert.rejects(translatePublicPost('two','body','EN'),/^Error: Translation unavailable$/);assert.equal(await translatePublicPost('two','body','EN'),'Ready')}finally{global.fetch=old}
});
