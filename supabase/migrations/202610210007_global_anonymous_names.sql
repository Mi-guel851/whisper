-- Anonymous handles are a database identity, never a client-side hash. Previous
-- migrations used a 7.56m-name FNV fallback and a case-sensitive unique index:
-- distinct UUIDs could render the same fallback, and case/whitespace variants
-- could both be stored. Apply during a maintenance window: the table lock keeps
-- concurrent writers out while duplicates are repaired and the index is built.
-- See docs/anonymous-identity-rollout.md for preflight and rollback.
begin;
lock table public.profiles in share row exclusive mode;

-- All accepted names are ASCII. C collation + trim/case-fold therefore gives a
-- deterministic normalization independent of the database's locale/ICU version.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_anon_key'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_anon_key(value text)
returns text language sql immutable strict set search_path = ''
as $$ select lower(btrim(value) collate "C") $$;
revoke all on function public.whisper_anon_key(text) from public;
grant execute on function public.whisper_anon_key(text) to authenticated, anon, service_role;

-- Never modulo the sequence after 7.56m: the old generator repeats at that
-- point. The extension is unbounded up to bigint max (sequence NO CYCLE).
-- Generated candidates are locked by normalized name BEFORE testing existence;
-- two transactions assigning the same pre-existing name cannot race past the
-- check. nextval is atomic; the normalized UNIQUE index is the final arbiter.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_next_anon_name'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_next_anon_name()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  n bigint;
  candidate text;
begin
  loop
    n := nextval('public.anon_name_serial'::regclass);
    candidate := case when n between 1 and 7560000
      then public.whisper_anon_name_for(n) else 'Ghost.' || n::text end;
    perform pg_advisory_xact_lock(hashtextextended('whisper-anon:' || public.whisper_anon_key(candidate), 0));
    if not exists (
      select 1 from public.profiles p
      where public.whisper_anon_key(p.anon_name) = public.whisper_anon_key(candidate)
    ) then return candidate; end if;
    -- A manually assigned/legacy name took this slot. Advance the sequence,
    -- rather than guessing an available suffix or imposing a fixed retry cap.
  end loop;
end $$;
revoke all on function public.whisper_next_anon_name() from public, anon, authenticated;
grant execute on function public.whisper_next_anon_name() to service_role;

-- This non-unique helper index makes the existence probe O(log n) even before
-- normalized duplicates are repaired. Without it a million NULL/duplicate
-- backfills would scan the table a million times.
create index if not exists profiles_anon_name_key_lookup
  on public.profiles (public.whisper_anon_key(anon_name));

-- Keep a restricted audit of changed handles so an operator can notify owners
-- or restore a particular non-conflicting old handle after investigation.
create table if not exists public.anon_name_remediations (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  old_name text,
  new_name text not null,
  changed_at timestamptz not null default now()
);
alter table public.anon_name_remediations enable row level security;
revoke all on table public.anon_name_remediations from public, anon, authenticated;
grant select on table public.anon_name_remediations to service_role;

-- A previous case-sensitive index may coexist with normalized duplicates.
-- Keep the earliest row's name; deterministic id ordering is a tie breaker.
create temporary table whisper_anon_repairs on commit drop as
  select p.id, p.anon_name as old_name from (
    select id, anon_name,
      row_number() over (
        partition by public.whisper_anon_key(anon_name)
        order by created_at nulls last, id
      ) as position
    from public.profiles where anon_name is not null
  ) p
  where p.position > 1
     or p.anon_name !~ '^[A-Za-z][A-Za-z0-9._-]{2,63}$';
insert into whisper_anon_repairs (id, old_name)
select id, null from public.profiles where anon_name is null;

-- Replace in place rather than temporarily clearing existing names: a
-- production schema may already have a NOT NULL constraint from an operator's
-- manual hardening. The generator sees the old name as occupied and advances;
-- it also sees each prior replacement within this transaction.
-- Set rows one at a time; profile inserts are blocked by the table lock.
do $$ declare row_id uuid; begin
  for row_id in select id from whisper_anon_repairs order by id loop
    update public.profiles set anon_name = public.whisper_next_anon_name() where id = row_id;
  end loop;
end $$;
insert into public.anon_name_remediations (user_id, old_name, new_name)
select r.id, r.old_name, p.anon_name
from whisper_anon_repairs r join public.profiles p on p.id = r.id
on conflict (user_id) do update set old_name = excluded.old_name,
  new_name = excluded.new_name, changed_at = now();

-- No UPDATE may silently rename an established identity. Owners cannot choose
-- or impersonate handles; privileged maintenance writes still meet the CHECK
-- and normalized unique index. Client-supplied handles on INSERT are ignored.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'whisper_assign_anon_name'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.whisper_assign_anon_name()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.anon_name is not null and new.anon_name is distinct from old.anon_name
       and coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'Anonymous names are assigned by Whisper' using errcode = '42501';
    end if;
    if new.anon_name is null then new.anon_name := public.whisper_next_anon_name(); end if;
    return new;
  end if;
  if new.anon_name is null or coalesce(auth.role(), '') in ('anon','authenticated') then
    new.anon_name := public.whisper_next_anon_name();
  end if;
  return new;
end $$;
drop trigger if exists profiles_assign_anon_name on public.profiles;
create trigger profiles_assign_anon_name
  before insert or update of anon_name on public.profiles
  for each row execute function public.whisper_assign_anon_name();

-- Rerun-proof: production may already hold this constraint from a run that
-- executed the file but died before the CLI recorded it (42710 on rerun).
do $$ begin
  alter table public.profiles
    add constraint profiles_anon_name_format
    check (anon_name ~ '^[A-Za-z][A-Za-z0-9._-]{2,63}$') not valid;
  begin
    alter table public.profiles validate constraint profiles_anon_name_format;
  exception when check_violation then
    raise warning 'profiles_anon_name_format left NOT VALID: legacy rows violate it (new writes still enforced).';
  end;
exception when duplicate_object then null;
end $$;
alter table public.profiles alter column anon_name set not null;
create unique index if not exists profiles_anon_name_normalized_unique
  on public.profiles (public.whisper_anon_key(anon_name));
drop index if exists public.profiles_anon_name_unique;
drop index if exists public.profiles_anon_name_key_lookup;
-- No broad UPDATE grant for handle changes or future private fields. Keep
-- existing clients' editable profile fields working, but require an explicit
-- review/grant before ANY newly added column becomes client-writable.
do $$ declare cols text; begin
  revoke update on table public.profiles from public, anon, authenticated;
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
  if cols is not null then
    execute format('grant update (%s) on public.profiles to authenticated', cols);
  end if;
end $$;
commit;
