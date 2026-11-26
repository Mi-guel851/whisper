const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const load=require('./helpers/load-tsx.cjs');
const mocks={'./supabase':{supabase:{auth:{getSession:async()=>({data:{session:{user:{id:'owner'},access_token:'session-token'}},error:null})}},authRequest:(_operation,request)=>request()},'./feed':{apiBase:()=> 'https://whisper.test'}};
test('authenticated public-post translations deduplicate by account/body/language without transmitting client text',async()=>{
 const old=global.fetch;let calls=0;
 global.fetch=async(url,options)=>{calls++;assert.equal(url,'https://whisper.test/api/public-feed/translate');assert.ok(options.signal);assert.equal(options.headers.Authorization,'Bearer session-token');assert.deepEqual(Object.keys(JSON.parse(options.body)).sort(),['language','postId']);return{ok:true,json:async()=>({text:'Translated'})}};
 try{const {translatePublicPost}=load(path.resolve(__dirname,'../lib/feedTranslation.ts'),mocks);const [a,b]=await Promise.all([translatePublicPost('one','public '.repeat(100),'EN'),translatePublicPost('one','public '.repeat(100),'EN')]);assert.equal(a,'Translated');assert.equal(b,a);assert.equal(await translatePublicPost('one','public '.repeat(100),'EN'),'Translated');assert.equal(calls,1);await translatePublicPost('one','edited body','EN');assert.equal(calls,2)}finally{global.fetch=old}
});
test('translation rejection hides provider details and permits a deliberate retry',async()=>{
 const old=global.fetch;let calls=0;
 global.fetch=async()=>++calls===1?{ok:false,json:async()=>({error:'internal provider details'})}:{ok:true,json:async()=>({text:'Ready'})};
 try{const {translatePublicPost}=load(path.resolve(__dirname,'../lib/feedTranslation.ts'),mocks);await assert.rejects(translatePublicPost('two','body','EN'),/^Error: Translation unavailable\.$/);assert.equal(await translatePublicPost('two','body','EN'),'Ready');assert.equal(calls,2)}finally{global.fetch=old}
});
