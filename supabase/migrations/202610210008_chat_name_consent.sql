-- Normal-chat name consent. Anonymous whispers are intentionally unrelated.
-- The actual profiles.display_name is private by default, including /u and
-- public feed: a public read of that column by ID would defeat per-chat hide.
-- Existing public feed authors remain identifiable by the @username they
-- explicitly published, NOT by the private display_name. See rollout notes.
begin;

create table if not exists public.profile_global_name_visibility (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  reveal_by_default boolean not null default false
);
create table if not exists public.chat_name_overrides (
  user_id uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  visibility text not null check (visibility in ('reveal','hide')),
  primary key (user_id, conversation_id)
);
create index if not exists chat_name_overrides_conversation_idx on public.chat_name_overrides (conversation_id);

-- A name or preference change emits ONLY (user_id, version), never the name or
-- preference. Peers with an existing conversation may refetch their authorized
-- view; reconnect/focus also refetches. This table contains no secret identity.
create table if not exists public.chat_name_versions (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  version bigint not null default 1,
  updated_at timestamptz not null default now()
);

alter table public.profile_global_name_visibility enable row level security;
alter table public.chat_name_overrides enable row level security;
alter table public.chat_name_versions enable row level security;
revoke all on public.profile_global_name_visibility, public.chat_name_overrides,
  public.chat_name_versions from public, anon, authenticated;
grant select on public.chat_name_versions to authenticated;
drop policy if exists "Conversation peers can observe name invalidations" on public.chat_name_versions;
create policy "Conversation peers can observe name invalidations"
  on public.chat_name_versions for select to authenticated using (
    user_id = (select auth.uid())
    or exists (select 1 from public.conversations c
      where (c.user_a = (select auth.uid()) and c.user_b = user_id)
         or (c.user_b = (select auth.uid()) and c.user_a = user_id))
  );

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_notify_chat_name_change'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_notify_chat_name_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare who uuid;
begin
  who := case when tg_op = 'DELETE' then old.user_id else new.user_id end;
  insert into public.chat_name_versions (user_id) values (who)
    on conflict (user_id) do update set version = public.chat_name_versions.version + 1,
      updated_at = now();
  return null; -- AFTER trigger result is ignored
end $$;
drop trigger if exists global_name_changed on public.profile_global_name_visibility;
create trigger global_name_changed after insert or update or delete
  on public.profile_global_name_visibility for each row
  execute function public.whisper_notify_chat_name_change();
drop trigger if exists chat_name_changed on public.chat_name_overrides;
create trigger chat_name_changed after insert or update or delete
  on public.chat_name_overrides for each row
  execute function public.whisper_notify_chat_name_change();

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_notify_profile_name_change'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_notify_profile_name_change()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.display_name is distinct from old.display_name then
    insert into public.chat_name_versions (user_id) values (new.id)
    on conflict (user_id) do update set version = public.chat_name_versions.version + 1,
      updated_at = now();
  end if;
  return new;
end $$;
drop trigger if exists profile_name_changed on public.profiles;
create trigger profile_name_changed after update of display_name on public.profiles
  for each row execute function public.whisper_notify_profile_name_change();

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_display_name'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.my_display_name()
returns text language sql stable security definer set search_path = '' as $$
  select p.display_name from public.profiles p where p.id = (select auth.uid())
$$;
revoke all on function public.my_display_name() from public, anon;
grant execute on function public.my_display_name() to authenticated;

-- Onboarding still needs to restore the owner's phone/country after a partial
-- signup. Do not make phone_number/dial_code public just so an owner can read
-- them: authenticated can SELECT other profiles too. No user-id argument is
-- accepted, and this result must never be persisted in a shared profile cache.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_profile_contact'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.my_profile_contact()
returns table (country text, country_code text, dial_code text, phone_number text)
language sql stable security definer set search_path = '' as $$
  select p.country::text, p.country_code::text, p.dial_code::text, p.phone_number::text
  from public.profiles p where p.id = (select auth.uid())
$$;
revoke all on function public.my_profile_contact() from public, anon;
grant execute on function public.my_profile_contact() to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_my_display_name'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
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

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_global_name_reveal'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_global_name_reveal(p_reveal boolean)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_reveal is null then
    raise exception 'Invalid name preference' using errcode = '22023';
  end if;
  insert into public.profile_global_name_visibility (user_id, reveal_by_default)
    values (auth.uid(), p_reveal)
    on conflict (user_id) do update set reveal_by_default = excluded.reveal_by_default
    where public.profile_global_name_visibility.reveal_by_default is distinct from excluded.reveal_by_default;
  return p_reveal;
end $$;
revoke all on function public.set_global_name_reveal(boolean) from public, anon;
grant execute on function public.set_global_name_reveal(boolean) to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_chat_name_visibility'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_chat_name_visibility(p_conversation_id uuid, p_visibility text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or p_visibility is null
    or p_visibility not in ('inherit','reveal','hide') then
    raise exception 'Invalid name preference' using errcode = '22023';
  end if;
  if not exists (select 1 from public.conversations c where c.id = p_conversation_id
    and auth.uid() in (c.user_a, c.user_b)) then
    raise exception 'Conversation not found' using errcode = '42501';
  end if;
  if p_visibility = 'inherit' then
    delete from public.chat_name_overrides o where o.user_id = auth.uid()
      and o.conversation_id = p_conversation_id;
  else
    insert into public.chat_name_overrides (user_id, conversation_id, visibility)
      values (auth.uid(), p_conversation_id, p_visibility)
      on conflict (user_id, conversation_id) do update set visibility = excluded.visibility
      where public.chat_name_overrides.visibility is distinct from excluded.visibility;
  end if;
  return p_visibility;
end $$;
revoke all on function public.set_chat_name_visibility(uuid, text) from public, anon;
grant execute on function public.set_chat_name_visibility(uuid, text) to authenticated;

-- One bounded, indexed read for inbox/chat/profile. Definer privileges are
-- necessary because raw names cannot be SELECT-granted even to chat peers (a
-- column grant would expose names for EVERY accessible profile). No caller can
-- pass an arbitrary peer id: conversation membership is checked in the query.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'chat_identities_for'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.chat_identities_for(p_conversation_ids uuid[])
returns table (conversation_id uuid, peer_id uuid, peer_anon_name text,
  peer_display_name text, my_visibility text, my_global_reveal boolean)
language sql stable security definer set search_path = '' as $$
  select c.id,
    p.id,
    p.anon_name,
    case when coalesce(peer_choice.visibility,
      case when coalesce(peer_global.reveal_by_default, false) then 'reveal' else 'hide' end
    ) = 'reveal' then nullif(btrim(p.display_name), '') else null end,
    coalesce(my_choice.visibility, 'inherit'),
    coalesce(my_global.reveal_by_default, false)
  from public.conversations c
  join public.profiles p on p.id = case when c.user_a = auth.uid() then c.user_b else c.user_a end
  left join public.chat_name_overrides peer_choice
    on peer_choice.user_id = p.id and peer_choice.conversation_id = c.id
  left join public.profile_global_name_visibility peer_global on peer_global.user_id = p.id
  left join public.chat_name_overrides my_choice
    on my_choice.user_id = auth.uid() and my_choice.conversation_id = c.id
  left join public.profile_global_name_visibility my_global on my_global.user_id = auth.uid()
  where auth.uid() in (c.user_a, c.user_b)
    and c.id = any((coalesce(p_conversation_ids, '{}'::uuid[]))[1:100])
$$;
revoke all on function public.chat_identities_for(uuid[]) from public, anon;
grant execute on function public.chat_identities_for(uuid[]) to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_global_name_reveal'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.my_global_name_reveal()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select g.reveal_by_default from public.profile_global_name_visibility g
    where g.user_id = auth.uid()), false)
$$;
revoke all on function public.my_global_name_reveal() from public, anon;
grant execute on function public.my_global_name_reveal() to authenticated;

-- Table grants do NOT allow per-row hiding of one column. A table-level
-- REVOKE does NOT clear older column-level grants (the guest feed migration
-- explicitly granted display_name to anon). Remove BOTH types of privileges
-- before restoring only reviewed columns; own-name reads/edits use RPCs.
do $$ declare cols text; begin
  revoke select, insert, update on table public.profiles from public, anon, authenticated;
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns where table_schema = 'public' and table_name = 'profiles';
  if cols is null then raise exception 'profiles columns not found'; end if;
  execute format('revoke select (%1$s), insert (%1$s), update (%1$s) on public.profiles from public, anon, authenticated', cols);
  -- Guests see only fields the public /u/feed clients need, NEVER phone, push
  -- tokens, preferences, or private recovery material.
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
    and column_name = any(array['id','username','anon_name','avatar_url','bio','created_at']);
  if cols is not null then execute format('grant select (%s) on public.profiles to anon', cols); end if;
  -- An authenticated account can read *other* profiles. An inverse denylist
  -- would expose phone numbers, FCM tokens, recovery fields and future columns
  -- by default. Explicitly publish only fields used by existing clients;
  -- my_profile_contact() and my_display_name() handle owner-only reads.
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
  -- An allowlist for writes too: client inserts cannot smuggle another identity
  -- or acquire UPDATE on a new sensitive profile field by schema drift.
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
    and column_name = any(array[
      'id','username','bio','avatar_url','country','country_code','dial_code',
      'phone_number','profile_completed','push_notifications','fcm_token',
      'notify_feed_posts','notify_replies','notify_friend_requests',
      'notify_coin_transfers','notify_calls','find_a_match_enabled',
      'theme_preference','terms_accepted','verification_auto_renew',
      'last_active_at'
    ]);
  if cols is not null then execute format('grant insert (%s) on public.profiles to authenticated', cols); end if;
  -- Password reset's two flags may be cleared by their owner through the
  -- existing guard trigger, but must never be supplied by an INSERT.
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into cols
  from information_schema.columns where table_schema = 'public' and table_name = 'profiles'
    and column_name = any(array[
      'id','username','bio','avatar_url','country','country_code','dial_code',
      'phone_number','profile_completed','push_notifications','fcm_token',
      'notify_feed_posts','notify_replies','notify_friend_requests',
      'notify_coin_transfers','notify_calls','find_a_match_enabled',
      'theme_preference','terms_accepted','verification_auto_renew',
      'must_change_password','temp_password_set_at','last_active_at'
    ]);
  if cols is not null then execute format('grant update (%s) on public.profiles to authenticated', cols); end if;
end $$;

-- Realtime's RLS operates on rows, NOT individual columns: explicitly remove
-- display_name from the publication (including an installation with no list).
do $$ begin
  if exists (select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'profiles') then
    alter publication supabase_realtime drop table public.profiles;
    alter publication supabase_realtime add table public.profiles (id, username, avatar_url, bio);
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    -- Rerun-proof: re-adding a table already in the publication is 42710.
    if exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
      and schemaname = 'public' and tablename = 'chat_name_versions') then
      alter publication supabase_realtime drop table public.chat_name_versions;
    end if;
    alter publication supabase_realtime add table public.chat_name_versions (user_id, version);
  end if;
end $$;

-- A feed snapshot must never contain a chat name. The base feed migration
-- grants only the public fields (202610210004); keep that explicit allowlist
-- rather than restoring SELECT on image_path or any future secret column.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_feed_discard_display_name'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_feed_discard_display_name()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.author_display_name := null;
  return new;
end $$;
do $$ declare safe_columns text; publication_columns text; begin
  if to_regclass('public.public_feed_posts') is null then return; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public'
    and table_name = 'public_feed_posts' and column_name = 'author_display_name') then
    update public.public_feed_posts set author_display_name = null where author_display_name is not null;
    execute 'drop trigger if exists whisper_feed_discard_display_name on public.public_feed_posts';
    execute 'create trigger whisper_feed_discard_display_name before insert or update of author_display_name on public.public_feed_posts for each row execute function public.whisper_feed_discard_display_name()';
  end if;
  revoke select on public.public_feed_posts from public, anon, authenticated;
  -- Older column-level grants can outlive a table-level REVOKE. Clear every
  -- existing projection, including any legacy author_display_name grant.
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into safe_columns
    from information_schema.columns where table_schema = 'public' and table_name = 'public_feed_posts';
  if safe_columns is null then raise exception 'No feed columns found'; end if;
  execute format('revoke select (%s) on public.public_feed_posts from public, anon, authenticated', safe_columns);
  select string_agg(format('%I', column_name), ', ' order by ordinal_position) into safe_columns
    from information_schema.columns where table_schema = 'public' and table_name = 'public_feed_posts'
      and column_name = any(array[
        'id', 'author_id', 'body', 'whisper_link', 'created_at', 'expires_at',
        'parent_post_id', 'view_count', 'topic', 'image_preview', 'poll_options',
        'author_role', 'hidden', 'featured', 'quote_post_id', 'is_anonymous',
        'is_view_once', 'edited_at'
      ]);
  if safe_columns is null then raise exception 'No public feed columns found'; end if;
  execute format('grant select (%s) on public.public_feed_posts to anon, authenticated', safe_columns);
  -- Logical replication is not governed by the PostgREST column grants. Drop
  -- the whole-table publication entry before re-adding a safe projection.
  if exists (select 1 from pg_publication_tables where pubname='supabase_realtime'
    and schemaname='public' and tablename='public_feed_posts') then
    select string_agg(format('%I', column_name), ', ' order by ordinal_position) into publication_columns
      from information_schema.columns where table_schema = 'public' and table_name = 'public_feed_posts'
        and column_name = any(array[
          'id','author_id','body','whisper_link','created_at','expires_at',
          'parent_post_id','view_count','topic','image_preview','poll_options',
          'author_role','hidden','featured','quote_post_id','is_anonymous',
          'is_view_once','edited_at'
        ]);
    alter publication supabase_realtime drop table public.public_feed_posts;
    execute format('alter publication supabase_realtime add table public.public_feed_posts (%s)', publication_columns);
  end if;
end $$;
commit;
