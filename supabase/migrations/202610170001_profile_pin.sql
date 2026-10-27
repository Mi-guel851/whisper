-- A pinned whisper: the one post an account puts first on its profile.
--
-- WHAT THIS IS FOR
--
-- X pins one post to the top of a profile — the account decides what a stranger
-- reads first, instead of leaving it to recency. Whisper had nowhere to put that
-- choice. This table is the choice.
--
-- WHY NOT A COLUMN ON `profiles`
--
-- 202609100002 replaced the client's table-wide grants with per-column grants,
-- captured from `information_schema.columns` at the moment it ran. A column
-- added afterwards is not in that list, so `pinned_post_id` on `profiles` would
-- have to be handed back to the client with `grant update (pinned_post_id) on
-- public.profiles to authenticated` — a write path whose blast radius is decided
-- by a grant written in a different file, years apart, for the same table that
-- holds the bio and the username. A row in its own table makes the client's
-- write scope exactly this: the pin.
--
-- WHY NOT STORAGE ON THE DEVICE
--
-- A pin is a statement to other people. It has to be readable by whoever opens
-- the profile, on whatever device, so it is a server row or it is nothing.
--
-- ONE PIN PER ACCOUNT, AS A CONSTRAINT
--
-- `user_id` is the primary key, so "pinning a second whisper replaces the first"
-- is not a rule the client is trusted to remember; a second insert either
-- conflicts or, in an upsert, moves the row. Two pins cannot coexist even if two
-- clients race.
--
-- THE PIN CANNOT OUTLIVE ITS WHISPER
--
-- `post_id` cascades on delete, so deleting the whisper deletes the pin with it.
-- Expiry needs no cascade: `public_feed_posts` only shows rows where
-- `expires_at > now()`, and that policy applies to the subquery below too, so an
-- expired whisper stops being pinnable and stops resolving from the moment its
-- 24 hours are up. Whisper's posts expire in 24 hours (202608080001) and no
-- client can extend that, which means a pin here lasts exactly as long as the
-- whisper does — unlike X's, which is the price of an ephemeral feed. The UI
-- says so rather than implying otherwise.
--
-- OWNERSHIP IS CHECKED AGAINST THE POST, NOT JUST THE PIN
--
-- `auth.uid() = user_id` says whose pin row this is; on its own it would let any
-- signed-in client pin *anyone's* post to its own profile, which is a way to
-- draft other people's whispers into your profile as your own headline. The
-- `exists` clause is what makes the pinned whisper the account's own.

create table if not exists public.profile_pins (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  post_id uuid not null references public.public_feed_posts(id) on delete cascade,
  pinned_at timestamptz not null default now(),
  -- Mirrors the feed's own window so a stale row can be identified in a query
  -- without a join; the row itself stays until the whisper is deleted.
  expires_at timestamptz not null
);

/* The profile reads its subject's pin by author, and the delete cascade needs an
   index on the referencing side. */
create index if not exists profile_pins_post_idx on public.profile_pins (post_id);

alter table public.profile_pins enable row level security;

/* Anyone can see whose profile opens with what — that is what "pinned" means. */
drop policy if exists "Pins are public" on public.profile_pins;
create policy "Pins are public" on public.profile_pins
  for select using (true);

drop policy if exists "Users can pin their own post" on public.profile_pins;
create policy "Users can pin their own post" on public.profile_pins
  for insert with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

/* Replace = upsert, which is an UPDATE on conflict: without this policy a second
   pin would raise a primary-key violation in front of the user instead of
   replacing the first. */
drop policy if exists "Users can replace their own pin" on public.profile_pins;
create policy "Users can replace their own pin" on public.profile_pins
  for update using (auth.uid() = user_id)
  with check (
    auth.uid() = user_id
    and exists (
      select 1 from public.public_feed_posts p
      where p.id = post_id and p.author_id = auth.uid()
    )
  );

drop policy if exists "Users can unpin their own post" on public.profile_pins;
create policy "Users can unpin their own post" on public.profile_pins
  for delete using (auth.uid() = user_id);

/* `expires_at` is copied from the whisper, never chosen by the caller: the feed's
   24 hours are the feed's promise, and a pin must not be able to push a post's
   deadline out. Under a dead row (already-expired whisper) the insert is refused
   by the policy above before this runs. */
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_profile_pin_expiry'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_profile_pin_expiry()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  post_expiry timestamptz;
begin
  select p.expires_at into post_expiry from public.public_feed_posts p where p.id = new.post_id;
  if post_expiry is null then raise exception 'That whisper does not exist.'; end if;
  if post_expiry <= now() then raise exception 'That whisper has expired.'; end if;
  new.expires_at := post_expiry;
  new.pinned_at := coalesce(new.pinned_at, now());
  return new;
end;
$$;

drop trigger if exists profile_pin_expiry_trigger on public.profile_pins;
create trigger profile_pin_expiry_trigger before insert or update on public.profile_pins
for each row execute function public.set_profile_pin_expiry();
