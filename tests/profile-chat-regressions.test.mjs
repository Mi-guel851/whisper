import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const sql=read('supabase/migrations/202611060001_profile_history_and_ten_text_trial.sql');
// Execute the actual production counter statements using SQLite's compatible
// conflict/returning semantics. This does not exercise PostgreSQL RLS/triggers.
const adapt=s=>s.replaceAll('public.chat_text_trials','chat_text_trials').replaceAll('new.conversation_id','$conversation').replaceAll('new.sender_id','$user').replace(/\s+into v_used/i,'');
const insert=adapt(sql.match(/insert into public\.chat_text_trials\(conversation_id,user_id\) values\(new\.conversation_id,new\.sender_id\)[\s\S]*?do nothing;/)[0]);
const consume=adapt(sql.match(/update public\.chat_text_trials set used=used\+1[\s\S]*?returning used into v_used;/)[0]);
function fixture(){const db=new DatabaseSync(':memory:');db.exec('create table chat_text_trials(conversation_id text,user_id text,used integer not null default 0 check(used between 0 and 10),primary key(conversation_id,user_id))');return db;}
test('the production conditional update admits exactly ten sends and rejects further sends',()=>{
 const db=fixture(),key={conversation:'a',user:'one'};
 try {db.prepare(insert).run(key);
  for(let n=1;n<=10;n++) assert.equal(db.prepare(consume).get(key).used,n);
  for(let n=0;n<20;n++) assert.equal(db.prepare(consume).get(key),undefined);
  db.prepare(insert).run(key);assert.equal(db.prepare(consume).get(key),undefined,'initialization cannot reset an existing allowance');
 }finally{db.close();}
});
test('sender/conversation counters are independent and transaction rollback restores allowance',()=>{
 const db=fixture();try{
  for(const key of [{conversation:'a',user:'one'},{conversation:'a',user:'two'},{conversation:'b',user:'one'}]) {
   db.prepare(insert).run(key);assert.equal(db.prepare(consume).get(key).used,1);
  }
  db.exec('begin');db.prepare(consume).get({conversation:'a',user:'one'});db.exec('rollback');
  assert.equal(db.prepare(consume).get({conversation:'a',user:'one'}).used,2);
 }finally{db.close();}
});
test('SQL protects trial records and checks existing receipts and retry IDs before consuming',()=>{
 assert.match(sql,/enable row level security/);
 assert.match(sql,/revoke all on public.chat_text_trials from public,anon,authenticated/);
 assert.ok(sql.indexOf('pg_advisory_xact_lock')<sql.indexOf('update public.chat_text_trials set used=used+1'));
 assert.ok(sql.indexOf('if new.client_id is not null')<sql.indexOf('update public.chat_text_trials set used=used+1'));
 assert.match(sql,/if not exists\(select 1 from public.chat_unlocks/);
 assert.match(sql,/errcode='WH200'/);
});
test('profile history RPCs require the current author in every entry branch',()=>{
 assert.match(sql,/where auth.uid\(\)=p_author and p.author_id=p_author/);
 assert.match(sql,/where auth.uid\(\)=p_author and r.user_id=p_author/);
 assert.match(sql,/where auth.uid\(\) = p_author\s+and p.author_id = p_author/);
});
