import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: notification ringing — install with npm i --no-save @electric-sql/pglite");
  process.exit(0);
}

const migration = readFileSync(
  new URL("../../supabase/migrations/202612310008_notification_ringing.sql", import.meta.url),
  "utf8",
);

// Minimal pre-202612310008 schema: post-007 notifications CHECK, legacy
// Creator Console objects present, writers from earlier migrations absent
// (008 recreates the ones it hardens).
const db = new PGlite();
const id = (n) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const [author, actor, friend, pushOff, mentioned, blocked, legacy] =
  [id(1), id(2), id(3), id(4), id(5), id(6), id(7)];
const post = (n) => `11111111-1111-4111-8111-1111111111${String(n).padStart(2, "0")}`;
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const count = async (user, type) => (await one(
  `select count(*)::int as n from public.notifications where user_id='${user}' and type='${type}'`)).n;

try {
  await db.exec(`
    create role anon login;
    create role authenticated login;
    create role service_role login bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.role() returns text language sql stable
      as $$ select nullif(current_setting('test.role', true), '') $$;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;

    create table public.profiles (
      id uuid primary key references auth.users(id) on delete cascade,
      username text,
      push_notifications boolean, notify_replies boolean,
      notify_feed_posts boolean, notify_calls boolean,
      notify_coin_transfers boolean, notify_friend_requests boolean,
      notify_likes boolean
    );
    create table public.notifications (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references auth.users(id) on delete cascade,
      type text not null check (type in ('message','friend_request',
        'friend_request_accepted','public_feed','whisper','reply',
        'coin_transfer','call','verification','like')),
      title text not null, body text, source_id uuid,
      metadata jsonb not null default '{}'::jsonb,
      is_read boolean not null default false,
      created_at timestamptz not null default now()
    );
    create unique index notifications_user_type_source_uniq
      on public.notifications (user_id, type, source_id) where source_id is not null;

    create table public.public_feed_posts (
      id uuid primary key, author_id uuid not null references public.profiles(id),
      body text not null, parent_post_id uuid references public.public_feed_posts(id),
      quote_post_id uuid references public.public_feed_posts(id),
      is_anonymous boolean not null default true, whisper_link text,
      author_role text not null default 'user',
      hidden boolean not null default false,
      image_path text, image_preview text,
      view_count integer not null default 0,
      created_at timestamptz not null default now(),
      expires_at timestamptz not null default now() + interval '30 days'
    );
    alter table public.public_feed_posts enable row level security;
    create table public.public_feed_reposts (
      post_id uuid not null references public.public_feed_posts(id) on delete cascade,
      user_id uuid not null references public.profiles(id) on delete cascade,
      created_at timestamptz not null default now(),
      primary key (post_id, user_id)
    );
    create table public.public_feed_notifications (
      id uuid primary key default gen_random_uuid(),
      post_id uuid not null, user_id uuid not null,
      is_read boolean not null default false,
      unique (post_id, user_id)
    );
    create table public.friends (
      user_id uuid not null, friend_id uuid not null, unique (user_id, friend_id)
    );
    create table public.blocked_users (
      user_id uuid not null, blocked_user_id uuid not null,
      unique (user_id, blocked_user_id)
    );
    create table public.user_bans (
      user_id uuid not null, active boolean not null default true, expires_at timestamptz
    );
    create function public.user_is_banned(target uuid) returns boolean
      language sql stable security definer set search_path = '' as $$
        select target is not null and exists (
          select 1 from public.user_bans b where b.user_id = target and b.active
            and (b.expires_at is null or b.expires_at > now())) $$;
    create table public.messages (
      id uuid primary key default gen_random_uuid(),
      recipient_id uuid, message text
    );
    create table public.call_logs (
      id uuid primary key default gen_random_uuid(),
      call_id uuid not null default gen_random_uuid(),
      conversation_id uuid, caller_id uuid, callee_id uuid,
      missed boolean not null default false
    );
    create table public.coin_transactions (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null, transaction_type text not null,
      amount integer not null, description text, reference text,
      metadata jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );
    create table public.edge_calls (fn text, payload jsonb);
    create function public.post_to_edge_function(fn text, payload jsonb)
      returns void language sql as $$
        insert into public.edge_calls values (fn, payload) $$;
    create function public.feed_post_available(p_id uuid) returns boolean
      language sql stable as $$ select p_id is not null $$;
    create function public.feed_public_rows(ids uuid[], full boolean)
      returns setof jsonb language sql stable as $$
        select jsonb_build_object('id', x) from unnest(ids) x $$;

    -- Legacy Creator Console, as 202609060001 left it.
    create table public.whisper_creator_emails (email text primary key, label text);
    create function public.is_whisper_creator(p_user_id uuid default auth.uid())
      returns boolean language sql stable as $$ select false $$;
    create function public.guard_public_feed_author_role() returns trigger
      language plpgsql as $$ begin
        if tg_op = 'UPDATE' and new.author_role is distinct from old.author_role then
          raise exception 'author_role cannot be changed after a post is created';
        end if;
        return new;
      end $$;
    create trigger guard_public_feed_author_role_trigger
      before insert or update on public.public_feed_posts
      for each row execute function public.guard_public_feed_author_role();
    create policy "Users can create own feed posts" on public.public_feed_posts
      for insert with check (
        auth.uid() = author_id
        and (coalesce(author_role, 'user') = 'user' or public.is_whisper_creator(auth.uid())));
    create function public.create_whisper_creator_post(text, text, text)
      returns jsonb language sql as $$ select '{}'::jsonb $$;
  `);

  await db.exec(`
    insert into auth.users values
      ('${author}','a@x'),('${actor}','b@x'),('${friend}','f@x'),
      ('${pushOff}','p@x'),('${mentioned}','m@x'),('${blocked}','k@x'),('${legacy}','l@x');
    insert into public.profiles (id, username) values
      ('${author}','author_one'),('${actor}','actor_one'),('${friend}','friend_one'),
      ('${pushOff}','pushoff_one'),('${mentioned}','mentioned_one'),
      ('${blocked}','blocked_one'),('${legacy}','operator_one');
    insert into public.friends values ('${author}','${friend}'), ('${author}','${pushOff}');
    update public.profiles set push_notifications = false where id = '${pushOff}';
    insert into public.public_feed_posts (id, author_id, body, is_anonymous, whisper_link, author_role)
      values ('${post(90)}', '${legacy}', 'legacy announcement', false, '/u/operator_one', 'whisper_creator');
  `);

  await db.exec(migration);
  await db.exec(migration); // re-runnable

  // --- Legacy creator removal ------------------------------------------------
  assert.equal((await one(
    `select to_regclass('public.whisper_creator_emails') as v`)).v, null);
  assert.equal((await one(
    `select to_regprocedure('public.is_whisper_creator(uuid)') as v`)).v, null);
  assert.equal((await one(
    `select to_regprocedure('public.create_whisper_creator_post(text,text,text)') as v`)).v, null);
  const legacyRow = await one(
    `select author_role, is_anonymous, whisper_link, body
       from public.public_feed_posts where id = '${post(90)}'`);
  assert.deepEqual(legacyRow, {
    author_role: "user", is_anonymous: true, whisper_link: null,
    body: "legacy announcement",
  }, "legacy creator post preserved anonymously, operator link stripped");
  const policy = await one(
    `select with_check from pg_policies
      where tablename = 'public_feed_posts' and policyname = 'Users can create own feed posts'`);
  assert.ok(!/is_whisper_creator/.test(policy.with_check), "insert policy creator-free");
  assert.match(policy.with_check, /author_role/, "client still cannot mint creator rows");
  const feedPageDef = (await one(
    `select pg_get_functiondef('public.profile_feed_page(uuid,integer,integer,text)'::regprocedure) as v`)).v;
  assert.ok(!/whisper_creator/.test(feedPageDef), "profile_feed_page exclusion removed");
  await db.exec(`select set_config('test.uid', '${legacy}', false)`);
  const ownPosts = (await db.query(
    `select id from public.profile_posts_for('${legacy}', 'whispers', 24, 0)`)).rows;
  assert.deepEqual(ownPosts.map((r) => r.id), [post(90)],
    "converted legacy post visible in profile_posts_for");
  await db.exec(`select set_config('test.uid', '', false)`);

  // --- Preference columns ------------------------------------------------------
  const prefs = (await db.query(
    `select column_name from information_schema.columns
      where table_name = 'profiles' and column_name like 'notify_%'
      order by column_name`)).rows.map((r) => r.column_name);
  for (const col of ["notify_reposts", "notify_quotes", "notify_mentions",
                     "notify_messages", "notify_whispers", "notify_verification"]) {
    assert.ok(prefs.includes(col), `${col} exists`);
  }

  // --- Friend-post fan-out -------------------------------------------------------
  await db.exec(`insert into public.public_feed_posts (id, author_id, body, is_anonymous)
                 values ('${post(1)}', '${author}', 'hello friends', true)`);
  assert.equal(await count(friend, "public_feed"), 1, "friend gets row");
  assert.equal(await count(pushOff, "public_feed"), 1,
    "push-off friend still gets the row (category gates row, global gates push)");
  const friendNote = await one(
    `select id, metadata from public.notifications
      where user_id = '${friend}' and type = 'public_feed'`);
  assert.equal(friendNote.metadata.author_id, undefined, "no author identity in metadata");
  assert.equal(friendNote.metadata.post_id, post(1));
  assert.equal(friendNote.metadata.route, `/public-feed?post=${post(1)}`);
  const batch = await one(
    `select payload from public.edge_calls where fn = 'notify-new-feed-post'`);
  assert.ok(batch, "batched push sent");
  assert.equal(batch.payload.post_id, post(1));
  assert.equal(batch.payload.author_id, undefined, "no author identity in payload");
  assert.deepEqual(batch.payload.recipients, [friend],
    "push subset excludes push_notifications=false");
  assert.deepEqual(batch.payload.notifications,
    [{ user_id: friend, notification_id: friendNote.id }],
    "payload carries each recipient's notification_id");

  // --- Repost ---------------------------------------------------------------------
  await db.exec(`insert into public.public_feed_reposts values ('${post(1)}', '${actor}')`);
  assert.equal(await count(author, "repost"), 1, "repost notifies author");
  const repostNote = await one(
    `select title, metadata from public.notifications where user_id='${author}' and type='repost'`);
  assert.equal(repostNote.title, "Someone reposted your whisper");
  assert.equal(repostNote.metadata.author_id, undefined);
  assert.equal(repostNote.metadata.type, "feed");
  assert.equal(repostNote.metadata.route, `/public-feed?post=${post(1)}`);
  await db.exec(`delete from public.public_feed_reposts where post_id='${post(1)}' and user_id='${actor}'`);
  assert.equal(await count(author, "repost"), 0, "un-repost purges unread");
  await db.exec(`insert into public.public_feed_reposts values ('${post(1)}', '${actor}')`);
  assert.equal(await count(author, "repost"), 0, "re-repost within the hour is cooled down");
  await db.exec(`update public.feed_notification_cooldowns
                    set last_notified_at = now() - interval '2 hours'`);
  await db.exec(`delete from public.public_feed_reposts where post_id='${post(1)}' and user_id='${actor}'`);
  await db.exec(`insert into public.public_feed_reposts values ('${post(1)}', '${actor}')`);
  assert.equal(await count(author, "repost"), 1, "re-repost after cooldown notifies");
  await db.exec(`insert into public.public_feed_reposts values ('${post(1)}', '${author}')`);
  assert.equal(await count(author, "repost"), 1, "self-repost silent");
  await db.exec(`update public.profiles set notify_reposts = false where id = '${author}'`);
  await db.exec(`insert into public.public_feed_reposts values ('${post(1)}', '${mentioned}')`);
  assert.equal(await count(author, "repost"), 1, "notify_reposts=false opts out");
  await db.exec(`update public.profiles set notify_reposts = null where id = '${author}'`);
  await db.exec(`insert into public.blocked_users values ('${author}', '${blocked}')`);
  await db.exec(`insert into public.public_feed_reposts values ('${post(1)}', '${blocked}')`);
  assert.equal(await count(author, "repost"), 1, "blocked reposter silent");

  // --- Quote ------------------------------------------------------------------------
  await db.exec(`insert into public.public_feed_posts (id, author_id, body, quote_post_id)
                 values ('${post(2)}', '${actor}', 'quoting this', '${post(1)}')`);
  assert.equal(await count(author, "quote"), 1, "quote notifies quoted author");
  const quoteNote = await one(
    `select metadata from public.notifications where user_id='${author}' and type='quote'`);
  assert.equal(quoteNote.metadata.author_id, undefined);
  assert.equal(quoteNote.metadata.post_id, post(2));
  assert.equal(quoteNote.metadata.quoted_post_id, post(1));
  assert.equal(quoteNote.metadata.route, `/public-feed?post=${post(2)}`);
  await db.exec(`insert into public.public_feed_posts (id, author_id, body, quote_post_id)
                 values ('${post(3)}', '${author}', 'self quote', '${post(1)}')`);
  assert.equal(await count(author, "quote"), 1, "self-quote silent");
  await db.exec(`update public.profiles set notify_quotes = false where id = '${author}'`);
  await db.exec(`insert into public.public_feed_posts (id, author_id, body, quote_post_id)
                 values ('${post(4)}', '${actor}', 'another quote', '${post(1)}')`);
  assert.equal(await count(author, "quote"), 1, "notify_quotes=false opts out");
  await db.exec(`update public.profiles set notify_quotes = null where id = '${author}'`);

  // --- Mention ------------------------------------------------------------------------
  await db.exec(`insert into public.public_feed_posts (id, author_id, body)
                 values ('${post(5)}', '${actor}',
                         'hi @mentioned_one and @mentioned_one and @actor_one and @nobody_here')`);
  assert.equal(await count(mentioned, "mention"), 1, "mention notifies once, deduped");
  assert.equal(await count(actor, "mention"), 0, "self-mention silent");
  const mentionNote = await one(
    `select title, metadata from public.notifications where user_id='${mentioned}' and type='mention'`);
  assert.equal(mentionNote.title, "Someone mentioned you");
  assert.equal(mentionNote.metadata.author_id, undefined, "anonymous author never identified");
  assert.equal(mentionNote.metadata.route, `/public-feed?post=${post(5)}`);
  await db.exec(`update public.profiles set notify_mentions = false where id = '${mentioned}'`);
  await db.exec(`insert into public.public_feed_posts (id, author_id, body)
                 values ('${post(6)}', '${actor}', 'again @mentioned_one')`);
  assert.equal(await count(mentioned, "mention"), 1, "notify_mentions=false opts out");
  await db.exec(`update public.profiles set notify_mentions = null where id = '${mentioned}'`);
  // Mention inside a reply routes to the thread root.
  await db.exec(`insert into public.public_feed_posts (id, author_id, body, parent_post_id)
                 values ('${post(7)}', '${actor}', 'replying @mentioned_one', '${post(1)}')`);
  assert.equal(await count(mentioned, "mention"), 2, "reply mention notifies");
  const replyMention = await one(
    `select metadata from public.notifications
      where user_id='${mentioned}' and type='mention' order by created_at desc, id desc limit 1`);
  assert.equal(replyMention.metadata.post_id, post(1), "reply mention opens root");

  // Mention cap: seven distinct handles, at most five rows.
  await db.exec(`
    insert into auth.users select ('00000000-0000-4000-8000-00000000010' || n)::uuid, 'cap' || n || '@x'
      from generate_series(1, 7) n;
    insert into public.profiles (id, username)
      select ('00000000-0000-4000-8000-00000000010' || n)::uuid, 'cap_user_' || n
        from generate_series(1, 7) n;
    insert into public.public_feed_posts (id, author_id, body)
      values ('${post(10)}', '${actor}',
              '@cap_user_1 @cap_user_2 @cap_user_3 @cap_user_4 @cap_user_5 @cap_user_6 @cap_user_7');
  `);
  assert.equal((await one(
    `select count(*)::int as n from public.notifications
      where type='mention' and source_id='${post(10)}'`)).n, 5, "mention fan-out capped at 5");

  // --- Reply ----------------------------------------------------------------------------
  assert.equal(await count(author, "reply"), 1, "reply notifies parent author");
  const replyNote = await one(
    `select metadata from public.notifications where user_id='${author}' and type='reply'`);
  assert.equal(replyNote.metadata.author_id, undefined, "replier identity stripped");
  assert.equal(replyNote.metadata.route, `/public-feed?post=${post(1)}`);
  await db.exec(`update public.profiles set push_notifications = false where id = '${author}'`);
  await db.exec(`insert into public.public_feed_posts (id, author_id, body, parent_post_id)
                 values ('${post(8)}', '${actor}', 'second reply', '${post(1)}')`);
  assert.equal(await count(author, "reply"), 2,
    "row written regardless of push_notifications");
  await db.exec(`update public.profiles
                    set push_notifications = null, notify_replies = false where id = '${author}'`);
  await db.exec(`insert into public.public_feed_posts (id, author_id, body, parent_post_id)
                 values ('${post(9)}', '${actor}', 'third reply', '${post(1)}')`);
  assert.equal(await count(author, "reply"), 2, "notify_replies=false opts out");
  await db.exec(`update public.profiles set notify_replies = null where id = '${author}'`);

  // --- Whisper ----------------------------------------------------------------------------
  const whisperId = "22222222-2222-4222-8222-222222222222";
  await db.exec(`insert into public.messages (id, recipient_id, message)
                 values ('${whisperId}', '${author}', 'a secret whisper')`);
  const whisperNote = await one(
    `select type, metadata, source_id from public.notifications
      where user_id='${author}' and metadata->>'type' = 'whisper'`);
  assert.equal(whisperNote.source_id, whisperId);
  assert.equal(whisperNote.metadata.whisper_id, whisperId);
  assert.equal(whisperNote.metadata.message_id, whisperId);
  assert.equal(whisperNote.metadata.route, `/notifications?whisperId=${whisperId}`);
  // Exception guard: a recipient with no auth row cannot fail the whisper.
  await db.exec(`insert into public.messages (recipient_id, message)
                 values ('99999999-9999-4999-8999-999999999999', 'orphan')`);
  assert.equal((await one(`select count(*)::int as n from public.messages`)).n, 2,
    "whisper insert survives notification failure");

  // --- Missed call --------------------------------------------------------------------------
  const conv = "33333333-3333-4333-8333-333333333333";
  await db.exec(`update public.profiles set notify_calls = false where id = '${author}'`);
  await db.exec(`insert into public.call_logs (conversation_id, caller_id, callee_id, missed)
                 values ('${conv}', '${actor}', '${author}', true)`);
  assert.equal((await one(
    `select count(*)::int as n from public.notifications
      where user_id='${author}' and metadata->>'type' = 'missed_call'`)).n, 0,
    "notify_calls=false gates the missed-call row");
  await db.exec(`update public.profiles set notify_calls = null where id = '${author}'`);
  const callId = "44444444-4444-4444-8444-444444444444";
  await db.exec(`insert into public.call_logs (id, conversation_id, caller_id, callee_id, missed)
                 values ('${callId}', '${conv}', '${actor}', '${author}', false)`);
  await db.exec(`update public.call_logs set missed = true where id = '${callId}'`);
  await db.exec(`update public.call_logs set missed = true where id = '${callId}'`);
  const missedNotes = (await db.query(
    `select metadata from public.notifications
      where user_id='${author}' and metadata->>'type' = 'missed_call'`)).rows;
  assert.equal(missedNotes.length, 1, "one missed-call row, transition only");
  assert.equal(missedNotes[0].metadata.route, `/chat/${conv}`);

  // --- Coins ----------------------------------------------------------------------------------
  for (const [type, amount] of [["grant", 50], ["purchase", 100], ["reward", 4],
                                ["transfer_in", 10], ["spend", -5], ["refund", 5]]) {
    await db.exec(`insert into public.coin_transactions (user_id, transaction_type, amount)
                   values ('${author}', '${type}', ${amount})`);
  }
  assert.equal(await count(author, "coin_transfer"), 3,
    "grant/purchase/reward ring; transfer_in/spend/refund do not");
  const coinBodies = (await db.query(
    `select body, metadata from public.notifications
      where user_id='${author}' and type='coin_transfer' order by body`)).rows;
  assert.deepEqual(coinBodies.map((r) => r.body),
    ["+100 Whisper Coins", "+4 Whisper Coins", "+50 Whisper Coins"]);
  assert.ok(coinBodies.every((r) => r.metadata.type === "coins" && r.metadata.route === "/premium"));

  // --- Type CHECK -------------------------------------------------------------------------------
  await db.exec(`insert into public.notifications (user_id, type, title)
                 values ('${author}', 'friend_request_accepted', 'accepted')`);
  await assert.rejects(db.query(
    `insert into public.notifications (user_id, type, title) values ('${author}', 'bogus', 'x')`),
    /check/i, "CHECK still a CHECK");

  console.log("sql notification ringing: repost/quote/mention/reply/friend-post/whisper/missed-call/coins writers, pref semantics, legacy creator removal, re-runnable");
} finally {
  await db.close();
}
