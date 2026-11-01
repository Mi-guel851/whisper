import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const read=p=>readFileSync(new URL('../../'+p,import.meta.url),'utf8');
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const db=new PGlite();
const one=async(sql,params=[])=>(await db.query(sql,params)).rows[0];
try {
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
 create function auth.role() returns text language sql stable as $$select current_setting('test.role',true)$$;
 create table auth.users(id uuid primary key,email text,banned_until timestamptz);
 create table profiles(id uuid primary key,is_verified boolean default false,verification_expires_at timestamptz);
 create table user_bans(id uuid primary key default gen_random_uuid(),user_id uuid,banned_by uuid,reason text,duration text,expires_at timestamptz,active boolean default true,created_at timestamptz default now(),revoked_at timestamptz);
 create table admin_audit_logs(admin_user_id uuid,action text,target_user_id uuid,metadata jsonb);
 create table moderation_events(content_id uuid,content_type text,user_id uuid,action text,category text,reason text);
 create table public_feed_posts(id uuid primary key,author_id uuid,body text default '',whisper_link text default '',created_at timestamptz default now(),edited_at timestamptz,expires_at timestamptz default now()+interval '7 days',parent_post_id uuid,hidden boolean default false,view_count integer default 0,topic text,image_path text,image_preview text,is_view_once boolean default true,poll_options text[],author_role text,featured boolean default false,is_anonymous boolean default true,quote_post_id uuid);
 create table blocked_users(user_id uuid,blocked_user_id uuid);
 create table public_feed_reports(post_id uuid,reporter_id uuid);
 create table public_feed_likes(post_id uuid,user_id uuid);
 create table public_feed_poll_votes(post_id uuid,user_id uuid,option_index integer);
 create table public_feed_post_image_views(post_id uuid,viewer_id uuid);
 create table notifications(id uuid primary key default gen_random_uuid(),user_id uuid,type text,title text,body text,source_id uuid,metadata jsonb default '{}',created_at timestamptz default now());
 create unique index notifications_user_type_source_uniq on notifications(user_id,type,source_id) where source_id is not null;
 create table verification_applications(id uuid primary key,user_id uuid,status text default 'pending',submitted_at timestamptz default now());
 insert into auth.users values('${id(1)}','mfonisobassey851@gmail.com',now()+interval '1 day'),('${id(2)}','basseyaniekeme43@gmail.com',null),('${id(3)}','member@test.invalid',null);
 insert into profiles(id) values('${id(1)}'),('${id(2)}'),('${id(3)}');
 insert into user_bans(user_id,reason) values('${id(1)}','old ban');
 select set_config('test.role','service_role',false);`);
 await db.exec(read('supabase/migrations/202611010002_public_moderation_three_strikes.sql'));
 for(const file of ['202611010004_public_conversation_pages.sql','202611010005_operator_ban_immunity.sql','202611010006_verification_event_notifications.sql']) await db.exec(read('supabase/migrations/'+file));
 assert.equal((await one(`select count(*)::int as n from user_bans where user_id='${id(1)}' and active`)).n,0);
 assert.equal((await one(`select banned_until from auth.users where id='${id(1)}'`)).banned_until,null);
 await assert.rejects(db.exec(`insert into user_bans(user_id)values('${id(2)}')`),/Operator accounts cannot be banned/);
 await db.exec(`update auth.users set banned_until=now()+interval '1 year' where id='${id(2)}'`);
 assert.equal((await one(`select banned_until from auth.users where id='${id(2)}'`)).banned_until,null);
 for(let i=1;i<=3;i++) {
  const r=await one(`select record_public_moderation_violation($1,$2,$3,$4) as result`,[id(2),i.toString(16).padStart(64,'0'),'hate','post']);
  assert.equal(r.result.banned,false);assert.equal(r.result.strikes,0);
 }
 for(let i=1;i<=3;i++) await one(`select record_public_moderation_violation($1,$2,$3,$4)`,[id(3),i.toString(16).padStart(64,'0'),'hate','post']);
 assert.equal((await one(`select count(*)::int as n from user_bans where user_id='${id(3)}' and active`)).n,1,'ordinary three-strike ban remains enforced');
 // Every verification state has a separate durable identity; old procedure
 // inserts and new triggers converge instead of notifying twice.
 await db.exec(`insert into verification_applications(id,user_id)values('${id(40)}','${id(3)}');
 insert into notifications(user_id,type,title,body,source_id)values('${id(3)}','verification','Verification application submitted','submitted','${id(40)}') on conflict do nothing;
 update verification_applications set status='approved' where id='${id(40)}';
 update profiles set is_verified=true,verification_expires_at=now()+interval '7 days' where id='${id(3)}';
 insert into notifications(user_id,type,title,body,source_id)values('${id(3)}','verification','Verification approved 🎉','approved','${id(40)}') on conflict do nothing;`);
 assert.equal((await one(`select count(*)::int as n from notifications where user_id='${id(3)}'`)).n,2,'submission plus approval, no duplicates');
 await db.exec(`update profiles set is_verified=false where id='${id(3)}';insert into verification_applications(id,user_id)values('${id(41)}','${id(3)}');update verification_applications set status='rejected' where id='${id(41)}'`);
 assert.equal((await one(`select count(distinct metadata->>'verification_event')::int as n from notifications`)).n,4,'pending/approved/rejected/revoked are distinct');
 // More than 200 replies, an arbitrarily deep path and a cycle. Pages stay
 // small, ancestors remain attached and hidden branches never leak children.
 await db.exec(`insert into public_feed_posts(id,author_id)values('${id(100)}','${id(1)}');
 insert into public_feed_posts(id,author_id,parent_post_id,created_at)select ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'${id(1)}','${id(100)}',now()+i*interval '1 millisecond' from generate_series(101,650)i;`);
 await db.exec(`update public_feed_posts set poll_options=array['One','Two'] where id='${id(100)}';insert into public_feed_poll_votes values('${id(100)}','${id(1)}',1);select set_config('test.uid','${id(1)}',false)`);
 let cursor=null,total=0;
 do {
  const r=(await one(`select public_feed_conversation_page($1,$2,$3,100) as page`,[id(100),cursor?.created_at??null,cursor?.id??null])).page;
  assert.equal(r.root.id,id(100));assert.deepEqual(r.root.poll_counts,[0,1]);assert.equal(r.root.viewer_vote,1);assert.ok(r.rows.length<=100);total+=r.rows.length;
  assert.ok(r.rows.every(p=>!('image_path' in p)&&!('author_username' in p)));
  if(!r.has_more)break;cursor=r.cursor;
 }while(total<1000);
 assert.equal(total,550,'all replies page beyond the old 200 cap');
 await db.exec(`insert into public_feed_posts(id,author_id,parent_post_id)select ('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid,'${id(1)}',case when i=1000 then '${id(100)}'::uuid else ('00000000-0000-4000-8000-'||lpad((i-1)::text,12,'0'))::uuid end from generate_series(1000,1400)i;`);
 assert.equal((await one(`select public_feed_conversation_page('${id(1400)}',null,null,100) as page`)).page.root.id,id(100),'deep links resolve beyond twelve ancestors');
 await db.exec(`update public_feed_posts set hidden=true where id='${id(1000)}'`);
 assert.equal((await one(`select public_feed_conversation_page('${id(1400)}',null,null,100) as page`)).page.root,null,'hidden ancestor prevents visibility');
 await db.exec(`insert into public_feed_posts(id,author_id,parent_post_id)values('${id(1500)}','${id(1)}','${id(1500)}')`);
 assert.equal((await one(`select public_feed_conversation_page('${id(1500)}',null,null,100) as page`)).page.root,null,'cycle terminates safely');
 // Totals are scoped to the signed-in author and cover more than one page.
 await db.exec(`update public_feed_posts set view_count=7 where author_id='${id(1)}';select set_config('test.uid','${id(1)}',false)`);
 const aggregate=(await one(`select my_feed_totals() as totals`)).totals;
 const expected=await one(`select coalesce(sum(view_count),0)::int as views,count(*)::int as posts from public_feed_posts where author_id='${id(1)}'`);
 assert.equal(aggregate.post_views,expected.views);assert.equal(aggregate.posts,expected.posts);
 await db.exec(`select set_config('test.uid','${id(2)}',false)`);
 assert.equal((await one(`select my_feed_totals() as totals`)).totals.post_views,0,'no other author totals leak');
 assert.equal((await one(`select has_function_privilege('anon','my_feed_totals()','execute') as allowed`)).allowed,false);
 // Execute the actual deployed credit function and grants, without a gateway.
 await db.exec(`create table coins(user_id uuid primary key,balance integer default 0,updated_at timestamptz default now());
 create table coin_transactions(user_id uuid,transaction_type text,amount integer,description text,reference text,metadata jsonb);
 create function purchase_whisper_coins(integer,text) returns void language sql as $$select null::void$$;
 create function ensure_coin_wallet(target_user uuid) returns void language sql as $$insert into coins(user_id) values(target_user) on conflict do nothing$$;`);
 await db.exec(read('supabase/migrations/202611010007_payment_credit_guards.sql'));
 await db.exec(`select set_config('test.role','service_role',false)`);
 const credit=()=>one(`select credit_verified_payment('${id(3)}','verified-reference','NGN',100000,20) as balance`);
 assert.equal((await credit()).balance,20);assert.equal((await credit()).balance,20,'gateway/callback replay cannot double-credit');
 await assert.rejects(one(`select credit_verified_payment('${id(1)}','verified-reference','NGN',100000,20)`),/another account/);
 await db.exec(`select set_config('test.role','authenticated',false)`);
 await assert.rejects(credit(),/Not authorized/);
 const grants=await one(`select has_function_privilege('authenticated','credit_verified_payment(uuid,text,text,bigint,integer)','execute') as execute`);
 assert.equal(grants.execute,false,'client cannot call the credit RPC directly');
 for (const role of ['anon','authenticated']) {
  for (const table of ['coins','coin_transactions']) for (const action of ['INSERT','UPDATE','DELETE'])
   assert.equal((await one(`select has_table_privilege('${role}','${table}','${action}') as allowed`)).allowed,false);
  assert.equal((await one(`select has_function_privilege('${role}','purchase_whisper_coins(integer,text)','execute') as allowed`)).allowed,false,'old purchase placeholder cannot mint coins');
 }
 console.log('stability/security SQL: PASS (thread pages, deep ancestry, hidden branches, operator protection, verification events, credit replay and privileges)');
}finally{await db.close();}
