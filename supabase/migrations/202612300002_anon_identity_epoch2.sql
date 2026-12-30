-- =============================================================================
-- Anonymous identity, epoch 2: five-digit handles past 7,560,000 signups
-- =============================================================================
-- MANUAL APPLY: like the rest of the anonymous-identity chain (see
-- docs/anonymous-identity-rollout.md), this file is applied by hand against
-- the linked Supabase project after the preflight there. Nothing in the
-- clients depends on it: until it is applied, sequence values past the
-- epoch-1 span keep minting `Ghost.<n>` exactly as today, and after it is
-- applied those same clients render the new five-digit handles with no
-- change, because a handle is an opaque stored string to them.
--
-- WHERE WE ARE
--
-- Epoch 1 (`202608210001`, tightened by `202610210007`) maps sequence values
-- 1..7,560,000 onto 30 adjectives x 28 nouns x 9,000 four-digit suffixes
-- (1000..9999) = 7,560,000 handles, scattered by multiplying by 2654435761
-- modulo the span. Past 7,560,000 the current generator gives up on the
-- vocabulary and mints `Ghost.<n>` -- unique, but it reads as a queue ticket
-- and it tells every reader roughly how many accounts existed when that
-- person signed up. That is the thing epoch 2 removes.
--
-- EPOCH 2
--
-- Sequence values 7,560,001..83,160,000 map onto the same 30 x 28 vocabulary
-- with a five-digit suffix (10000..99999):
--
--     30 x 28 x 90,000 = 75,600,000 handles
--
-- ten times epoch 1, for a combined vocabulary space of
-- 7,560,000 + 75,600,000 = 83,160,000 handles before the `Ghost.<n>`
-- fallback is needed again (it is retained, unbounded, past 83,160,000).
--
-- The scatter is the same multiplier, and it is still a bijection:
-- 75,600,000 = 2^7 x 3^3 x 5^5 x 7, and 2654435761 is odd and divisible by
-- none of 3, 5 or 7, so gcd(2654435761, 75,600,000) = 1 and multiplication
-- modulo the span permutes it. The mixed-radix decomposition of the
-- scattered value (noun = k mod 28, adjective = (k/28) mod 30,
-- suffix = 10000 + (k/840) mod 90000, with 28 x 30 x 90,000 = the span) is
-- likewise a bijection, so distinct sequence values in the epoch-2 range
-- always yield distinct handles -- no birthday bound applies, because this
-- is sequence assignment guarded by the normalized unique index, not
-- hashing. (For contrast, *random* draws from the combined 83.16M space
-- would expect a first collision around sqrt(2 x 83,160,000 x ln 2) ~=
-- 10,737 draws; the sequence never collides at all until the space is
-- exhausted.) tests/anon-identity-epoch2.test.mjs proves the permutation
-- exhaustively over both spans and pins these constants to this file.
--
-- Overflow: the largest product is 75,600,000 x 2,654,435,761 ~=
-- 2.01 x 10^17, well inside bigint (max ~= 9.22 x 10^18).
--
-- DISJOINTNESS (why no epoch can ever mint another epoch's handle)
--
--   * Epoch 1 suffixes have exactly 4 digits; epoch 2 exactly 5. A handle
--     string cannot be in both sets, whatever the words are.
--   * `Ghost.<n>` has no noun and, for every n that reaches it
--     (n > 7,560,000 before this migration, n > 83,160,000 after), a suffix
--     of 7+ digits. Epoch-2 handles are <Adjective><Noun>.<5 digits> with
--     at least 7 letters before the dot, so they cannot equal `Ghost.<n>`
--     either -- including the `Ghost.<n>` rows already issued to accounts
--     created between 7,560,001 and whenever this file is applied. Those
--     rows are NOT renamed: an issued handle is what other people have
--     seen, and this migration never updates an existing profile.
--   * The only way an epoch-2 candidate can already be taken is a manual /
--     legacy assignment (e.g. a service-role insert of `Custom.12345`) or a
--     tombstone (below). The generator loop already handles that: it takes
--     the per-candidate advisory lock, probes, and advances the sequence.
--
-- TOMBSTONES (deleted / renamed handles are never reissued)
--
-- Today, deleting a profile frees its handle: the sequence will not revisit
-- that exact value, but a manual assignment -- or the sequence wrapping
-- into a later epoch whose vocabulary overlaps a legacy name -- could hand
-- a deleted person's handle to a stranger, who would then inherit whatever
-- recognition (or blame) attached to it. `anon_name_reserved` closes that:
-- an AFTER DELETE / AFTER UPDATE trigger records the normalized key of any
-- handle that leaves `profiles`, and the generator probes the reserved set
-- alongside `profiles` before returning a candidate.
--
-- The table deliberately stores no user id and no reason: the handle itself
-- was public, but which account held it is not needed to keep it retired,
-- and not storing the link keeps a deleted account deleted. Retention is
-- therefore "the string, forever, unlinkably" -- an operator who needs a
-- different policy can prune rows, accepting that pruned handles become
-- mintable again. Seeded once from `anon_name_remediations.old_name` (the
-- handles `202610210007` already changed away from) where that table
-- exists and the name is not currently live.
--
-- Privileged manual inserts can still deliberately assign a reserved name
-- (service-role is the operator); the reservation binds the generator,
-- which is the only path that mints handles without a human choosing one.
--
-- ROLLBACK
--
-- Forward-only in practice. Reverting the generator to the `202610210007`
-- body (epoch 1, then `Ghost.<n>`) is safe at any time -- handles already
-- minted in epoch 2 stay valid and unique under the normalized index --
-- but dropping `anon_name_reserved` or its trigger re-opens reissue of
-- deleted handles, and nothing can un-mint an epoch-2 handle without
-- renaming a live user. Prefer a forward corrective migration.
-- =============================================================================
begin;

-- Fail loudly, naming the missing prerequisite, rather than half-applying
-- against a project that never took the anonymous-identity chain (the
-- recorded `202610310005` incident in docs/anonymous-identity-rollout.md).
do $$
begin
  if to_regclass('public.profiles') is null
     or not exists (
       select 1 from information_schema.columns
        where table_schema = 'public' and table_name = 'profiles'
          and column_name = 'anon_name'
     ) then
    raise exception 'anon epoch 2: public.profiles.anon_name is missing; apply 202608210001_unique_identities.sql and the chain in docs/anonymous-identity-rollout.md first'
      using errcode = 'P0001';
  end if;
  if to_regclass('public.anon_name_serial') is null then
    raise exception 'anon epoch 2: sequence public.anon_name_serial is missing; apply 202608210001_unique_identities.sql first'
      using errcode = 'P0001';
  end if;
  if to_regprocedure('public.whisper_anon_key(text)') is null
     or to_regprocedure('public.whisper_anon_name_for(bigint)') is null
     or to_regprocedure('public.whisper_next_anon_name()') is null then
    raise exception 'anon epoch 2: whisper_anon_key / whisper_anon_name_for / whisper_next_anon_name missing; apply 202608210001 and 202610210007_global_anonymous_names.sql first'
      using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 1. Tombstones for handles that have left `profiles`
-- ---------------------------------------------------------------------------

create table if not exists public.anon_name_reserved (
  anon_key text primary key,
  anon_name text not null,
  reserved_at timestamptz not null default now()
);
comment on table public.anon_name_reserved is
  'Retired anonymous handles (deleted or renamed away). The generator never reissues these. No user id is stored: the string is retired, the account is not remembered.';
alter table public.anon_name_reserved enable row level security;
revoke all on table public.anon_name_reserved from public, anon, authenticated;
grant select on table public.anon_name_reserved to service_role;

-- Seed from the remediation audit when present: those old handles were
-- already taken away from their owners once; they must not come back on a
-- stranger. Live names are excluded (a remediation row can name a handle
-- that a later repair legitimately reissued before this migration existed).
do $$
begin
  if to_regclass('public.anon_name_remediations') is not null then
    insert into public.anon_name_reserved (anon_key, anon_name)
    select public.whisper_anon_key(r.old_name), btrim(r.old_name)
      from public.anon_name_remediations r
     where r.old_name is not null and btrim(r.old_name) <> ''
       and not exists (
         select 1 from public.profiles p
          where public.whisper_anon_key(p.anon_name)
              = public.whisper_anon_key(r.old_name)
       )
    on conflict (anon_key) do nothing;
  end if;
end $$;

create or replace function public.whisper_reserve_anon_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.anon_name is not null and btrim(old.anon_name) <> '' then
      insert into public.anon_name_reserved (anon_key, anon_name)
      values (public.whisper_anon_key(old.anon_name), btrim(old.anon_name))
      on conflict (anon_key) do nothing;
    end if;
    return old;
  end if;
  -- UPDATE: a privileged rename retires the old handle the same way.
  if old.anon_name is not null and btrim(old.anon_name) <> ''
     and new.anon_name is distinct from old.anon_name then
    insert into public.anon_name_reserved (anon_key, anon_name)
    values (public.whisper_anon_key(old.anon_name), btrim(old.anon_name))
    on conflict (anon_key) do nothing;
  end if;
  return new;
end $$;
revoke all on function public.whisper_reserve_anon_name() from public, anon, authenticated;

drop trigger if exists profiles_reserve_anon_name on public.profiles;
create trigger profiles_reserve_anon_name
  after delete or update of anon_name on public.profiles
  for each row execute function public.whisper_reserve_anon_name();

-- ---------------------------------------------------------------------------
-- 2. Epoch-2 mapping: sequence value -> five-digit handle
--
-- Word lists are byte-identical to epoch 1 (`whisper_anon_name_for`), in the
-- same order; tests/anon-identity-epoch2.test.mjs extracts both lists from
-- the migration files and asserts they match, so the vocabulary cannot
-- drift between epochs.
-- ---------------------------------------------------------------------------

create or replace function public.whisper_anon_name_epoch2_for(n bigint)
returns text
language plpgsql
immutable
strict
set search_path = ''
as $$
declare
  adjectives text[] := array[
    'Dark','Night','Neon','Silent','Void','Moon','Nova','Pixel','Echo','Alpha',
    'Ghost','Shadow','Cipher','Ember','Frost','Storm','Solar','Lunar','Astral',
    'Crimson','Cobalt','Onyx','Velvet','Static','Hollow','Quiet','Faded','Muted',
    'Drift','Zero'
  ];
  nouns text[] := array[
    'Wolf','Fox','Ghost','Echo','Raven','Owl','Lynx','Void','Nova','Shade',
    'Wisp','Specter','Phantom','Ember','Comet','Cipher','Drifter','Signal',
    'Static','Whisper','Mirage','Vector','Pulse','Reign','Sparrow','Falcon',
    'Serpent','Halo'
  ];
  span bigint := 30 * 28 * 90000;   -- 75,600,000
  m bigint;
  k bigint;
begin
  if n <= 7560000 or n > 7560000 + span then
    raise exception 'whisper_anon_name_epoch2_for: % is outside the epoch-2 range 7560001..83160000', n
      using errcode = '22003';
  end if;
  m := n - 7560000;   -- 1..75,600,000
  -- gcd(2654435761, 75,600,000) = 1 (span = 2^7*3^3*5^5*7; the multiplier
  -- shares no factor with it), so this multiplication permutes the span.
  k := (m * 2654435761) % span;

  return adjectives[1 + ((k / 28) % 30)::int]
      || nouns[1 + (k % 28)::int]
      || '.'
      || (10000 + ((k / 840) % 90000))::int;
end $$;

comment on function public.whisper_anon_name_epoch2_for(bigint) is
  'Epoch-2 handle for sequence values 7560001..83160000: 30x28x90000 five-digit handles, scattered by a multiplier coprime to the 75,600,000 span. Disjoint from epoch-1 four-digit handles and from Ghost.<n>.';
revoke all on function public.whisper_anon_name_epoch2_for(bigint) from public, anon, authenticated;
grant execute on function public.whisper_anon_name_epoch2_for(bigint) to service_role;

-- ---------------------------------------------------------------------------
-- 3. Generator: epoch 1, then epoch 2, then Ghost.<n> -- probing live and
--    reserved names under the per-candidate advisory lock, as before.
--    Existing rows are never touched; only future mints change shape.
-- ---------------------------------------------------------------------------

create or replace function public.whisper_next_anon_name()
returns text language plpgsql volatile security definer set search_path = '' as $$
declare
  n bigint;
  candidate text;
begin
  loop
    n := nextval('public.anon_name_serial'::regclass);
    candidate := case
      when n between 1 and 7560000 then public.whisper_anon_name_for(n)
      when n between 7560001 and 83160000 then public.whisper_anon_name_epoch2_for(n)
      else 'Ghost.' || n::text
    end;
    perform pg_advisory_xact_lock(hashtextextended('whisper-anon:' || public.whisper_anon_key(candidate), 0));
    if not exists (
      select 1 from public.profiles p
      where public.whisper_anon_key(p.anon_name) = public.whisper_anon_key(candidate)
    ) and not exists (
      select 1 from public.anon_name_reserved r
      where r.anon_key = public.whisper_anon_key(candidate)
    ) then return candidate; end if;
    -- A manually assigned/legacy name, or a tombstoned one, took this slot.
    -- Advance the sequence rather than guessing an available suffix or
    -- imposing a fixed retry cap. The normalized UNIQUE index on profiles
    -- remains the final arbiter under concurrency.
  end loop;
end $$;
revoke all on function public.whisper_next_anon_name() from public, anon, authenticated;
grant execute on function public.whisper_next_anon_name() to service_role;

commit;
