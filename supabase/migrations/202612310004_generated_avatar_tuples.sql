-- ============================================================================
-- 202612310004_generated_avatar_tuples.sql
--
-- DB-assigned generated-face ("whispmoji") tuples — v2 of the design recorded
-- in docs/anonymous-identity-rollout.md ("Generated faces: current
-- derivation, and the v2 design").
--
-- THE PROBLEM WITH v1 (seed = user UUID)
-- The rendered face can repeat: DiceBear 9 seeds a 32-bit PRNG and each
-- style's option space is finite (personas ~27.5M, open-peeps ~76.6M), so
-- identical faces are expected at scale (~701 identical pairs at 1M users,
-- optimistic uniform estimate). The seed is also the raw account UUID in a
-- third-party URL.
--
-- WHAT v2 GUARANTEES, HONESTLY
--   * Zero TUPLE duplication: every v2 account owns a unique
--     (style, seed) pair, assigned from a sequence through a scatter
--     permutation and enforced by a unique index — injectivity, not a
--     birthday gamble. Space: 4 styles x 2^31 seeds = 8,589,934,592.
--   * The seed is an opaque assigned number, never the account UUID.
--   * Styles are restricted to the four with >=1.6B option spaces
--     (adventurer, lorelei, notionists, micah); personas/open-peeps caused
--     ~98% of v1 identical pairs and are excluded from v2.
--   * NOT guaranteed: zero PIXEL duplication. Two different seeds can still
--     render the same face inside DiceBear's finite option space (expected
--     identical pairs at 1M v2 users drop from ~701 to roughly ~80).
--     Eliminating that needs option-level tuples (explicit eyes/mouth/hair
--     indices per style), which requires measuring the pinned DiceBear
--     version's option cardinalities first — flagged follow-up, not guessed
--     here. The tuple columns + unique index are the substrate either way.
--
-- ROLLOUT — MANUAL APPLY, NEW ACCOUNTS ONLY, CLIENT FALLBACK
--   * Existing rows stay avatar_version=1 forever: nobody's face changes
--     under them. The BEFORE INSERT trigger assigns v2 to new profiles.
--   * Clients read tuples via generated_avatars_for(uuid[]); while this
--     migration is unapplied the RPC is missing and clients keep the v1
--     derivation for everyone. A v2 account seen by an old client shows its
--     v1-derived face there until that client updates — cosmetic, transient.
--   * New columns are NOT added to client column grants: the allowlists
--     from the anonymity chain keep them unreadable/unwritable directly;
--     the definer RPC is the only read path, and the tuple is immutable
--     once assigned (trigger), so a face cannot be swapped or stolen.
--
-- Re-runnable: add column if not exists, create or replace, drop/create
-- triggers. The sequence is NO CYCLE: past the tuple space the assignment
-- raises rather than reissuing a face (8.5B accounts is the operator's
-- cue to extend the space, exactly like the anon-handle epochs).
-- ============================================================================

begin;

alter table public.profiles
  add column if not exists avatar_version smallint not null default 1,
  add column if not exists generated_avatar_style text,
  add column if not exists generated_avatar_seed bigint;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_avatar_version_check') then
    alter table public.profiles add constraint profiles_avatar_version_check
      check (avatar_version in (1, 2));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_generated_avatar_tuple_check') then
    alter table public.profiles add constraint profiles_generated_avatar_tuple_check
      check (
        (avatar_version = 1 and generated_avatar_style is null and generated_avatar_seed is null)
        or
        (avatar_version = 2
          and generated_avatar_style in ('adventurer', 'lorelei', 'notionists', 'micah')
          and generated_avatar_seed >= 0
          and generated_avatar_seed < 2147483648)
      );
  end if;
end $$;

-- The zero-duplication arbiter.
create unique index if not exists profiles_generated_avatar_tuple_unique
  on public.profiles (generated_avatar_style, generated_avatar_seed)
  where generated_avatar_seed is not null;

create sequence if not exists public.generated_avatar_serial
  as bigint start 1 no cycle;

-- Scatter: sequence value -> tuple index in [0, 4 * 2^31). The span is a
-- power of two, so any odd multiplier is coprime to it and the multiply is
-- a permutation of the span: distinct sequence values always mint distinct
-- tuples, scattered across styles/seeds instead of marching in order.
-- 2654435761 is the same Knuth multiplier the anon-handle epochs use.
create or replace function public.whisper_generated_avatar_tuple(n bigint)
returns table (style text, seed bigint)
language sql immutable set search_path = public as $$
  select
    (array['adventurer', 'lorelei', 'notionists', 'micah'])[
      ((n * 2654435761) % 8589934592) / 2147483648 + 1
    ],
    ((n * 2654435761) % 8589934592) % 2147483648;
$$;
revoke all on function public.whisper_generated_avatar_tuple(bigint) from public, anon, authenticated;

-- Next unassigned tuple. Advisory lock + probe loop, mirroring the
-- anon-handle generator: a candidate already taken (manual assignment,
-- restored backup) is skipped by advancing the sequence, never reissued.
create or replace function public.whisper_next_generated_avatar()
returns table (style text, seed bigint)
language plpgsql volatile security definer set search_path = public as $$
declare
  candidate record;
  serial bigint;
begin
  perform pg_advisory_xact_lock(hashtext('whisper_generated_avatar_assignment'));
  loop
    serial := nextval('public.generated_avatar_serial');
    if serial > 8589934592 then
      raise exception 'generated avatar tuple space exhausted';
    end if;
    select t.style, t.seed into candidate
      from public.whisper_generated_avatar_tuple(serial) t;
    exit when not exists (
      select 1 from public.profiles p
       where p.generated_avatar_style = candidate.style
         and p.generated_avatar_seed = candidate.seed
    );
  end loop;
  return query select candidate.style, candidate.seed;
end;
$$;
revoke all on function public.whisper_next_generated_avatar() from public, anon, authenticated;

-- New profiles get a v2 tuple; an explicitly supplied valid v2 tuple is
-- kept (imports/fixtures), anything else is replaced by an assigned one so
-- a client can never choose its own face.
create or replace function public.whisper_assign_generated_avatar()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  assigned record;
begin
  if tg_op = 'INSERT' then
    if new.avatar_version = 2
       and new.generated_avatar_style in ('adventurer', 'lorelei', 'notionists', 'micah')
       and new.generated_avatar_seed >= 0
       and new.generated_avatar_seed < 2147483648 then
      return new;
    end if;
    select t.style, t.seed into assigned from public.whisper_next_generated_avatar() t;
    new.avatar_version := 2;
    new.generated_avatar_style := assigned.style;
    new.generated_avatar_seed := assigned.seed;
    return new;
  end if;
  -- UPDATE: the tuple is identity, immutable once assigned. v1 rows may be
  -- upgraded only by an operator disabling this trigger deliberately.
  if old.generated_avatar_seed is not null
     and (new.avatar_version is distinct from old.avatar_version
       or new.generated_avatar_style is distinct from old.generated_avatar_style
       or new.generated_avatar_seed is distinct from old.generated_avatar_seed) then
    raise exception 'generated avatar tuple is immutable';
  end if;
  return new;
end;
$$;
revoke all on function public.whisper_assign_generated_avatar() from public, anon, authenticated;

drop trigger if exists profiles_assign_generated_avatar on public.profiles;
create trigger profiles_assign_generated_avatar
  before insert or update of avatar_version, generated_avatar_style, generated_avatar_seed
  on public.profiles
  for each row execute function public.whisper_assign_generated_avatar();

-- The only client read path. Bounded (200 ids), returns v1 rows too so the
-- client can negative-cache them instead of re-asking. Faces are the public
-- generated placeholder, so anon (guest feed) may read them; no other
-- profile field is exposed.
create or replace function public.generated_avatars_for(p_ids uuid[])
returns table (id uuid, avatar_version smallint, style text, seed bigint)
language sql stable security definer set search_path = public as $$
  select p.id, p.avatar_version, p.generated_avatar_style, p.generated_avatar_seed
    from public.profiles p
   where p.id = any (coalesce(p_ids[1:200], array[]::uuid[]));
$$;
revoke all on function public.generated_avatars_for(uuid[]) from public;
grant execute on function public.generated_avatars_for(uuid[]) to authenticated, anon;

commit;
