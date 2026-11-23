import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadStrippedSource} from '../whisper-native/tests/helpers/load-stripped.mjs';
const all=readFileSync(new URL('../lib/verification.ts',import.meta.url),'utf8');
const source=all.slice(all.indexOf('export type VerifiedBadgeRecord'),all.indexOf('export function formatVerifiedUntil'));
function api(result){return loadStrippedSource(source,{},['fetchVerifiedAuthorBadgeRecords','fetchPublicFeedVerifiedAuthors'],{
 supabase:{rpc:async()=>result},publicBadge:type=>type==='white'?'white':type?'blue':null,
})}
test('badge cache can distinguish a failed lookup while feed hydration still degrades safely',async()=>{
 const a=api({error:{code:'NETWORK'}});
 await assert.rejects(a.fetchVerifiedAuthorBadgeRecords(['a']),e=>e.code==='NETWORK');
 assert.equal((await a.fetchPublicFeedVerifiedAuthors(['a'])).size,0);
});
test('only known live badge types enter identity records',async()=>{
 const expires_at=new Date(Date.now()+60000).toISOString();
 const a=api({data:[{user_id:'blue',badge_type:'blue',expires_at},{user_id:'white',badge_type:'white',expires_at},
 {user_id:'bad',badge_type:'some-old-purple-kind',expires_at},{user_id:'expired',badge_type:'white',expires_at:'2000-01-01'}]});
 const records=await a.fetchVerifiedAuthorBadgeRecords(['blue','white','bad','expired']);
 assert.equal(records.size,2);assert.equal(records.get('white').type,'white');assert.equal(records.get('blue').type,'blue');
});
