import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
const db = new PGlite();
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const actor = n => db.exec(`select set_config('test.uid','${id(n)}',false)`);
const rows = async ids => (await db.query('select * from public.inbox_reaction_previews($1)', [ids])).rows;
const migration = readFileSync(new URL('../../supabase/migrations/202611180001_inbox_reaction_previews.sql', import.meta.url), 'utf8');
try {
  await db.exec(`create role authenticated; create role anon; create schema auth;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.uid', true),'')::uuid$$;
    grant usage on schema public,auth to authenticated,anon;
    create table conversations(id uuid primary key,user_a uuid,user_b uuid);
    create table direct_messages(id uuid primary key,conversation_id uuid references conversations(id),sender_id uuid,content text,is_view_once boolean default false,media_kind text,image_path text,image_viewed_at timestamptz,audio_path text,audio_viewed_at timestamptz);
    create table message_reactions(message_id uuid references direct_messages(id) on delete cascade,user_id uuid,emoji text,created_at timestamptz not null default now(),primary key(message_id,user_id));
    grant select on conversations,direct_messages,message_reactions to authenticated;
    grant insert,update,delete on message_reactions to authenticated;
    alter table conversations enable row level security;
    create policy participants on conversations for select to authenticated using(auth.uid() in(user_a,user_b));
    alter table direct_messages enable row level security;
    create policy messages on direct_messages for select to authenticated using(exists(select 1 from conversations c where c.id=conversation_id));
    alter table message_reactions enable row level security;
    create policy reactions_read on message_reactions for select to authenticated using(exists(select 1 from direct_messages m where m.id=message_id));
    create policy reactions_insert on message_reactions for insert to authenticated with check(user_id=auth.uid() and exists(select 1 from direct_messages m where m.id=message_id));
    create policy reactions_update on message_reactions for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());
    create policy reactions_delete on message_reactions for delete to authenticated using(user_id=auth.uid());
    insert into conversations values('${id(10)}','${id(1)}','${id(2)}'),('${id(11)}','${id(2)}','${id(3)}');
    insert into direct_messages values('${id(20)}','${id(10)}','${id(1)}','secret caption',true,null,'SECRET_URL',null,null,null),('${id(21)}','${id(11)}','${id(2)}','other chat',false,null,null,null,null,null);
    insert into message_reactions values('${id(20)}','${id(2)}','❤️','2026-01-01');`);
  await db.exec(migration); await db.exec(migration); // safely repeatable
  assert.equal((await db.query('select conversation_id from message_reactions')).rows[0].conversation_id, id(10));
  await db.exec('set role authenticated'); await actor(1);
  let result = await rows([id(10), id(11)]);
  assert.equal(result.length, 1); assert.equal(result[0].conversation_id, id(10));
  assert.equal(result[0].message.content, null); assert.equal(result[0].message.image_path, 'photo');
  assert.ok(!JSON.stringify(result).includes('SECRET_URL')); assert.ok(!JSON.stringify(result).includes('secret caption'));
  await actor(2);
  await db.query('update message_reactions set emoji=$1,created_at=$2,conversation_id=$3 where message_id=$4 and user_id=$5', ['😂','2099-01-01',id(11),id(20),id(2)]);
  result = await rows([id(10)]); assert.equal(result[0].emoji, '😂'); assert.equal(result[0].conversation_id, id(10));
  assert.ok(new Date(result[0].created_at).getFullYear() < 2099);
  const stamp = result[0].created_at;
  await db.query('update message_reactions set emoji=$1,created_at=$2 where message_id=$3 and user_id=$4', ['😂','2099-01-01',id(20),id(2)]);
  assert.deepEqual((await rows([id(10)]))[0].created_at, stamp, 'identical upserts never manufacture new activity');
  await actor(3); assert.deepEqual(await rows([id(10)]), []);
  await actor(2);
  await db.query('delete from message_reactions where message_id=$1 and user_id=$2', [id(20),id(2)]);
  assert.deepEqual(await rows([id(10)]), []);
  // Older clients omit the new derived column; the trigger fills it before
  // NOT NULL checks. A quiet chat survives a busy chat with 1,000 reactions.
  await db.exec('reset role');
  await db.exec(`insert into conversations values('${id(12)}','${id(1)}','${id(2)}');
    insert into direct_messages(id,conversation_id,sender_id,media_kind) values('${id(22)}','${id(12)}','${id(1)}','sticker');
    insert into direct_messages(id,conversation_id,sender_id,content)
    select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${id(10)}','${id(1)}','busy' from generate_series(100,1099) n;`);
  await db.exec('set role authenticated'); await actor(2);
  await db.query('insert into message_reactions(message_id,user_id,emoji) values($1,$2,$3)', [id(22),id(2),'❤️']);
  await db.exec(`insert into message_reactions(message_id,user_id,emoji)
    select ('00000000-0000-4000-8000-'||lpad(n::text,12,'0'))::uuid,'${id(2)}','😂' from generate_series(100,1099) n;`);
  result = await rows([id(10),id(12)]);
  assert.equal(result.length, 2); assert.equal(result.find(r=>r.conversation_id===id(12)).message.media_kind, 'sticker');
  await actor(1);
  await db.query('insert into message_reactions(message_id,user_id,emoji) values($1,$2,$3)', [id(20),id(1),'👍']);
  await assert.rejects(db.query('update message_reactions set message_id=$1 where message_id=$2 and user_id=$3', [id(21),id(20),id(1)]), /Message not available/);
  await db.exec('set role anon'); await assert.rejects(rows([id(10)]), /permission denied/);
  console.log('PASS: reaction previews, RLS/outsider isolation, safe protected summaries, authoritative timestamps, removal, idempotent migration');
} finally { await db.close(); }
