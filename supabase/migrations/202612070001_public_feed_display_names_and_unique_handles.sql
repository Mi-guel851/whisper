-- Publicly attributed feed posts may reveal the author's chosen display name.
-- The profile column remains private: only a SECURITY DEFINER projection of
-- posts explicitly published with is_anonymous = false can return it.
begin;

do $$
begin
  if exists (
    select 1
      from public.profiles
     where username is not null and btrim(username) <> ''
     group by lower(btrim(username))
    having count(*) > 1
  ) then
    raise exception 'Cannot enforce unique usernames: duplicate handles differ only by case or whitespace. Resolve duplicate profiles.username values, then rerun this migration.';
  end if;
end $$;

-- Handles are URL identifiers, not display labels: ASCII letters, digits,
-- underscores and dots only, 3–24 characters, normalized to lowercase.
create unique index if not exists profiles_username_lower_unique
  on public.profiles (lower(btrim(username)))
  where username is not null and btrim(username) <> '';

-- Validate new handles without making an existing legacy handle block an
-- unrelated profile edit. NOT VALID CHECK constraints still re-check old rows
-- on every update, so the validator deliberately runs only when username is
-- inserted or actually changed.
create or replace function public.whisper_validate_profile_username()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.username is null then return new; end if;
  if tg_op = 'UPDATE' and new.username is not distinct from old.username then return new; end if;
  if new.username !~ '^[a-z0-9_.]{3,24}$' then
    raise exception 'Username must be 3-24 characters: lowercase letters, numbers, underscores and dots only'
      using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.whisper_validate_profile_username() from public, anon, authenticated;

drop trigger if exists profiles_validate_username on public.profiles;
create trigger profiles_validate_username
  before insert or update of username on public.profiles
  for each row execute function public.whisper_validate_profile_username();

create or replace function public.public_feed_display_names(p_post_ids uuid[])
returns table (post_id uuid, display_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select post.id, nullif(btrim(profile.display_name), '')
    from public.public_feed_posts as post
    join public.profiles as profile on profile.id = post.author_id
   where coalesce(post.is_anonymous, true) = false
     and post.id = any(coalesce(p_post_ids, array[]::uuid[]))
   limit 100
$$;

comment on function public.public_feed_display_names(uuid[]) is
  'Returns a real profile display name only for explicitly non-anonymous public feed posts; never exposes profiles.display_name directly.';
revoke all on function public.public_feed_display_names(uuid[]) from public;
grant execute on function public.public_feed_display_names(uuid[]) to anon, authenticated;

commit;
