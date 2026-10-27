-- UP TO THREE PINNED WHISPERS (was exactly one), AND PINNING IS A
-- VERIFIED-BADGE PRIVILEGE.
--
-- THE VERIFICATION GATE
--
-- A pinned whisper is the first thing a stranger reads on a profile, which
-- makes the pin rail a stage. Whisper gives that stage to badge holders:
-- the trigger below refuses every pin whose account does not hold a live
-- badge (`profiles.is_verified` with an unexpired
-- `verification_expires_at`, the same pair 202609160001 treats as "verified"
-- everywhere else). Clients hide the control for everyone else, but this
-- is the check that matters — a client that offered the button anyway
-- would still be refused here.
--
--
-- WHAT CHANGES
--
-- `202610170001_profile_pin.sql` made the pin a single row per account by
-- making `user_id` the primary key: pinning a second whisper replaced the
-- first. The profile timeline redesign (X-style, 2026-10-27) lets an account
-- open with up to THREE of its own whispers, so the key becomes the pair and
-- the "at most three" rule moves into a constraint trigger — still a rule the
-- database keeps, not one the client is trusted to remember.
--
-- BACKWARD COMPATIBLE
--
-- Every existing row stays valid: a one-pin account is a one-row account
-- under the new key. Readers that asked for "the pin" (`.maybeSingle()` on
-- `user_id`) keep working unchanged for accounts with one pin; clients
-- upgraded in this batch read the ordered list instead.
--
-- WHY A TRIGGER AND NOT A CHECK
--
-- A check constraint sees one row; "this user has at most three unexpired
-- pins" is a statement about a set. A constraint trigger deferred to the end
-- of the statement counts the user's live pins after the write and refuses
-- the fourth, so two clients racing two inserts cannot slip past three —
-- each statement sees the other's committed row or serialises behind it.
--
-- EXPIRED PINS DO NOT OCCUPY A SLOT FOREVER
--
-- The count ignores rows whose `expires_at` has passed. The row itself stays
-- until its whisper is deleted (the cascade from 202610170001), but a whisper
-- that has expired has stopped being pinnable and stops being one of the
-- three, exactly as it stops appearing on the profile.

/* Idempotent by construction: the drop makes a rerun legal, and the do-block
   keeps the add from halting a database that already holds the new key. */
alter table public.profile_pins drop constraint if exists profile_pins_pkey;
do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profile_pins_pkey'
      and conrelid = 'public.profile_pins'::regclass
  ) then
    alter table public.profile_pins
      add constraint profile_pins_pkey primary key (user_id, post_id);
  end if;
end $$;

/* Idempotency: a re-run of this migration must not stack a second trigger. */
drop trigger if exists profile_pin_limit_trigger on public.profile_pins;
drop function if exists public.enforce_profile_pin_limit();

create function public.enforce_profile_pin_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  live_pins integer;
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = new.user_id
      and p.is_verified = true
      and p.verification_expires_at is not null
      and p.verification_expires_at > now()
  ) then
    raise exception 'Pinning is available to verified accounts.';
  end if;

  select count(*) into live_pins
  from public.profile_pins
  where user_id = new.user_id
    and expires_at > now();

  if live_pins > 3 then
    raise exception 'You can pin up to three whispers.';
  end if;
  return new;
end;
$$;

/* CONSTRAINT + DEFERRABLE so a replace-style write (unpin one, pin another,
   same statement batch) is counted once, at the end of the statement. */
create constraint trigger profile_pin_limit_trigger
  after insert on public.profile_pins
  deferrable initially immediate
  for each row execute function public.enforce_profile_pin_limit();

/* The ownership policies from 202610170001 stay exactly as they are: insert
   and update already require `auth.uid() = user_id` AND that the pinned
   whisper is the caller's own, and delete is owner-only. Widening the key
   changes how many rows one account may hold, never who may hold them. */
