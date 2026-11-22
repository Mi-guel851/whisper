import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const sql=readFileSync(new URL('../supabase/migrations/202611220002_reply_and_missed_call_delivery.sql',import.meta.url),'utf8');
test('unanswered cancellations deliver one missed call; answered/declined calls do not; feed replies target their parent',async()=>{
 const db=new PGlite();
 try{
 await db.exec(`create role anon; create role authenticated; create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select current_setting('test.user')::uuid$$;
 create table profiles(id uuid primary key,push_notifications boolean,notify_calls boolean,notify_replies boolean);
 create table call_logs(id uuid primary key,call_id uuid unique,conversation_id uuid,caller_id uuid,callee_id uuid,status text,missed boolean,answered_at timestamptz,ended_at timestamptz);
 create table notifications(id uuid default gen_random_uuid(),user_id uuid,type text,title text,body text,source_id uuid,metadata jsonb,is_read boolean default false,unique(user_id,type,source_id));
 create table public_feed_posts(id uuid primary key,author_id uuid,parent_post_id uuid,body text);
 create table blocked_users(user_id uuid,blocked_user_id uuid);
 create function user_is_banned(id uuid) returns boolean language sql as $$select false$$;
 create function post_to_edge_function(name text,payload jsonb) returns void language sql as $$select$$;`);
 await db.exec(sql);
 const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',c='33333333-3333-4333-8333-333333333333';
 await db.query('insert into profiles(id) values($1),($2)',[a,b]);
 await db.query("select set_config('test.user',$1,false)",[a]);
 for(const [suffix,status,outcome,missed]of[['1','ringing','canceled',true],['2','answered','completed',false],['3','ringing','missed',true]]){
  const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa'+suffix;
  await db.query('insert into call_logs(id,call_id,conversation_id,caller_id,callee_id,status,answered_at) values($1,$1,$2,$3,$4,$5,$6)',[id,c,a,b,status,status==='answered'?new Date():null]);
  await db.query('select end_call_log($1,$2)',[id,outcome]);
  await db.query('select end_call_log($1,$2)',[id,outcome]);
  const rows=(await db.query("select * from notifications where source_id=$1 and title like 'Missed%'",[id])).rows;
  assert.equal(rows.length,missed?1:0);if(missed)assert.equal(rows[0].metadata.type,'missed_call');
 }
 await db.query("select set_config('test.user',$1,false)",[b]);
 const declined='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
 await db.query("insert into call_logs(id,call_id,caller_id,callee_id,status) values($1,$1,$2,$3,'ringing')",[declined,a,b]);
 await db.query("select end_call_log($1,'declined')",[declined]);
 assert.equal((await db.query('select count(*)::int n from notifications where source_id=$1',[declined])).rows[0].n,0);
 const root='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',reply='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
 await db.query("insert into public_feed_posts values($1,$2,null,'post')",[root,a]);
 await db.query("insert into public_feed_posts values($1,$2,$3,'reply')",[reply,b,root]);
 const alert=(await db.query("select * from notifications where source_id=$1",[reply])).rows[0];
 assert.equal(alert.user_id,a);assert.equal(alert.type,'reply');assert.equal(alert.metadata.route,`/public-feed?post=${root}`);
 await db.query('update profiles set notify_replies=false where id=$1',[a]);
 await db.query("insert into public_feed_posts values('dddddddd-dddd-4ddd-8ddd-dddddddddddd',$1,$2,'muted')",[b,root]);
 assert.equal((await db.query("select count(*)::int n from notifications where type='reply'")).rows[0].n,1);
 }finally{await db.close()}
});
