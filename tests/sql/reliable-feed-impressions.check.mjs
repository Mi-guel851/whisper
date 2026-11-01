import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

// Execute the production migration and functions, with no counter triggers.
// This check is mandatory in prebuild, including Vercel's preview build.
const migration = readFileSync(new URL('../../supabase/migrations/202611010003_reliable_feed_impressions.sql', import.meta.url),'utf8');
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const value = async sql => (await db.query(sql)).rows[0];
try {
 await db.exec(`
 create role anon; create role authenticated; create role service_role;
 create schema auth; grant usage on schema auth,public to anon,authenticated,service_role;
 create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
 create function auth.role() returns text language sql stable as $$ select nullif(current_setting('test.role',true),'') $$;
 create table public.profiles(id uuid primary key);
 create table public.public_feed_posts(id uuid primary key,author_id uuid references profiles(id),parent_post_id uuid references public_feed_posts(id),
   created_at timestamptz default now(), expires_at timestamptz default now()+interval '1 day',hidden boolean default false,view_count integer default 0);
 create table public.blocked_users(user_id uuid,blocked_user_id uuid);
 create table public.public_feed_reports(post_id uuid,reporter_id uuid);
 create table public.messages(recipient_id uuid,created_at timestamptz default now());
 create table public.profile_views(profile_id uuid,created_at timestamptz default now());
 create table public.public_feed_likes(post_id uuid,created_at timestamptz default now());
 insert into public.profiles values('${id(1)}'),('${id(2)}');
 insert into public.public_feed_posts(id,author_id) values('${id(10)}','${id(1)}'),('${id(11)}','${id(1)}'),('${id(12)}','${id(1)}');
 `);
 await db.exec(migration);
 // Historical guest and signed-in ledger rows restore lost counters upwards.
 await db.exec(`insert into public_feed_post_views(post_id,viewer_id) values('${id(11)}','${id(2)}');
 insert into public_feed_post_guest_views(post_id,visitor_key) values('${id(11)}','historical');
 update public_feed_posts set view_count=80 where id='${id(12)}';`);
 await db.exec(migration);
 assert.equal((await value(`select view_count from public_feed_posts where id='${id(11)}'`)).view_count,2);
 assert.equal((await value(`select view_count from public_feed_posts where id='${id(12)}'`)).view_count,80);
 await db.exec(`select set_config('test.role','service_role',false)`);
 const record = async (post,event,{viewer=null,guest=id(9)}={}) => {
  const result=await db.query('select public.record_feed_view_events($1::jsonb,$2::uuid,$3::uuid) as receipt',
    [JSON.stringify([{postId:post,eventId:event}]),viewer,viewer?null:guest]);return result.rows[0].receipt;
 };
 const total=async()=> (await value(`select view_count from public_feed_posts where id='${id(10)}'`)).view_count;
 assert.equal((await record(id(10),id(100))).recorded,1,'guest increments without any ledger triggers');
 assert.equal((await record(id(10),id(100))).recorded,0,'same request is idempotent');
 assert.equal((await record(id(10),id(101))).recorded,0,'rapid duplicate surface suppressed');
 await db.exec(`update public_feed_impression_events set created_at=clock_timestamp()-interval '10 seconds'`);
 assert.equal((await record(id(10),id(101))).recorded,0,'lost cooldown receipt stays idempotent later');
 assert.equal((await record(id(10),id(102))).recorded,1,'later exposure by same guest counts');
 assert.equal((await record(id(10),id(103),{viewer:id(2)})).recorded,1,'signed-in viewer counts');
 assert.equal((await record(id(10),id(104),{viewer:id(1)})).recorded,1,'author actual view counts');
 assert.equal(await total(),4);
 const duplicate=await Promise.all([record(id(10),id(105),{guest:id(8)}),record(id(10),id(105),{guest:id(8)})]);
 assert.equal(duplicate.reduce((n,r)=>n+r.recorded,0),1,'concurrent retry counts only once');
 await db.exec(`update public_feed_posts set hidden=true where id='${id(10)}'`);
 assert.equal((await record(id(10),id(106),{guest:id(7)})).recorded,0,'hidden post excluded');
 await db.exec(`update public_feed_posts set hidden=false,expires_at=now()-interval '1 day' where id='${id(10)}'`);
 assert.equal((await record(id(10),id(107),{guest:id(7)})).recorded,0,'expired post excluded');
 await db.exec(`update public_feed_posts set expires_at=now()+interval '1 day' where id='${id(10)}';
 insert into blocked_users values('${id(1)}','${id(2)}');`);
 assert.equal((await record(id(10),id(108),{viewer:id(2)})).recorded,0,'both block directions enforced');
 await db.exec(`delete from blocked_users; insert into public_feed_reports values('${id(10)}','${id(2)}')`);
 assert.equal((await record(id(10),id(109),{viewer:id(2)})).recorded,0,'reported post excluded');
 await db.exec(`update public_feed_posts set parent_post_id='${id(11)}' where id='${id(10)}';update public_feed_posts set hidden=true where id='${id(11)}'`);
 assert.equal((await record(id(10),id(110),{guest:id(7)})).recorded,0,'hidden parent excludes reply');
 await db.exec(`update public_feed_posts set parent_post_id=null where id='${id(10)}';update public_feed_posts set hidden=false where id='${id(11)}';select set_config('test.uid','${id(1)}',false)`);
 const chart=await value('select sum(post_views)::integer as total from whisper_author_engagement(7)');
 assert.equal(chart.total,7,'daily chart includes historical guest, historical member and all counted events');
 await db.exec(migration);assert.equal(await total(),5,'rerun never double counts new or old ledgers');
 await db.exec(`select set_config('test.role','authenticated',false)`);
 await assert.rejects(record(id(10),id(111)),/Server recorder only/,'forged direct viewer calls rejected');
 await db.exec(`select set_config('test.uid','${id(2)}',false)`);
 assert.equal((await value('select sum(post_views)::integer as total from whisper_author_engagement(7)')).total,0,'chart scoped to authenticated author');
 const privileges=await value(`select has_function_privilege('anon','public.record_feed_view_events(jsonb,uuid,uuid)','execute') as guest,
 has_function_privilege('authenticated','public.record_feed_view_events_internal(jsonb,uuid,uuid)','execute') as private,
 has_table_privilege('authenticated','public.public_feed_impression_events','select') as ledger`);
 assert.equal(privileges.guest,false);assert.equal(privileges.private,false);assert.equal(privileges.ledger,false);
 console.log('reliable-feed-impressions SQL: PASS (guest/member/self/repeat/retry/cooldown/privacy/backfill/chart)');
} finally { await db.close(); }
