-- ===========================================================================
-- STRICT blocked-keyword enforcement on the public feed.
--
-- WHY THIS MIGRATION EXISTS
--
-- 202609240001 added the first database-side guard: a BEFORE INSERT OR UPDATE
-- trigger on public.public_feed_posts whose match was
--
--     position(lower(bk.keyword) in lower(p_text)) > 0
--
-- That is a case-insensitive substring test and nothing more. It catches
-- "kill", "Kill" and "KILL", and it stops there. Every one of these walked
-- straight through it:
--
--     kiiiill          kkiill          kkkiiillllll
--     k-i-l-l          k.i.l.l         k i l l
--     something kiiiillllll something
--
-- The trigger is not decoration. `public_feed_posts` carries an RLS insert
-- policy ("Users can create own feed posts", 202607310001 §5), so any
-- signed-in user holding the anon key can INSERT into the table directly and
-- never touch /api/coins/feed-post, the API route, or the browser at all. On
-- that path the trigger is the ONLY thing between a blocked post and the
-- public feed, and it was answering for four of the eighteen required cases.
-- The TypeScript engine in lib/moderation/engine.ts was already the stronger
-- of the two; the SQL is the one that had to hold the line, and it did not.
--
-- WHAT THIS MIGRATION DOES
--
-- It replaces `public.contains_blocked_keyword(text)` with the same
-- normalization and matching algorithm the TypeScript engine uses, so the two
-- layers finally agree. It is additive and re-runnable: every object is
-- `create or replace`, the trigger is dropped before it is recreated, and no
-- existing keyword, policy, column or earlier migration is touched.
--
-- THE ALGORITHM (a mirror of lib/moderation/engine.ts)
--
--   fold       lower() + combining-mark strip + a leetspeak/accent translate().
--              "Kï.LL 1" -> "ki.ll i"
--   collapse   every run of the same letter reduced to one letter.
--              "kkiiillll" -> "kil", "killllll" -> "kill"
--   bounded    collapsed, with every run of non-letters replaced by one space
--              and a space on each end, so whole-word/phrase matching is a
--              plain substring test with no regex metacharacters in play.
--   obfuscate  blank every run of 2+ letters, then drop the separators, then
--              collapse. Only letters the user typed one at a time survive:
--              "k i l l" -> "kil" and "k-i-l-li" -> "kili", while "ok ill",
--              "look ill" and "skill" all come out empty. The blanking is what
--              keeps this from concatenating a whole paragraph into one blob
--              in which every four-letter sequence matches by accident.
--              Multi-letter-run spellings ("kk ii ll") are test 3's job.
--
-- A keyword hits when ANY of these is true:
--
--   1. whole word / whole phrase, on the bounded form
--   2. substring anywhere, on the collapsed form
--   3. its letters appear in order, each stretched (`x+`) and separated by any
--      run of non-letters (`[^a-z]*`), on a letter boundary at both ends —
--      this is the one that catches k-i-l-l, k.i.l.l, k i l l, kiiiill and
--      kkkiiillllll
--   4. (single words of 4+ letters only) it survives in the obfuscated form
--
-- Nothing here is hard-coded to any particular term: the loop reads
-- public.blocked_keywords, so every keyword a moderator has configured — one
-- word or a whole phrase — is matched by exactly the same rules.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Fold: case, unicode and leetspeak.
--
-- translate() is used rather than the `unaccent` extension because an
-- extension is a separate `create extension` this migration must not depend
-- on; the map below covers Latin-1 accents and the leetspeak set the
-- TypeScript engine folds. Combining marks are stripped separately, so a
-- decomposed "i + diaeresis" folds the same way the composed one does.
--
-- `from` and `to` are the same length on purpose: translate() would silently
-- delete the tail of `from` if `to` ran short.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'moderation_fold'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.moderation_fold(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select lower(
    translate(
      regexp_replace(coalesce(p_text, ''), '[\u0300-\u036f]', '', 'g'),
      '0134@5$7+(!|¡ÀÁÂÃÄÅàáâãäåÇçÈÉÊËèéêëÌÍÎÏìíîïÑñÒÓÔÕÖØòóôõöøÙÚÛÜùúûüÝýÿ',
      'oieaassttciliAAAAAAaaaaaaCcEEEEeeeeIIIIiiiiNnOOOOOOOOOOOOooooooooUUUUuuuuYyy'
    )
  )
$$;

comment on function public.moderation_fold(text) is
  'Moderation stage 1: lowercase, strip combining marks, fold leetspeak and Latin-1 accents. Separators are preserved on purpose.';

-- ---------------------------------------------------------------------------
-- 2. Collapse: every run of a repeated letter becomes one letter.
--    "kkkiiillllll" -> "kil". Applied to the keyword and the text alike, so
--    both sides of every comparison share one spelling.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'moderation_collapse'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.moderation_collapse(p_text text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select regexp_replace(coalesce(p_text, ''), '([a-z])\1+', '\1', 'g')
$$;

comment on function public.moderation_collapse(text) is
  'Moderation stage 2: collapse runs of the same letter to one, so elongated words canonicalise.';

-- ---------------------------------------------------------------------------
-- 3. Bounded form: one space per run of non-letters, and a space on each end.
--    "I will kill you" -> " i wil kil you ". Whole-word and whole-phrase
--    matching becomes a plain substring test, which is why no keyword can
--    smuggle a regex metacharacter into the comparison.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'moderation_bounded'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.moderation_bounded(p_collapsed text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select ' ' || regexp_replace(coalesce(p_collapsed, ''), '[^a-z]+', ' ') || ' '
$$;

comment on function public.moderation_bounded(text) is
  'Moderation stage 3: space-bounded form used for whole-word / whole-phrase matching.';

-- ---------------------------------------------------------------------------
-- 4. Obfuscated form: blank every run of 2+ letters, drop separators, collapse.
--    Only letters the user typed one at a time survive.
--    "k i l l" -> "kil"; "k-i-l-li" -> "kili"; "ok ill" -> ''; "skill" -> ''.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'moderation_obfuscated'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.moderation_obfuscated(p_folded text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select public.moderation_collapse(
           regexp_replace(
             regexp_replace(coalesce(p_folded, ''), '[a-z]{2,}', ' ', 'g'),
             '[^a-z]', '', 'g'
           )
         )
$$;

comment on function public.moderation_obfuscated(text) is
  'Moderation stage 4: letters-only form over single letters only. Blanking 2+ letter runs first is what stops a whole paragraph from being read as one word.';

-- ---------------------------------------------------------------------------
-- 5. Stretch pattern: the keyword's letters, each as `x+`, joined by `[^a-z]*`
--    and bounded by a letter boundary. This is the separator-tolerant test.
--
--    The argument is the UNCOLLAPSED letters-only form of the folded keyword:
--    "free vbucks" is two e's, and a user who writes "f r e e" writes two e's
--    too, so the pattern has to carry both. A keyword with no letters at all
--    yields no pattern and the caller skips test 3.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'moderation_stretch_pattern'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.moderation_stretch_pattern(p_packed text)
returns text
language sql
immutable
parallel safe
set search_path = public
as $$
  select case
    when coalesce(p_packed, '') = '' then null
    else '(^|[^a-z])'
         || (select string_agg(ch || '+', '[^a-z]*')
             from regexp_split_to_table(p_packed, '') as ch)
         || '($|[^a-z])'
  end
$$;

comment on function public.moderation_stretch_pattern(text) is
  'Builds the stretch/separator-tolerant regex source for one keyword: each letter as x+, gaps as [^a-z]*, bounded by letter boundaries.';

-- ---------------------------------------------------------------------------
-- 6. The matcher. Same signature, same grants and the same callers as the
--    version 202609240001 installed — only the matching got strict.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'contains_blocked_keyword'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.contains_blocked_keyword(p_text text)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_folded      text;
  v_collapsed   text;
  v_bounded     text;
  v_obfuscated  text;
  v_keyword     text;
  v_k_folded    text;
  v_k_collapsed text;
  v_k_bounded   text;
  v_k_packed    text;
  v_k_spelled   text;
  v_is_single   boolean;
  v_pattern     text;
begin
  if p_text is null or btrim(p_text) = '' then
    return false;
  end if;

  v_folded     := public.moderation_fold(p_text);
  v_collapsed  := public.moderation_collapse(v_folded);
  v_bounded    := public.moderation_bounded(v_collapsed);
  v_obfuscated := public.moderation_obfuscated(v_folded);

  for v_keyword in
    select btrim(bk.keyword)
    from public.blocked_keywords bk
    where bk.active = true
      and char_length(btrim(bk.keyword)) between 1 and 100
  loop
    v_k_folded    := public.moderation_fold(v_keyword);
    v_k_collapsed := public.moderation_collapse(v_k_folded);
    v_k_bounded   := public.moderation_bounded(v_k_collapsed);
    v_k_packed    := regexp_replace(v_k_collapsed, '[^a-z]', '', 'g');
    v_k_spelled   := regexp_replace(v_k_folded, '[^a-z]', '', 'g');

    if v_k_collapsed = '' then
      continue;
    end if;

    -- A phrase keeps its separators after folding; a single word does not.
    v_is_single := v_k_folded !~ '[^a-z]';

    -- 1. Whole word / whole phrase, on the bounded form.
    if position(v_k_bounded in v_bounded) > 0 then
      return true;
    end if;

    -- 2. Substring anywhere, on the collapsed form.
    if position(v_k_collapsed in v_collapsed) > 0 then
      return true;
    end if;

    -- 3. Stretch + separator tolerant, on both the folded and the collapsed
    --    text. The folded form absorbs "k-i-l-l" and "f r e e"; the collapsed
    --    form absorbs a letter the user inserted in the middle ("kiiiiys"),
    --    because collapsing leaves the keyword's own letters in order with
    --    nothing extra between them.
    v_pattern := public.moderation_stretch_pattern(v_k_spelled);
    if v_pattern is not null
       and (v_folded ~ v_pattern or v_collapsed ~ v_pattern) then
      return true;
    end if;

    -- 4. Short-run cluster packing, single words of four letters or more.
    --    The length guard reads the UNCOLLAPSED spelling ("kill" is four
    --    letters; its collapsed form "kil" is three), because it is a statement
    --    about how specific the term is, not about its canonical form.
    if v_is_single and char_length(v_k_spelled) >= 4
       and position(v_k_packed in v_obfuscated) > 0 then
      return true;
    end if;
  end loop;

  return false;
end;
$$;

comment on function public.contains_blocked_keyword(text) is
  'Returns true when p_text contains any active blocked_keywords entry, after case/unicode/leetspeak folding, repeated-letter collapsing and separator-stripping. Works for single words and multi-word phrases alike.';

revoke all on function public.contains_blocked_keyword(text) from public, anon, authenticated;
grant execute on function public.contains_blocked_keyword(text) to service_role, authenticated;

-- The poll-option wrapper keeps the signature 202609240001 installed, so the
-- trigger below calls it unchanged.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'feed_post_contains_blocked_keyword'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.feed_post_contains_blocked_keyword(
  p_body text,
  p_poll_options text[]
)
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_opt text;
begin
  if public.contains_blocked_keyword(p_body) then
    return true;
  end if;

  if p_poll_options is not null then
    foreach v_opt in array p_poll_options loop
      if public.contains_blocked_keyword(v_opt) then
        return true;
      end if;
    end loop;
  end if;

  return false;
end;
$$;

revoke all on function public.feed_post_contains_blocked_keyword(text, text[]) from public, anon, authenticated;
grant execute on function public.feed_post_contains_blocked_keyword(text, text[]) to service_role, authenticated;

-- ---------------------------------------------------------------------------
-- 7. The trigger. Refuses the row, in the database, on every writer: the
--    service role used by /api/coins/feed-post and /api/coins/reply, the
--    security-definer creator RPC, and a direct PostgREST insert from any
--    client that skipped the API entirely.
--
--    Errcode 23514 is kept so the API route's existing failure handling still
--    unwinds it as a validation refusal (refund included) rather than a crash.
--    It is a BEFORE trigger, so nothing is ever written and then removed.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'enforce_blocked_keywords'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.enforce_blocked_keywords()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.feed_post_contains_blocked_keyword(new.body, new.poll_options) then
    raise exception 'Your post was removed because it violates Whisper''s community guidelines.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function public.enforce_blocked_keywords() from public, anon, authenticated;

drop trigger if exists enforce_blocked_keywords_trigger on public.public_feed_posts;
create trigger enforce_blocked_keywords_trigger
  before insert or update on public.public_feed_posts
  for each row execute function public.enforce_blocked_keywords();

commit;
