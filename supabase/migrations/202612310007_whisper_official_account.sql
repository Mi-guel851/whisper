-- ============================================================================
-- 202612310007_whisper_official_account.sql
--
-- The official Whisper account is a PLAIN REGULAR ACCOUNT. There is no
-- special identity baked into the database: no fixed display name, picture
-- or bio is written anywhere in this migration, and the claim path below
-- touches only the username, the badge rows and `is_verified`. Whatever
-- name/picture/bio the account shows is ordinary editable profile data,
-- set afterwards through normal profile editing by whoever operates it.
-- The only thing that marks the account as official is data: a row in
-- `official_accounts` plus an 'official' verification badge (rendered gold
-- by clients from the badge type alone).
--
-- WHAT THIS ADDS
--   1. `official_accounts` — the singleton claim registry. RLS on, no
--      client policies, no client grants: only the service role (and the
--      SECURITY DEFINER functions below) can see or change it.
--   2. 'official' as a verification badge type. It outranks white/blue/
--      legacy_blue in `membership_badge_type`, is returned verbatim (never
--      collapsed to blue) by `profile_badge_by_username` and
--      `verified_author_badges`, and is valid purely from the active badge
--      row + the claim row + not being banned — no membership tier is
--      required or consulted. `membership_sync_badge` needs no change: it
--      already derives `is_verified`/expiry from `membership_badge_type`,
--      and the official badge expiry is infinity.
--   3. `claim_whisper_official(uuid)` / `revoke_whisper_official(uuid)` —
--      service-role-only operator RPCs (see
--      docs/whisper-official-account.md for the runbook). Claim refuses to
--      steal: it fails if a different account is already official or if
--      another profile currently holds the username 'whisper'. It sets
--      `profiles.username = 'whisper'` (the one hardcoded string, and it
--      is a handle, not an identity) and grants the badge. Re-claiming the
--      same account is idempotent. Revoke removes the badge and the claim
--      row; the username stays where it is, and the normal tombstone
--      rules apply if the account later renames away.
--   4. Reserved-name exemption, narrowly scoped: 'whisper' (and only
--      'whisper') may be held by an account present in `official_accounts`.
--      The privilege comes from the claim row, never from the username
--      string itself, so no other reserved name opens up and nobody can
--      self-serve the handle. Every other rule of the 202612310006
--      validator (format, reserved list, tombstones, own-name no-op) is
--      preserved verbatim.
--   5. `official_account()` — public probe returning
--      {"user_id": ..., "username": ...} or null, for client redirects.
--      The username is read from the profile, not assumed.
--   6. Like notifications. Until now `public_feed_likes` had no
--      notification trigger, so authors were never told. An AFTER INSERT
--      trigger modelled on `notify_feed_reply` (202611220002) writes one
--      'like' notification per (post, liker): anonymous-style copy (the
--      liker is never named), metadata.type='feed' so the existing push
--      routing/collapse (feed-<postId>) applies unchanged, and an
--      exception guard so a notification failure can never roll back the
--      like itself. Unlike purges the still-unread notification.
--      `profiles.notify_likes` (null = opted in) is the opt-out; the row
--      is deliberately NOT gated on `push_notifications` — whether a push
--      is sent is the push layer's decision, the in-app row is the record.
--
-- WHAT THIS DELIBERATELY DOES NOT TOUCH
--   * Creator Console: removed by the NEXT migration
--     (202612310008_notification_ringing), not here, so this file stays a
--     self-contained claim+badge+like step. The official account needs
--     none of it — it posts as a regular non-anonymous user and its
--     posts carry author_role='user' like everyone else's.
--   * Admin announcements: the internal announcements system is left
--     alone; it is an operator tool, not the official account's voice.
--
-- APPLY ORDER: after 202612310006 (username availability / reserved names)
-- and therefore after the verification migrations it builds on
-- (202611020003, 202611050001). Until applied, nothing changes: there is
-- no official account, 'whisper' stays reserved for everyone, and likes
-- stay silent. Clients must treat an unknown badge type gracefully
-- before this lands, since profile_badge_by_username can then return
-- 'official'.
--
-- Re-runnable: create if not exists / or replace, constraint discovery
-- before re-adding, drop/create triggers.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. The claim registry. Singleton: the unique index on a constant makes a
--    second official account impossible at the schema level, not just by
--    convention in the claim RPC.
-- ---------------------------------------------------------------------------
create table if not exists public.official_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  claimed_at timestamptz not null default now(),
  note text
);
create unique index if not exists official_accounts_singleton
  on public.official_accounts ((true));
comment on table public.official_accounts is
  'The claimed official Whisper account (at most one row). Presence here is the whole privilege: it exempts the account from the reserved-username rule for ''whisper'' only and validates the ''official'' badge. No identity data is stored; name/picture/bio are ordinary profile fields.';
alter table public.official_accounts enable row level security;
revoke all on table public.official_accounts from public, anon, authenticated;
grant all on table public.official_accounts to service_role;

-- ---------------------------------------------------------------------------
-- 2. 'official' badge type.
--
-- The badge_type CHECK was declared inline in 202611020003, so its name is
-- whatever Postgres generated (conventionally
-- verification_badges_badge_type_check, but a repaired/renamed database
-- may differ). Discover every CHECK on the table whose definition mentions
-- badge_type and drop it, then re-add one named constraint with the wider
-- set. The status CHECK does not mention badge_type and is left alone.
-- Existing rows (blue/white/legacy_blue, plus official on a re-run) all
-- satisfy the wider set, so validation cannot fail on data.
-- ---------------------------------------------------------------------------
do $$
declare c record;
begin
  for c in
    select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where nsp.nspname = 'public'
       and rel.relname = 'verification_badges'
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%badge_type%'
  loop
    execute format('alter table public.verification_badges drop constraint %I', c.conname);
  end loop;
  alter table public.verification_badges
    add constraint verification_badges_badge_type_check
    check (badge_type in ('blue', 'white', 'legacy_blue', 'official'));
end $$;

-- Badge validity: the 202611050001 predicate verbatim, plus the official
-- branch. Official needs the active badge row, the claim row and no ban;
-- membership tier is not consulted and there is no application row.
create or replace function public.verification_badge_valid(p_user uuid, p_type text)
returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.verification_badges b
     where b.user_id = p_user and b.badge_type = p_type
       and b.status = 'active' and not public.user_is_banned(p_user)
       and (
         (b.is_legacy and b.expires_at > now())
         or (p_type = 'blue' and not b.is_legacy and b.application_id is not null
             and public.blue_badge_subscription(p_user) is not null)
         or (p_type = 'white' and b.expires_at > now()
             and public.membership_tier(p_user) = 'gold')
         or (p_type = 'official' and b.expires_at > now()
             and exists (select 1 from public.official_accounts o
                          where o.user_id = p_user))
       )
  )
$$;

-- Official outranks every membership badge.
create or replace function public.membership_badge_type(p_user uuid)
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when public.verification_badge_valid(p_user, 'official') then 'official'
    when public.verification_badge_valid(p_user, 'white') then 'white'
    when public.verification_badge_valid(p_user, 'blue') then 'blue'
    when public.verification_badge_valid(p_user, 'legacy_blue') then 'legacy_blue'
    else null end
$$;

-- 'official' and 'white' are returned verbatim; only the legacy blue is
-- still collapsed to 'blue', exactly as before.
create or replace function public.profile_badge_by_username(uname text)
returns text
language sql stable security definer set search_path = '' as $$
  select case
    when public.membership_badge_type(p.id) in ('official', 'white')
      then public.membership_badge_type(p.id)
    when public.membership_badge_type(p.id) is not null then 'blue'
    else null end
  from public.profiles p
  where lower(p.username) = lower(btrim(coalesce(uname, '')))
$$;

create or replace function public.verified_author_badges(ids uuid[])
returns table (user_id uuid, badge_type text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id,
         case when public.membership_badge_type(p.id) in ('official', 'white')
              then public.membership_badge_type(p.id) else 'blue' end,
         (select b.expires_at from public.verification_badges b
           where b.user_id = p.id
             and b.badge_type = public.membership_badge_type(p.id))
    from public.profiles p
   where p.id = any ((coalesce(ids, '{}'::uuid[]))[1:200])
     and public.membership_badge_type(p.id) is not null
$$;
-- public_feed_verified_author_badges delegates to the function above and
-- needs no change; membership_sync_badge likewise already works through
-- membership_badge_type (official expiry is infinity, which it copies
-- into profiles.verification_expires_at like any other badge).

revoke all on function public.verification_badge_valid(uuid, text)
  from public, anon, authenticated;
grant execute on function public.verification_badge_valid(uuid, text) to service_role;
revoke all on function public.membership_badge_type(uuid) from public;
grant execute on function public.membership_badge_type(uuid)
  to anon, authenticated, service_role;
revoke all on function public.profile_badge_by_username(text) from public;
grant execute on function public.profile_badge_by_username(text)
  to anon, authenticated, service_role;
revoke all on function public.verified_author_badges(uuid[]) from public;
grant execute on function public.verified_author_badges(uuid[])
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. Reserved-name exemption for the claimed account.
--
-- Same validator as 202612310006 with one addition: the reserved and
-- tombstone refusals are skipped when the new username is exactly
-- 'whisper' AND the profile's account holds the claim row. The exemption
-- is keyed to official_accounts membership, never to the string, and it
-- covers no other reserved name — the official account renaming to any
-- other reserved handle is refused like anyone else, and renaming away
-- from 'whisper' tombstones it via the existing reserve trigger.
--
-- The function also becomes SECURITY DEFINER: it reads username_reserved
-- (and now official_accounts), neither of which clients may select, so as
-- an invoker function the checks could only ever fail with a permission
-- error for a direct client update. Definer + empty search_path keeps
-- the checks themselves identical.
-- ---------------------------------------------------------------------------
create or replace function public.whisper_validate_profile_username()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_official_whisper boolean;
begin
  if new.username is null then return new; end if;
  if tg_op = 'UPDATE' and new.username is not distinct from old.username then return new; end if;
  if new.username !~ '^[a-z0-9_.]{3,24}$' then
    raise exception 'Username must be 3-24 characters: lowercase letters, numbers, underscores and dots only'
      using errcode = '22023';
  end if;
  v_official_whisper :=
    lower(btrim(new.username)) = 'whisper'
    and exists (select 1 from public.official_accounts o where o.user_id = new.id);
  if public.whisper_username_is_reserved(new.username) and not v_official_whisper then
    raise exception 'That username is reserved'
      using errcode = '23505';
  end if;
  if not v_official_whisper and exists (
    select 1 from public.username_reserved r
     where r.username = lower(btrim(new.username))
  ) then
    raise exception 'That username is already taken'
      using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function public.whisper_validate_profile_username()
  from public, anon, authenticated;

drop trigger if exists profiles_validate_username on public.profiles;
create trigger profiles_validate_username
  before insert or update of username on public.profiles
  for each row execute function public.whisper_validate_profile_username();

-- ---------------------------------------------------------------------------
-- 4. Claim / revoke / probe.
--
-- Operator-only. Execute is granted to service_role alone, and the body
-- re-checks the caller: a service-role JWT (auth.role()) or a direct
-- database session as postgres/supabase_admin (the SQL-editor runbook
-- path, where there is no JWT). session_user is used because inside a
-- SECURITY DEFINER function current_user is the function owner; a
-- PostgREST client session has session_user 'authenticator' and can
-- never satisfy either arm. An advisory lock serializes claim/revoke so
-- two operators cannot race the singleton.
-- ---------------------------------------------------------------------------
create or replace function public.claim_whisper_official(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text;
  v_badge_status text;
  v_replayed boolean;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'claim_whisper_official is service-role only'
      using errcode = '42501';
  end if;
  if p_user is null then
    raise exception 'claim_whisper_official requires a user id'
      using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('whisper_official_claim'));

  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'No auth user with id %', p_user using errcode = 'P0002';
  end if;

  select p.username into v_username
    from public.profiles p where p.id = p_user for update;
  if not found then
    raise exception 'User % has no profile yet; complete the profile first, then claim', p_user
      using errcode = 'P0002';
  end if;

  -- No silent steal, in either direction.
  if exists (select 1 from public.official_accounts o where o.user_id <> p_user) then
    raise exception 'The official account is already claimed by a different account; revoke it first'
      using errcode = '23505';
  end if;
  if exists (select 1 from public.profiles p
              where p.id <> p_user
                and lower(btrim(coalesce(p.username, ''))) = 'whisper') then
    raise exception 'Username ''whisper'' is held by another profile; resolve that account first'
      using errcode = '23505';
  end if;

  select b.status into v_badge_status
    from public.verification_badges b
   where b.user_id = p_user and b.badge_type = 'official'
   for update;
  v_replayed := exists (select 1 from public.official_accounts o where o.user_id = p_user)
    and lower(btrim(coalesce(v_username, ''))) = 'whisper'
    and v_badge_status = 'active';

  -- Claim row first: the username validator's exemption keys off it.
  insert into public.official_accounts (user_id)
  values (p_user)
  on conflict (user_id) do nothing;

  -- The handle is the only profile field claim ever writes. The old
  -- handle is tombstoned by the existing reserve trigger, as with any
  -- rename. Name/picture/bio are left exactly as the operator set them.
  if lower(btrim(coalesce(v_username, ''))) <> 'whisper' then
    update public.profiles set username = 'whisper' where id = p_user;
  end if;

  insert into public.verification_badges
    (user_id, badge_type, status, application_id, activated_at, expires_at, is_legacy)
  values (p_user, 'official', 'active', null, now(), 'infinity'::timestamptz, false)
  on conflict (user_id, badge_type) do update
    set status = 'active',
        expires_at = 'infinity'::timestamptz,
        suspension_reason = null,
        updated_at = now();

  if v_badge_status is distinct from 'active' then
    insert into public.verification_badge_events
      (user_id, badge_type, event, reason, metadata)
    values (p_user, 'official', 'official_granted',
            'Official account claimed by operator',
            jsonb_build_object('source', 'claim_whisper_official'));
  end if;

  perform public.membership_sync_badge(p_user);

  return jsonb_build_object(
    'success', true,
    'user_id', p_user,
    'username', 'whisper',
    'badge_type', 'official',
    'replayed', v_replayed
  );
end;
$$;
revoke all on function public.claim_whisper_official(uuid)
  from public, anon, authenticated;
grant execute on function public.claim_whisper_official(uuid) to service_role;

create or replace function public.revoke_whisper_official(p_user uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'revoke_whisper_official is service-role only'
      using errcode = '42501';
  end if;
  if p_user is null then
    raise exception 'revoke_whisper_official requires a user id'
      using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('whisper_official_claim'));

  if not exists (select 1 from public.official_accounts o where o.user_id = p_user) then
    return jsonb_build_object('success', true, 'user_id', p_user, 'revoked', false);
  end if;

  delete from public.verification_badges
   where user_id = p_user and badge_type = 'official';
  delete from public.official_accounts where user_id = p_user;
  insert into public.verification_badge_events
    (user_id, badge_type, event, reason, metadata)
  values (p_user, 'official', 'official_revoked',
          'Official account revoked by operator',
          jsonb_build_object('source', 'revoke_whisper_official'));

  -- The username is intentionally left as-is: the account keeps holding
  -- 'whisper' as a plain profile until it renames, at which point the
  -- reserve trigger tombstones the handle and the validator (no longer
  -- exempt) refuses it to everyone, including this account.
  select p.username into v_username from public.profiles p where p.id = p_user;
  if found then
    perform public.membership_sync_badge(p_user);
  end if;

  return jsonb_build_object(
    'success', true,
    'user_id', p_user,
    'username', v_username,
    'revoked', true
  );
end;
$$;
revoke all on function public.revoke_whisper_official(uuid)
  from public, anon, authenticated;
grant execute on function public.revoke_whisper_official(uuid) to service_role;

-- Public probe for redirects/deep links: {"user_id","username"} or null.
-- The username comes from the profile row, so a renamed official account
-- reports where it actually lives.
create or replace function public.official_account()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('user_id', o.user_id, 'username', p.username)
    from public.official_accounts o
    join public.profiles p on p.id = o.user_id
   order by o.claimed_at
   limit 1
$$;
comment on function public.official_account() is
  'The claimed official account as {"user_id","username"}, or null when unclaimed. Exposes nothing beyond the public handle.';
revoke all on function public.official_account() from public;
grant execute on function public.official_account()
  to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. Like notifications.
-- ---------------------------------------------------------------------------

-- Opt-out preference, null = opted in, mirroring notify_replies. Column
-- grants mirror that column's: authenticated may read/write its own row
-- (profiles RLS scopes the row); anon gets nothing.
alter table public.profiles add column if not exists notify_likes boolean;
comment on column public.profiles.notify_likes is
  'false = user opted out of like notifications; null/true = receive.';
grant select (notify_likes) on table public.profiles to authenticated;
grant insert (notify_likes) on table public.profiles to authenticated;
grant update (notify_likes) on table public.profiles to authenticated;

-- Accept the 'like' notification type (and, ahead of 202612310008 which
-- writes them, 'repost'/'quote'/'mention'; 'friend_request_accepted' is
-- included because 202612020001 already writes it — omitting it here
-- would make every friend-accept insert fail this CHECK and be
-- swallowed by that writer's exception guard). The type CHECK's name is
-- discovered, not assumed (it has been dropped/re-added under
-- notifications_type_check by several catch-up migrations, and on some
-- databases was left dropped entirely when legacy rows predated the
-- value set). Any CHECK whose definition mentions friend_request is the
-- type constraint. Re-adding follows the established catch-up pattern:
-- if pre-existing rows fall outside the widened set, the constraint is
-- left off with a notice rather than failing the migration — the like
-- inserts below are valid either way.
do $$
declare c record;
begin
  for c in
    select con.conname
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace nsp on nsp.oid = rel.relnamespace
     where nsp.nspname = 'public'
       and rel.relname = 'notifications'
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) ilike '%friend_request%'
  loop
    execute format('alter table public.notifications drop constraint %I', c.conname);
  end loop;
  if not exists (
    select 1 from public.notifications
     where not (type in ('message', 'friend_request', 'friend_request_accepted',
                         'public_feed', 'whisper', 'reply', 'coin_transfer',
                         'call', 'verification', 'like', 'repost', 'quote',
                         'mention'))
  ) then
    alter table public.notifications add constraint notifications_type_check
      check (type in ('message', 'friend_request', 'friend_request_accepted',
                      'public_feed', 'whisper', 'reply', 'coin_transfer',
                      'call', 'verification', 'like', 'repost', 'quote',
                      'mention'));
  else
    raise notice 'catch-up: notifications_type_check left dropped - existing rows predate its value set';
  end if;
end $$;

-- Per-(post, liker) dedupe already exists as the unique index on
-- (user_id, type, source_id) where source_id is not null
-- (202609100007/202610200004). Re-assert it fallback-safely: if legacy
-- duplicates somehow block it, warn and continue — the trigger's
-- on-conflict and cooldown below still bound duplicates.
do $$
begin
  create unique index if not exists notifications_user_type_source_uniq
    on public.notifications (user_id, type, source_id)
    where source_id is not null;
exception when others then
  raise warning 'notifications_user_type_source_uniq not created: %', sqlerrm;
end $$;

-- Relike cooldown ledger. Unlike purges the unread notification, so the
-- notifications table alone cannot remember "this pair was notified ten
-- minutes ago" — without a record, unlike/relike would re-notify (and
-- re-push) every cycle. This internal table is that record: one row per
-- (post, liker) pair ever notified, checked before inserting. A read
-- notification needs no ledger help (it is never purged, so the dedupe
-- index already refuses a second row), but the ledger is written for
-- every notification so the one-hour rule is uniform. Rows older than
-- the cooldown are pruned opportunistically for the recipient being
-- notified, keeping the table bounded by recent like activity.
create table if not exists public.feed_like_notification_cooldowns (
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  liker_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  last_notified_at timestamptz not null default now(),
  primary key (post_id, liker_id)
);
create index if not exists feed_like_notification_cooldowns_recipient_idx
  on public.feed_like_notification_cooldowns (recipient_id, last_notified_at);
comment on table public.feed_like_notification_cooldowns is
  'Internal one-hour relike cooldown ledger for like notifications. No client access.';
alter table public.feed_like_notification_cooldowns enable row level security;
revoke all on table public.feed_like_notification_cooldowns
  from public, anon, authenticated;
grant all on table public.feed_like_notification_cooldowns to service_role;

create or replace function public.notify_feed_like()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_author uuid;
  v_body text;
  v_source uuid;
  v_notification uuid;
begin
  -- A notification is a side effect; it must never fail the like.
  begin
    select p.author_id, p.body into v_author, v_body
      from public.public_feed_posts p
     where p.id = new.post_id;
    if v_author is null or v_author = new.user_id then
      return new;
    end if;

    if exists (
          select 1 from public.blocked_users b
           where (b.user_id = new.user_id and b.blocked_user_id = v_author)
              or (b.user_id = v_author and b.blocked_user_id = new.user_id)
        )
       or public.user_is_banned(new.user_id)
       or public.user_is_banned(v_author)
    then
      return new;
    end if;

    -- Category opt-out only. push_notifications is the push layer's
    -- gate, not this row's: the in-app record is written regardless.
    if exists (select 1 from public.profiles p
                where p.id = v_author
                  and p.notify_likes is not distinct from false) then
      return new;
    end if;

    if exists (select 1 from public.feed_like_notification_cooldowns c
                where c.post_id = new.post_id
                  and c.liker_id = new.user_id
                  and c.last_notified_at > now() - interval '1 hour') then
      return new;
    end if;

    -- Deterministic per-liker source id: one notification per
    -- (author, 'like', post+liker) via the dedupe index, however many
    -- times the like row is rewritten. The ':' separator keeps the two
    -- uuids unambiguous in the hash input.
    v_source := md5(new.post_id::text || ':' || new.user_id::text)::uuid;

    insert into public.notifications (user_id, type, title, body, source_id, metadata)
    values (
      v_author,
      'like',
      'Someone liked your whisper',
      left(v_body, 120),
      v_source,
      jsonb_build_object(
        'post_id', new.post_id,
        'postId', new.post_id::text,
        'type', 'feed',
        'route', '/public-feed?post=' || new.post_id::text
      )
    )
    on conflict do nothing
    returning id into v_notification;

    if v_notification is not null then
      delete from public.feed_like_notification_cooldowns
       where recipient_id = v_author
         and last_notified_at <= now() - interval '1 hour';
      insert into public.feed_like_notification_cooldowns
        (post_id, liker_id, recipient_id, last_notified_at)
      values (new.post_id, new.user_id, v_author, now())
      on conflict (post_id, liker_id) do update
        set recipient_id = excluded.recipient_id,
            last_notified_at = excluded.last_notified_at;
    end if;
  exception when others then
    null;
  end;
  return new;
end;
$$;
revoke all on function public.notify_feed_like() from public, anon, authenticated;

drop trigger if exists feed_like_notification_trigger on public.public_feed_likes;
create trigger feed_like_notification_trigger
  after insert on public.public_feed_likes
  for each row execute function public.notify_feed_like();

-- Unlike withdraws a notification the author has not seen yet. A read
-- one stays: it is history, and its presence is what dedupes a later
-- relike. The deterministic source id finds the row without needing the
-- post (which may itself be mid-cascade-delete).
create or replace function public.purge_feed_like_notification()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    delete from public.notifications n
     where n.type = 'like'
       and n.source_id = md5(old.post_id::text || ':' || old.user_id::text)::uuid
       and not n.is_read;
  exception when others then
    null;
  end;
  return old;
end;
$$;
revoke all on function public.purge_feed_like_notification()
  from public, anon, authenticated;

drop trigger if exists feed_like_notification_purge_trigger on public.public_feed_likes;
create trigger feed_like_notification_purge_trigger
  after delete on public.public_feed_likes
  for each row execute function public.purge_feed_like_notification();

notify pgrst, 'reload schema';

commit;
