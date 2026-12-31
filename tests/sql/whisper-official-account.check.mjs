import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
let PGlite;
try {
  ({ PGlite } = await import("@electric-sql/pglite"));
} catch {
  console.log("SKIP sql: whisper official account — install with npm i --no-save @electric-sql/pglite");
  process.exit(0);
}

const read = (name) =>
  readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8");
const usernameMigration = read("202612310006_username_availability.sql");
const migration = read("202612310007_whisper_official_account.sql");

// Minimal pre-202612310007 schema: only what the two migrations touch.
// verification_badges carries the original inline CHECK (generated name),
// notifications the pre-'like' type CHECK, exactly as production has them.
const db = new PGlite();
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const [op, other, author, liker, liker2, blocked] = [id(1), id(2), id(3), id(4), id(5), id(6)];
const post = "11111111-1111-4111-8111-111111111111";
const one = async (sql, params) => (await db.query(sql, params)).rows[0];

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
      display_name text, avatar_url text, bio text,
      is_verified boolean not null default false,
      verification_expires_at timestamptz,
      verification_auto_renew boolean not null default false,
      push_notifications boolean, notify_replies boolean
    );
    create unique index profiles_username_lower_unique
      on public.profiles (lower(username)) where username is not null;

    create table public.verification_badges (
      user_id uuid not null references auth.users(id) on delete cascade,
      badge_type text not null check (badge_type in ('blue','white','legacy_blue')),
      status text not null check (status in ('active','suspended','expired','revoked')),
      application_id uuid,
      activated_at timestamptz not null default now(),
      expires_at timestamptz not null,
      is_legacy boolean not null default false,
      suspension_reason text,
      updated_at timestamptz not null default now(),
      primary key (user_id, badge_type)
    );
    create table public.verification_badge_events (
      id bigint generated always as identity primary key,
      user_id uuid not null references auth.users(id) on delete cascade,
      badge_type text not null, event text not null,
      actor_id uuid, application_id uuid, reason text,
      metadata jsonb not null default '{}',
      created_at timestamptz not null default now()
    );
    create table public.notifications (
      id uuid primary key default gen_random_uuid(),
      user_id uuid not null references auth.users(id) on delete cascade,
      type text not null check (type in ('message','friend_request','public_feed',
        'whisper','reply','coin_transfer','call','verification')),
      title text not null, body text, source_id uuid,
      metadata jsonb not null default '{}'::jsonb,
      is_read boolean not null default false,
      created_at timestamptz not null default now()
    );
    create unique index notifications_user_type_source_uniq
      on public.notifications (user_id, type, source_id) where source_id is not null;

    create table public.public_feed_posts (
      id uuid primary key, author_id uuid not null references public.profiles(id),
      body text not null, hidden boolean not null default false,
      expires_at timestamptz not null default now() + interval '30 days'
    );
    create table public.public_feed_likes (
      post_id uuid not null references public.public_feed_posts(id) on delete cascade,
      user_id uuid not null references public.profiles(id) on delete cascade,
      created_at timestamptz not null default now(),
      primary key (post_id, user_id)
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
    create function public.membership_tier(p_user uuid) returns text
      language sql stable as $$ select null::text $$;
    create function public.blue_badge_subscription(p_user uuid) returns uuid
      language sql stable as $$ select null::uuid $$;
    -- Mirrors 202611020003 membership_sync_badge.
    create function public.membership_sync_badge(p_user uuid) returns void
      language plpgsql security definer set search_path = '' as $$
      declare v_type text; v_expiry timestamptz;
      begin
        perform 1 from public.profiles where id = p_user for update;
        v_type := public.membership_badge_type(p_user);
        if v_type is not null then
          select expires_at into v_expiry from public.verification_badges
           where user_id = p_user and badge_type = v_type;
          update public.profiles set is_verified = true, verification_expires_at = v_expiry
           where id = p_user;
        else
          update public.profiles set is_verified = false where id = p_user;
        end if;
      end $$;
  `);

  await db.exec(usernameMigration);
  await db.exec(migration);
  await db.exec(migration); // re-runnable

  await db.exec(`
    insert into auth.users values
      ('${op}','op@example.com'), ('${other}','other@example.com'),
      ('${author}','author@example.com'), ('${liker}','liker@example.com'),
      ('${liker2}','liker2@example.com'), ('${blocked}','blocked@example.com');
    insert into public.profiles (id, username, display_name, avatar_url, bio) values
      ('${op}', 'operator_temp', 'Operator Name', 'operator-picture', 'operator bio'),
      ('${other}', 'other_user', null, null, null),
      ('${author}', 'author_one', null, null, null),
      ('${liker}', 'liker_one', null, null, null),
      ('${liker2}', 'liker_two', null, null, null),
      ('${blocked}', 'blocked_one', null, null, null);
    insert into public.public_feed_posts (id, author_id, body)
      values ('${post}', '${author}', 'a whisper worth liking');
  `);

  // Before claiming: handle reserved for everyone, probe is null.
  assert.equal((await one("select public.official_account() as v")).v, null);
  await assert.rejects(
    db.query(`update public.profiles set username = 'whisper' where id = '${other}'`),
    /reserved/i, "whisper stays reserved pre-claim");

  // Claim: handle + badge only, identity fields untouched.
  const claimed = (await one(`select public.claim_whisper_official('${op}') as v`)).v;
  assert.deepEqual(
    { success: claimed.success, username: claimed.username, badge: claimed.badge_type, replayed: claimed.replayed },
    { success: true, username: "whisper", badge: "official", replayed: false });
  const opProfile = await one(
    `select username, display_name, avatar_url, bio, is_verified,
            verification_expires_at = 'infinity'::timestamptz as infinite
       from public.profiles where id = '${op}'`);
  assert.deepEqual(opProfile, {
    username: "whisper", display_name: "Operator Name",
    avatar_url: "operator-picture", bio: "operator bio",
    is_verified: true, infinite: true,
  }, "claim writes no identity fields");
  assert.equal((await one("select public.profile_badge_by_username('whisper') as v")).v,
    "official", "official badge returned verbatim, not collapsed to blue");
  assert.equal((await one(`select public.membership_badge_type('${op}') as v`)).v, "official");
  const authorBadges = (await db.query(
    `select user_id, badge_type from public.verified_author_badges(array['${op}','${other}']::uuid[])`)).rows;
  assert.deepEqual(authorBadges, [{ user_id: op, badge_type: "official" }]);
  assert.deepEqual((await one("select public.official_account() as v")).v,
    { user_id: op, username: "whisper" });

  // Idempotent re-claim; no second badge event.
  const replay = (await one(`select public.claim_whisper_official('${op}') as v`)).v;
  assert.equal(replay.replayed, true);
  assert.equal((await one(
    `select count(*)::int as n from public.verification_badge_events
      where user_id = '${op}' and event = 'official_granted'`)).n, 1);

  // No silent steal, and the exemption is narrow.
  await assert.rejects(db.query(`select public.claim_whisper_official('${other}')`),
    /already claimed by a different account/i);
  await assert.rejects(
    db.query(`update public.profiles set username = 'whisper' where id = '${other}'`),
    /reserved/i, "non-official still cannot take whisper");
  await assert.rejects(
    db.query(`update public.profiles set username = 'admin' where id = '${op}'`),
    /reserved/i, "official exemption covers whisper only, no other reserved name");

  // A stray official badge row without the claim row validates nothing.
  await db.exec(`insert into public.verification_badges
    (user_id, badge_type, status, expires_at)
    values ('${other}', 'official', 'active', 'infinity')`);
  assert.equal((await one(`select public.membership_badge_type('${other}') as v`)).v, null,
    "badge row alone, without claim row, is not official");
  await db.exec(`delete from public.verification_badges where user_id = '${other}'`);

  // Rename away tombstones the handle; re-claim restores it anyway.
  await db.exec(`update public.profiles set username = 'operator_away' where id = '${op}'`);
  await assert.rejects(
    db.query(`update public.profiles set username = 'whisper' where id = '${other}'`),
    /reserved|taken/i);
  await db.query(`select public.claim_whisper_official('${op}')`);
  assert.equal((await one(`select username from public.profiles where id = '${op}'`)).username,
    "whisper", "re-claim restores the handle over its own tombstone");

  // --- Like notifications ---------------------------------------------------
  const likeCount = async () => (await one(
    `select count(*)::int as n from public.notifications
      where user_id = '${author}' and type = 'like'`)).n;

  await db.exec(`insert into public.public_feed_likes values ('${post}', '${author}')`);
  assert.equal(await likeCount(), 0, "self-like never notifies");

  await db.exec(`insert into public.public_feed_likes values ('${post}', '${liker}')`);
  assert.equal(await likeCount(), 1, "like notifies the author");
  const note = await one(
    `select title, body, metadata, source_id::text as source_id
       from public.notifications where user_id = '${author}' and type = 'like'`);
  assert.equal(note.title, "Someone liked your whisper");
  assert.equal(note.body, "a whisper worth liking");
  assert.equal(note.metadata.type, "feed");
  assert.equal(note.metadata.postId, post);
  assert.equal(note.metadata.route, `/public-feed?post=${post}`);
  assert.equal(note.metadata.author_id, undefined, "liker identity never in recipient metadata");
  assert.equal(note.source_id,
    (await one(`select md5('${post}:${liker}')::uuid::text as v`)).v,
    "deterministic per-liker source id");

  // Unlike purges the unread row; immediate relike hits the cooldown.
  await db.exec(`delete from public.public_feed_likes where post_id = '${post}' and user_id = '${liker}'`);
  assert.equal(await likeCount(), 0, "unlike purges unread notification");
  await db.exec(`insert into public.public_feed_likes values ('${post}', '${liker}')`);
  assert.equal(await likeCount(), 0, "relike within the hour does not re-notify");

  // After the cooldown, unlike/relike notifies again.
  await db.exec(`update public.feed_like_notification_cooldowns
                    set last_notified_at = now() - interval '2 hours'`);
  await db.exec(`delete from public.public_feed_likes where post_id = '${post}' and user_id = '${liker}'`);
  await db.exec(`insert into public.public_feed_likes values ('${post}', '${liker}')`);
  assert.equal(await likeCount(), 1, "relike after the cooldown notifies again");

  // A read notification survives unlike and dedupes the relike.
  await db.exec(`update public.notifications set is_read = true
                  where user_id = '${author}' and type = 'like'`);
  await db.exec(`update public.feed_like_notification_cooldowns
                    set last_notified_at = now() - interval '2 hours'`);
  await db.exec(`delete from public.public_feed_likes where post_id = '${post}' and user_id = '${liker}'`);
  assert.equal(await likeCount(), 1, "read notification is history, not purged");
  await db.exec(`insert into public.public_feed_likes values ('${post}', '${liker}')`);
  assert.equal(await likeCount(), 1, "read notification dedupes relike");

  // Opt-out and blocks.
  await db.exec(`update public.profiles set notify_likes = false where id = '${author}'`);
  await db.exec(`insert into public.public_feed_likes values ('${post}', '${liker2}')`);
  assert.equal(await likeCount(), 1, "notify_likes=false opts out");
  await db.exec(`update public.profiles set notify_likes = null where id = '${author}'`);
  await db.exec(`insert into public.blocked_users values ('${author}', '${blocked}')`);
  await db.exec(`insert into public.public_feed_likes values ('${post}', '${blocked}')`);
  assert.equal(await likeCount(), 1, "blocked liker does not notify");

  // push_notifications does not gate the row.
  await db.exec(`update public.profiles set push_notifications = false where id = '${author}'`);
  await db.exec(`delete from public.public_feed_likes where post_id = '${post}' and user_id = '${liker2}'`);
  await db.exec(`insert into public.public_feed_likes values ('${post}', '${liker2}')`);
  assert.equal(await likeCount(), 2, "row written regardless of push_notifications");

  // Type CHECK widened but still a CHECK.
  await assert.rejects(db.query(
    `insert into public.notifications (user_id, type, title) values ('${author}', 'bogus', 'x')`),
    /check/i);

  // --- Revoke ----------------------------------------------------------------
  const revoked = (await one(`select public.revoke_whisper_official('${op}') as v`)).v;
  assert.deepEqual(
    { revoked: revoked.revoked, username: revoked.username },
    { revoked: true, username: "whisper" }, "revoke keeps the username");
  assert.equal((await one("select public.official_account() as v")).v, null);
  assert.equal((await one("select public.profile_badge_by_username('whisper') as v")).v, null);
  assert.equal((await one(`select is_verified from public.profiles where id = '${op}'`)).is_verified,
    false);
  assert.equal((await one(
    `select count(*)::int as n from public.verification_badge_events
      where user_id = '${op}' and event = 'official_revoked'`)).n, 1);
  const revokedAgain = (await one(`select public.revoke_whisper_official('${op}') as v`)).v;
  assert.equal(revokedAgain.revoked, false, "revoke is idempotent");

  // Holder still blocks a fresh claim until they rename away; then the
  // tombstone does not block the new claim.
  await assert.rejects(db.query(`select public.claim_whisper_official('${other}')`),
    /held by another profile/i);
  await db.exec(`update public.profiles set username = 'operator_final' where id = '${op}'`);
  await db.query(`select public.claim_whisper_official('${other}')`);
  assert.deepEqual((await one("select public.official_account() as v")).v,
    { user_id: other, username: "whisper" });

  // Client roles: probe is public, claim registry and RPCs are not.
  await db.exec("set role anon");
  assert.deepEqual((await one("select public.official_account() as v")).v,
    { user_id: other, username: "whisper" });
  await assert.rejects(db.query("select * from public.official_accounts"),
    /permission denied/i);
  await assert.rejects(db.query(`select public.claim_whisper_official('${author}')`),
    /permission denied/i);
  await db.exec("reset role");

  console.log("sql whisper official account: claim/revoke, badge tier, reserved exemption, like notifications with cooldown, re-runnable");
} finally {
  await db.close();
}
