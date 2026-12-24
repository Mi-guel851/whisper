/**
 * 24-hour direct-chat expiry (202612240001_dm_24h_expiry.sql).
 *
 * Verifies the four guarantees that make this more than a client timer:
 *   1. default ON for every profile, and either participant can opt out;
 *   2. restrictive RLS hides rows older than 24h from BOTH participants while
 *      both are opted in, and keeps them visible when either opts out;
 *   3. the sweep physically DELETEs expired rows (with media/alert cleanup)
 *      and never touches opted-out or fresh rows;
 *   4. the authenticated lazy sweep is scoped to the caller's conversations.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const scalar = async (sql, args = []) => {
  const row = (await db.query(sql, args)).rows[0];
  return row ? Object.values(row)[0] : undefined;
};
const actor = async (n) => db.exec(`select set_config('test.uid','${id(n)}',false);`);
const as = async (role, n) => {
  await db.exec(`set role ${role}; select set_config('test.role','${role}',false);`);
  await actor(n);
};

try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql stable security definer set search_path = '' as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    grant usage on schema auth,public,storage to authenticated,anon,service_role;

    create table public.profiles(id uuid primary key, chat_auto_delete_24h boolean not null default true);
    create table public.conversations(id uuid primary key, user_a uuid references profiles(id), user_b uuid references profiles(id));
    create table public.direct_messages(
      id uuid primary key default gen_random_uuid(),
      conversation_id uuid references conversations(id) on delete cascade,
      sender_id uuid,
      content text,
      created_at timestamptz not null default clock_timestamp(),
      read_at timestamptz,
      image_path text,
      audio_path text,
      media_url text
    );
    grant select on public.conversations to authenticated;
    alter table public.direct_messages enable row level security;
    grant select, update on public.direct_messages to authenticated;
    grant select, insert, update on public.profiles to authenticated;
    -- The existing membership SELECT policy (its name is deliberately unlike
    -- anything the new migration knows about).
    create policy "Members read their thread" on public.direct_messages for select
      using (exists (select 1 from public.conversations c where c.id = conversation_id and auth.uid() in (c.user_a, c.user_b)));

    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    create table public.cloudinary_deletion_queue(url text primary key, queued_at timestamptz not null default now());
    alter table public.cloudinary_deletion_queue enable row level security;
    create table public.notifications(id uuid primary key default gen_random_uuid(), user_id uuid, type text, source_id uuid);
    create table public.pinned_messages(id uuid primary key default gen_random_uuid(), message_id uuid references public.direct_messages(id) on delete cascade);
    create table public.message_reactions(message_id uuid references public.direct_messages(id) on delete cascade, user_id uuid, emoji text, primary key(message_id, user_id));

    insert into public.profiles(id,chat_auto_delete_24h) values
      ('${id(1)}',true),('${id(2)}',true),('${id(3)}',true),('${id(4)}',false);
    -- 10: both default ON. 11: user 2 opts out. 12: user 4 opts out. 13: fresh both ON.
    insert into public.conversations(id,user_a,user_b) values
      ('${id(10)}','${id(1)}','${id(2)}'),
      ('${id(11)}','${id(1)}','${id(4)}'),
      ('${id(12)}','${id(3)}','${id(4)}'),
      ('${id(13)}','${id(1)}','${id(3)}');
    insert into public.direct_messages(id,conversation_id,sender_id,content,created_at,image_path,audio_path,media_url) values
      ('${id(20)}','${id(10)}','${id(1)}','Old chat','2026-12-20 12:00:00+00','https://res.cloudinary.com/demo/image/upload/expired.jpg','${id(10)}/expired.m4a','https://res.cloudinary.com/demo/image/upload/shared-sticker.gif'),
      ('${id(21)}','${id(11)}','${id(1)}','Kept by opt-out','2026-12-20 12:00:00+00',null,null,null),
      ('${id(22)}','${id(12)}','${id(3)}','Kept by other side','2026-12-20 12:00:00+00',null,null,null),
      ('${id(23)}','${id(13)}','${id(1)}','Fresh',clock_timestamp(),null,null,null);
    insert into storage.objects(bucket_id,name) values
      ('voice-messages','${id(10)}/expired.m4a'),
      ('voice-messages','${id(11)}/kept.m4a');
    insert into public.notifications(user_id,type,source_id) values
      ('${id(2)}','message','${id(20)}'),
      ('${id(2)}','message','${id(21)}');
    insert into public.pinned_messages(message_id) values ('${id(20)}'),('${id(21)}');
    insert into public.message_reactions(message_id,user_id,emoji) values ('${id(20)}','${id(2)}','❤️');
    grant all on all tables in schema public,storage to service_role;
  `);

  await db.exec(readFileSync(new URL("../../supabase/migrations/202612240001_dm_24h_expiry.sql", import.meta.url), "utf8"));


  // 1. Default ON, explicit OFF sticks, and account owners can flip it.
  assert.equal(await scalar("select chat_auto_delete_24h from profiles where id=$1", [id(1)]), true);
  assert.equal(await scalar("select chat_auto_delete_24h from profiles where id=$1", [id(4)]), false);
  await as("authenticated", 4);
  await db.query("update profiles set chat_auto_delete_24h=true where id=$1", [id(4)]);
  assert.equal(await scalar("select conversation_auto_delete_24h($1) as value", [id(12)]), true);
  await db.query("update profiles set chat_auto_delete_24h=false where id=$1", [id(4)]);
  assert.equal(await scalar("select conversation_auto_delete_24h($1) as value", [id(12)]), false);
  // Non-participants cannot probe someone else's setting.
  assert.equal(await scalar("select conversation_auto_delete_24h($1) as value", [id(13)]), false);

  // 2. Restrictive RLS: expired rows of opted-in chats are invisible to both
  //    participants, while opted-out and fresh messages remain readable.
  for (const uid of [1, 2]) {
    await as("authenticated", uid);
    const visible = (await db.query("select id from direct_messages order by id")).rows.map((r) => r.id);
    assert.ok(!visible.includes(id(20)), `user ${uid} cannot see expired chat`);
  }
  for (const uid of [1, 3]) {
    await as("authenticated", uid);
    assert.ok((await db.query("select id from direct_messages where id=$1", [id(23)])).rows.length === 1,
      `user ${uid} sees fresh chat`);
  }
  // Both sides of each opted-out chat still see its older messages.
  for (const [msg, participants] of [[id(21), [1, 4]], [id(22), [3, 4]]]) {
    for (const uid of participants) {
      await as("authenticated", uid);
      assert.ok((await db.query("select id from direct_messages where id=$1", [msg])).rows.length === 1,
        `user ${uid} keeps opted-out message ${msg.slice(-4)}`);
    }
  }

  // Native local cache purge boundary: only opted-in conversations of the caller.
  await as("authenticated", 1);
  assert.deepEqual(
    (await db.query("select chat_expiry_conversation_ids() as value")).rows[0].value.sort(),
    [id(10), id(13)].sort(),
    "only both-opted-in conversations of user 1 are on the 24h clock"
  );

  // Authenticated clients cannot call the global sweep.
  await assert.rejects(db.query("select sweep_expired_direct_messages()"), /permission denied/);

  // 3. Lazy sweep scoped to user 3: only user 3's expired, opted-in rows go.
  //    (Conversation 12 is opted out; 13 is fresh; 10 belongs to users 1 & 2.)
  await as("authenticated", 3);
  assert.equal(await scalar("select sweep_my_expired_direct_messages() as value"), 0);

  // 4. Global sweep deletes expired opted-in rows and reaps their assets.
  await as("service_role", 0);
  assert.equal(await scalar("select count(*)::int as value from direct_messages"), 4, "nothing deleted yet");
  assert.equal(await scalar("select sweep_expired_direct_messages() as value"), 1);
  assert.equal(await scalar("select count(*)::int as value from direct_messages where id=$1", [id(20)]), 0, "row left the database");
  assert.equal(await scalar("select count(*)::int as value from pinned_messages where message_id=$1", [id(20)]), 0, "pins cascade");
  assert.equal(await scalar("select count(*)::int as value from message_reactions where message_id=$1", [id(20)]), 0, "reactions cascade");
  assert.equal(await scalar("select count(*)::int as value from public.notifications where source_id=$1", [id(20)]), 0, "stale alert removed");
  assert.equal(await scalar("select count(*)::int as value from public.notifications where source_id=$1", [id(21)]), 1, "kept chat alert stays");
  assert.equal(await scalar("select count(*)::int as value from cloudinary_deletion_queue where url=$1", ["https://res.cloudinary.com/demo/image/upload/expired.jpg"]), 1, "Cloudinary asset queued");
  assert.equal(await scalar("select count(*)::int as value from storage.objects where name=$1", [`${id(10)}/expired.m4a`]), 0, "voice note removed from storage");
  assert.equal(await scalar("select count(*)::int as value from storage.objects where name=$1", [`${id(11)}/kept.m4a`]), 1, "kept voice note stays");
  assert.equal(await scalar("select count(*)::int as value from direct_messages"), 3, "opted-out and fresh chats survive");
  assert.equal(await scalar("select sweep_expired_direct_messages() as value"), 0, "idempotent");

  // 5. Turning the setting back ON makes old kept rows expirable.
  await as("authenticated", 4);
  await db.query("update profiles set chat_auto_delete_24h=true where id=$1", [id(4)]);
  await as("authenticated", 2);
  await db.query("update profiles set chat_auto_delete_24h=true where id=$1", [id(2)]);
  await as("service_role", 0);
  assert.equal(await scalar("select sweep_expired_direct_messages() as value"), 2);
  assert.equal(await scalar("select count(*)::int as value from direct_messages"), 1, "only the fresh message remains");
  assert.equal(await scalar("select id from direct_messages"), id(23));

  console.log("dm-24h-expiry: ok");
} finally {
  await db.close();
}
