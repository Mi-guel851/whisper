-- Global anonymity for normal chats + a public-link identity gate.
--
-- POLICY CHANGE (behavioural, deliberate):
--   1. A normal chat NEVER shows a peer's real display name. The previous
--      "Reveal My Name" global/per-chat consent is retired: anonymity inside
--      chats is the default and only behaviour for web and native.
--   2. The public anonymous link (/u/<username>) opened by an OUTSIDE visitor
--      (a guest with no signed-in session) may show the owner's real name and
--      photo, but only if the owner explicitly opted in. A signed-in visitor
--      opening the same link inside the app always sees the anonymous handle.
--   3. Public feed posts keep their existing explicit-is_anonymous behaviour:
--      a post published with is_anonymous = false shows the author.
--
-- The gatewalls are enforced in the DATABASE, not in the client. A stale or
-- hostile web/native build cannot ask for a peer's real name, because no RPC
-- returns one anymore.
--
-- PREREQUISITES (do not apply this migration alone)
-- -------------------------------------------------
-- This migration CREATES its own objects, but it also READS objects that
-- earlier migrations create. Applying it to a database that has not applied
-- the anonymous-identity chain fails with a bare, unhelpful error:
--
--     ERROR: 42703: column p.anon_name does not exist
--     LINE 136: p.anon_name,
--
-- That error comes from public.public_link_identity_for() below. The function
-- is SECURITY DEFINER and PostgreSQL validates the body at CREATE time, so
-- the failure is raised while the migration runs. It means public.profiles
-- has no anon_name column -- i.e. 202608210001 was never applied.
--
-- Apply, in this order, before this migration:
--
--   202608210001_unique_identities.sql            profiles.anon_name,
--                                                  anon_name_serial,
--                                                  whisper_assign_anon_name
--   202608240001_stable_anon_names.sql            stable handle generator
--   202610210007_global_anonymous_names.sql        normalized unique index,
--                                                  handle repair + audit
--   202610210008_chat_name_consent.sql            chat_identities_for,
--                                                  chat_name_overrides,
--                                                  profile_global_name_visibility
--                                                  and the consent RPCs that
--                                                  this migration retires
--
-- The preflight block below checks for these and refuses to run with an
-- actionable message instead of the bare 42703.
--
-- Do NOT work around this by hand-adding a column. "alter table public.profiles
-- add column anon_name text" would leave the assigning trigger, the normalized
-- unique index and the consent RPCs absent, so the gate would run against
-- profiles with no handles. Apply the missing migrations instead.
-- See docs/anonymous-identity-rollout.md and
-- supabase/scripts/anonymity-migration-preflight.sql.
begin;

-- ---------------------------------------------------------------------------
-- 0. Preflight: refuse to run on a database that is missing a prerequisite.
-- ---------------------------------------------------------------------------
do $$
declare
  missing text[] := array[]::text[];
begin
  if not exists (
    select 1 from pg_attribute
     where attrelid = 'public.profiles'::regclass
       and attname = 'anon_name' and not attisdropped
  ) then
    missing := array_append(missing, 'public.profiles.anon_name (from 202608210001_unique_identities.sql)');
  end if;
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'chat_name_overrides'
  ) then
    missing := array_append(missing, 'public.chat_name_overrides (from 202610210008_chat_name_consent.sql)');
  end if;
  if not exists (
    select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relname = 'profile_global_name_visibility'
  ) then
    missing := array_append(missing, 'public.profile_global_name_visibility (from 202610210008_chat_name_consent.sql)');
  end if;
  if cardinality(missing) > 0 then
    raise exception using
      errcode = 'P0001',
      message = '202310005_global_anonymity_and_public_link_gate: missing prerequisites -- ' || array_to_string(missing, '; '),
      detail = 'Apply the anonymous-identity chain first (202608210001, 202608240001, 202610210007, 202610210008). Do not hand-add the columns: the handle trigger, the normalized unique index and the consent RPCs would still be missing. See docs/anonymous-identity-rollout.md and supabase/scripts/anonymity-migration-preflight.sql.',
      hint = 'supabase db push after confirming the linked project and the migration list.';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Owner preference for the public link.
-- ---------------------------------------------------------------------------
-- One row per owner. reveal_public_identity = true means "a visitor who
-- opens my link outside the app may see my real name and photo". Default
-- false: an account that never touched the setting stays anonymous
-- everywhere, including on its own shared link.
create table if not exists public.public_link_identity_visibility (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  reveal_public_identity boolean not null default false,
  updated_at timestamptz not null default now()
);

alter table public.public_link_identity_visibility enable row level security;
revoke all on public.public_link_identity_visibility from public, anon, authenticated;
-- Only the owner reads or writes their own preference. No client role can see
-- another account's row, so the table leaks no cross-account signal.
drop policy if exists "Owners manage public link identity visibility" on public.public_link_identity_visibility;
create policy "Owners manage public link identity visibility"
  on public.public_link_identity_visibility for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_touch_public_link_identity_updated_at'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_touch_public_link_identity_updated_at()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists public_link_identity_touch on public.public_link_identity_visibility;
create trigger public_link_identity_touch before update on public.public_link_identity_visibility
  for each row execute function public.whisper_touch_public_link_identity_updated_at();

-- Owner-only read of the setting (the client writes through the RPC below,
-- but a direct SELECT of one's own row is harmless and keeps the row usable
-- from PostgREST for a future settings screen).
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_public_link_identity_reveal'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.my_public_link_identity_reveal()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select v.reveal_public_identity
                    from public.public_link_identity_visibility v
                    where v.user_id = auth.uid()), false)
$$;
revoke all on function public.my_public_link_identity_reveal() from public, anon;
grant execute on function public.my_public_link_identity_reveal() to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_my_public_link_identity_reveal'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_my_public_link_identity_reveal(p_reveal boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
declare result boolean;
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  insert into public.public_link_identity_visibility (user_id, reveal_public_identity)
    values (auth.uid(), coalesce(p_reveal, false))
    on conflict (user_id) do update set reveal_public_identity = excluded.reveal_public_identity,
      updated_at = now();
  select v.reveal_public_identity into result
    from public.public_link_identity_visibility v where v.user_id = auth.uid();
  return result;
end $$;
revoke all on function public.set_my_public_link_identity_reveal(boolean) from public, anon;
grant execute on function public.set_my_public_link_identity_reveal(boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. The public-link identity gate.
-- ---------------------------------------------------------------------------
-- This is the ONLY way a real display name reaches a non-owner viewer.
--
-- Two independent conditions must BOTH hold, and the database checks both:
--   a) the caller is NOT signed in (auth.uid() is null) -- a signed-in reader
--      is inside the app and must keep seeing the anonymous handle; and
--   b) the owner has opted in via public_link_identity_visibility.
--
-- The function is granted to `anon` because guests are the only audience it
-- can ever answer for. An `authenticated` caller receives the anonymous
-- handle and null avatar, so a logged-in user can never de-anonymise someone
-- by opening their link. This is the gatewall that stops "click the link,
-- read the real name, then trace the anonymous name back to the username".
--
-- display_name is returned only when the gate opens. It is never written to
-- a client-visible table, never published to realtime, and never cached by
-- the clients (the web page reads it once, in memory, for the visit).
create or replace function public.public_link_identity_for(p_username text)
returns table (
  profile_id uuid,
  username text,
  anon_name text,
  display_name text,
  avatar_url text,
  bio text,
  public_identity_revealed boolean
)
language sql stable security definer set search_path = '' as $$
  select p.id,
    p.username,
    p.anon_name,
    case
      when auth.uid() is null
       and coalesce((select v.reveal_public_identity
                       from public.public_link_identity_visibility v
                       where v.user_id = p.id), false)
      then nullif(btrim(p.display_name), '')
      else null
    end,
    case
      when auth.uid() is null
       and coalesce((select v.reveal_public_identity
                       from public.public_link_identity_visibility v
                       where v.user_id = p.id), false)
      then p.avatar_url
      else null
    end,
    p.bio,
    (auth.uid() is null
      and coalesce((select v.reveal_public_identity
                      from public.public_link_identity_visibility v
                      where v.user_id = p.id), false))
  from public.profiles p
  where lower(p.username) = lower(p_username)
$$;
revoke all on function public.public_link_identity_for(text) from public;
grant execute on function public.public_link_identity_for(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Retire chat name reveal.
-- ---------------------------------------------------------------------------
-- chat_identities_for used to hand a participant the peer's real
-- display_name when consent allowed it. That is the whole mechanism this
-- change removes, so the function is redefined to never return a name. It
-- stays in place (with the same signature and grants) so that in-flight
-- clients get an empty/anon answer instead of a hard error, and so the
-- anon handle and the consent bookkeeping remain available for rendering.
--
-- The peer_display_name column is kept in the return type -- always NULL --
-- so an old client that reads the field gets NULL rather than a row-shape
-- error. Any client that still tries to display it will show the anonymous
-- handle instead.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'chat_identities_for'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.chat_identities_for(p_conversation_ids uuid[])
returns table (conversation_id uuid, peer_id uuid, peer_anon_name text,
  peer_display_name text, my_visibility text, my_global_reveal boolean)
language sql stable security definer set search_path = '' as $$
  select c.id,
    prof.id,
    prof.anon_name,
    null::text,  -- chat anonymity is global: a peer never sees a real name
    coalesce(my_choice.visibility, 'inherit'),
    coalesce(my_global.reveal_by_default, false)
  from public.conversations c
  join public.profiles prof on prof.id = case when c.user_a = auth.uid() then c.user_b else c.user_a end
  left join public.chat_name_overrides my_choice
    on my_choice.user_id = auth.uid() and my_choice.conversation_id = c.id
  left join public.profile_global_name_visibility my_global on my_global.user_id = auth.uid()
  where auth.uid() in (c.user_a, c.user_b)
    and c.id = any((coalesce(p_conversation_ids, '{}'::uuid[]))[1:100])
$$;
revoke all on function public.chat_identities_for(uuid[]) from public, anon;
grant execute on function public.chat_identities_for(uuid[]) to authenticated;

-- The writer side is retired too: a client must not be able to turn chat
-- reveal back on and have it take effect. The functions are replaced with
-- no-ops that fail loudly for the caller rather than silently persisting a
-- preference the server will ignore.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_global_name_reveal'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_global_name_reveal(p_reveal boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  raise exception 'Chat name reveal has been removed. Chat participants are always anonymous.'
    using errcode = '55000';
end $$;
revoke all on function public.set_global_name_reveal(boolean) from public, anon;
grant execute on function public.set_global_name_reveal(boolean) to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_chat_name_visibility'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_chat_name_visibility(p_conversation_id uuid, p_visibility text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  raise exception 'Chat name visibility settings have been removed. Chat participants are always anonymous.'
    using errcode = '55000';
end $$;
revoke all on function public.set_chat_name_visibility(uuid, text) from public, anon;
grant execute on function public.set_chat_name_visibility(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Grants: display_name must not be client-readable.
-- ---------------------------------------------------------------------------
-- The public-link gate reads display_name inside a SECURITY DEFINER
-- function, so the column no longer needs to be readable by any client
-- role. Removing the column grant means the gate cannot be bypassed by
-- selecting profiles.display_name directly, by an old client, or by a
-- hand-crafted PostgREST query.
--
-- `anon` keeps only the columns the public /u and feed clients need. Note
-- that `anon_name` is the anonymous handle and is intentionally public:
-- it is the handle, not an identity. `display_name` is the real name and is
-- not.
do $$ declare cols text; begin
  revoke select on table public.profiles from public, anon, authenticated;
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
      and column_name = any(array['id','username','anon_name','avatar_url','bio','created_at']);
  if cols is not null then execute format('grant select (%s) on public.profiles to anon', cols); end if;
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into cols
    from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
      and column_name = any(array[
        'id','username','anon_name','avatar_url','bio','created_at',
        'country_code','profile_completed','is_verified','verification_expires_at',
        'push_notifications','notify_feed_posts','notify_replies',
        'notify_friend_requests','notify_coin_transfers','notify_calls',
        'find_a_match_enabled','theme_preference','terms_accepted',
        'must_change_password','temp_password_set_at','verification_auto_renew'
      ]);
  if cols is not null then execute format('grant select (%s) on public.profiles to authenticated', cols); end if;
end $$;

-- The owner still reads and edits their own name through RPCs only.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_display_name'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.my_display_name()
returns text language sql stable security definer set search_path = '' as $$
  select p.display_name from public.profiles p where p.id = (select auth.uid())
$$;
revoke all on function public.my_display_name() from public, anon;
grant execute on function public.my_display_name() to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_my_display_name'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_my_display_name(p_name text)
returns text language plpgsql security definer set search_path = '' as $$
declare result text;
begin
  if auth.uid() is null then raise exception 'Not authenticated' using errcode = '42501'; end if;
  if length(btrim(coalesce(p_name,''))) > 80 then
    raise exception 'Display name must be at most 80 characters' using errcode = '22023';
  end if;
  update public.profiles p set display_name = nullif(btrim(p_name), '')
    where p.id = auth.uid() returning p.display_name into result;
  if not found then raise exception 'Profile not found' using errcode = 'P0002'; end if;
  return result;
end $$;
revoke all on function public.set_my_display_name(text) from public, anon;
grant execute on function public.set_my_display_name(text) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Realtime: display_name must not be in the profiles publication.
-- ---------------------------------------------------------------------------
do $$ begin
  if exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles') then
    alter publication supabase_realtime drop table public.profiles;
    alter publication supabase_realtime add table public.profiles (id, username, avatar_url, bio);
  end if;
end $$;

-- The public-link preference is published so an owner who flips it on one
-- device sees the switch update on another. The row carries only the owner
-- id and a boolean: no name, no profile data, and the RLS policy limits
-- SELECT to the owner. A peer watching the same table learns nothing.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'public_link_identity_visibility') then
      alter publication supabase_realtime drop table public.public_link_identity_visibility;
    end if;
    alter publication supabase_realtime add table public.public_link_identity_visibility (user_id, reveal_public_identity);
  end if;
end $$;

commit;
