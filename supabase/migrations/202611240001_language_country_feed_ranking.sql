-- ============================================================================
-- 202611240001_language_country_feed_ranking.sql
--
-- Industry-standard global language & country relevance for Whisper.
--
-- Problem:
--   A user registering from one country with a different language received the
--   same global For You ranking as everyone else. Country was collected on
--   profiles and used for Find a Match / payments, but never as a feed signal.
--   Language was not stored on profiles or posts; translation was manual and
--   the ranker could not prefer content the viewer can read.
--
-- What this migration adds (additive, zero-downtime, no data loss):
--   1. profiles.preferred_language  - BCP-47 primary language tag (e.g. "en").
--      Self-declared / device-derived preference. Nullable for legacy rows;
--      clients backfill it on next session.
--   2. public_feed_posts.detected_language - primary language tag detected from
--      post body at creation time. Nullable for legacy/ambiguous posts; null
--      is treated neutrally by ranking (never penalized for being unknown).
--   3. A lightweight SQL language detector for backfill/fallback. The app also
--      detects and sends language at post-creation time.
--   4. feed_recommendation_page v2 scoring: soft language affinity and soft
--      country relevance boosts. These are ranking signals, NOT walls:
--        - same language as viewer:      +0.45
--        - different known language:     -0.35 (soft; high engagement still wins)
--        - unknown post language:         0.00 (neutral)
--        - same self-declared country:   +0.30 (local relevance, non-anonymous
--          and anonymous posts both eligible because it uses author profile
--          country inside SECURITY DEFINER only; no country is exposed)
--      The boosts are deliberately smaller than engagement/freshness so global
--      viral content in another language can still surface.
--   5. Backfill detected_language for recent posts in small bounded batches.
--
-- Privacy / anonymity invariants preserved:
--   - No author country or viewer language is returned in feed rows.
--   - Anonymous posts remain anonymous; country boost uses author profile data
--     only inside the SECURITY DEFINER ranking function.
--   - preferred_language is a user preference, readable only by owner/RLS rules
--     already governing profiles.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Profile language preference
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column if not exists preferred_language text;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_preferred_language_format'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_preferred_language_format
      check (
        preferred_language is null
        or (
          char_length(preferred_language) between 2 and 8
          and preferred_language = lower(btrim(preferred_language))
          and preferred_language ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'
        )
      );
  end if;
end $$;

comment on column public.profiles.preferred_language is
  'BCP-47 language tag (primary or region, lower-case) the user prefers for content/UI. Device/browser-derived or explicitly set. Used as a soft feed-ranking signal; never a hard filter.';

-- ---------------------------------------------------------------------------
-- 2. Post detected language
-- ---------------------------------------------------------------------------

alter table public.public_feed_posts
  add column if not exists detected_language text;

do $$ begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'public_feed_posts_detected_language_format'
      and conrelid = 'public.public_feed_posts'::regclass
  ) then
    alter table public.public_feed_posts
      add constraint public_feed_posts_detected_language_format
      check (
        detected_language is null
        or (
          char_length(detected_language) between 2 and 8
          and detected_language = lower(btrim(detected_language))
          and detected_language ~ '^[a-z]{2,3}(-[a-z0-9]{2,8})*$'
        )
      );
  end if;
end $$;

create index if not exists public_feed_posts_detected_language_idx
  on public.public_feed_posts (detected_language)
  where parent_post_id is null and not hidden and detected_language is not null;

comment on column public.public_feed_posts.detected_language is
  'Detected primary/BCP-47 language of post body. Soft ranking/translation signal; null means unknown/ambiguous and is treated neutrally.';

-- ---------------------------------------------------------------------------
-- 3. Lightweight SQL language detector (fallback/backfill; app also detects)
-- ---------------------------------------------------------------------------

create or replace function public.detect_feed_language(p_body text)
returns text
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, public
as $$
declare
  v_raw text := btrim(coalesce(p_body, ''));
  v_signal text;
  v_tokens text[];
  v_token text;
  v_en int := 0; v_es int := 0; v_pt int := 0; v_fr int := 0; v_de int := 0;
  v_it int := 0; v_nl int := 0; v_tr int := 0; v_id int := 0; v_pl int := 0;
  v_sw int := 0; v_tl int := 0; v_vi int := 0; v_ro int := 0; v_sv int := 0;
  v_best_lang text := null;
  v_best_hits int := 0;
  v_second_hits int := 0;
  v_total int := 0;
begin
  if char_length(v_raw) < 3 then
    return null;
  end if;

  v_signal := regexp_replace(v_raw, 'https?://\S+', ' ', 'g');
  v_signal := regexp_replace(v_signal, '@[A-Za-z0-9_.-]+', ' ', 'g');
  v_signal := regexp_replace(v_signal, '[[:digit:][:punct:][:space:]]+', ' ', 'g');
  if char_length(btrim(v_signal)) < 3 then
    return null;
  end if;

  -- Script-based detection (high precision).
  if v_signal ~ '[\u3040-\u30ff]' then return 'ja'; end if;
  if v_signal ~ '[\uac00-\ud7af\u1100-\u11ff]' then return 'ko'; end if;
  if v_signal ~ '[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]' then return 'zh'; end if;
  if v_signal ~ '[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff]' then return 'ar'; end if;
  if v_signal ~ '[\u0590-\u05ff]' then return 'he'; end if;
  if v_signal ~ '[\u0370-\u03ff]' then return 'el'; end if;
  if v_signal ~ '[\u0e00-\u0e7f]' then return 'th'; end if;
  if v_signal ~ '[\u0900-\u097f]' then return 'hi'; end if;
  if v_signal ~ '[\u0980-\u09ff]' then return 'bn'; end if;
  if v_signal ~ '[\u0b80-\u0bff]' then return 'ta'; end if;
  if v_signal ~ '[\u0c00-\u0c7f]' then return 'te'; end if;
  if v_signal ~ '[\u0400-\u04ff]' then
    if v_signal ~* '[іїєґ]' then return 'uk'; end if;
    if v_signal ~* '[ў]' then return 'be'; end if;
    return 'ru';
  end if;

  -- Latin-script stopword heuristic.
  v_tokens := regexp_split_to_array(lower(regexp_replace(v_signal, '[^[:alpha:]''[:space:]]+', ' ', 'g')), '\s+');
  foreach v_token in array v_tokens loop
    if char_length(v_token) < 2 or char_length(v_token) > 24 then continue; end if;
    v_total := v_total + 1;
    if v_token in ('the','and','you','that','for','with','this','was','are','have','not','but','what','your','from','they','just','like','about','been') then v_en := v_en + 1; end if;
    if v_token in ('que','los','las','por','para','con','una','del','este','esta','pero','como','más','todo','muy','cuando','también','porque','donde','hola') then v_es := v_es + 1; end if;
    if v_token in ('que','não','para','com','uma','por','mais','como','mas','foi','ele','ela','isso','esse','esta','muito','quando','também','aqui','você') then v_pt := v_pt + 1; end if;
    if v_token in ('les','des','pour','pas','une','que','est','dans','qui','avec','sur','plus','mais','nous','vous','cette','tout','comme','fait','être') then v_fr := v_fr + 1; end if;
    if v_token in ('und','der','die','das','nicht','ist','ich','ein','eine','mit','auf','für','den','dass','sich','sie','auch','wie','aber','wir') then v_de := v_de + 1; end if;
    if v_token in ('che','per','con','una','sono','non','questo','questa','come','più','anche','della','tutto','fatto','qui','loro','quando','perché','ciao') then v_it := v_it + 1; end if;
    if v_token in ('het','een','van','dat','niet','met','voor','zijn','maar','ook','als','nog','wel','naar','heb','heeft','deze','waar','wat','meer') then v_nl := v_nl + 1; end if;
    if v_token in ('bir','ve','bu','için','ama','ile','çok','daha','ben','sen','gibi','değil','var','yok','olan','bana','kadar','sonra','şey') then v_tr := v_tr + 1; end if;
    if v_token in ('yang','dan','ini','itu','dengan','untuk','tidak','dari','ada','saya','kamu','jadi','akan','sudah','juga','kalau','bisa','apa','lagi','karena') then v_id := v_id + 1; end if;
    if v_token in ('nie','jest','się','jak','ale','dla','tak','tym','mam','tego','czy','tylko','już','może','być','kiedy','bardzo','przez') then v_pl := v_pl + 1; end if;
    if v_token in ('kwa','na','ni','wa','katika','hii','kuwa','lakini','kama','sana','yako','watu','hiyo','sisi','pia','hapa','kila','zaidi','wake') then v_sw := v_sw + 1; end if;
    if v_token in ('ang','mga','ng','hindi','ako','lang','naman','may','pero','siya','yung','kung','para','din') then v_tl := v_tl + 1; end if;
    if v_token in ('không','một','những','của','được','trong','cho','người','tôi','anh','này','đã','với','khi','như','cũng','rất') then v_vi := v_vi + 1; end if;
    if v_token in ('care','este','din','pentru','mai','sunt','dar','cum','aici','asta','sau','fost','foarte','cand','bine','ceva') then v_ro := v_ro + 1; end if;
    if v_token in ('och','att','det','som','inte','för','med','har','jag','den','till','är','men','ett','var','kan','hon','han') then v_sv := v_sv + 1; end if;
  end loop;

  -- Pick best. Keep it conservative to avoid wrong hard penalties.
  for v_best_lang, v_best_hits in
    select * from (
      values ('en',v_en),('es',v_es),('pt',v_pt),('fr',v_fr),('de',v_de),
             ('it',v_it),('nl',v_nl),('tr',v_tr),('id',v_id),('pl',v_pl),
             ('sw',v_sw),('tl',v_tl),('vi',v_vi),('ro',v_ro),('sv',v_sv)
    ) as t(lang,hits) order by hits desc, lang asc
  loop
    exit;
  end loop;

  select coalesce(max(hits),0) into v_second_hits from (
    values (v_en), (v_es),(v_pt),(v_fr),(v_de),(v_it),(v_nl),(v_tr),(v_id),(v_pl),(v_sw),(v_tl),(v_vi),(v_ro),(v_sv)
  ) as t(hits) where hits < v_best_hits;

  if v_best_hits >= 2 and v_best_hits > v_second_hits then
    return v_best_lang;
  end if;
  if v_best_hits = 1 and v_total <= 6 and v_second_hits = 0 then
    return v_best_lang;
  end if;
  return null;
end;
$$;

revoke all on function public.detect_feed_language(text) from public;
grant execute on function public.detect_feed_language(text) to anon, authenticated, service_role;

comment on function public.detect_feed_language(text) is
  'Lightweight script/stopword language detector for public feed posts. Conservative: returns null when ambiguous. Used for backfill and as server fallback; clients also detect at post creation.';

-- ---------------------------------------------------------------------------
-- 4. Auto-detect on write when client did not provide language (fallback)
-- ---------------------------------------------------------------------------

create or replace function public.trg_public_feed_posts_detect_language()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if new.detected_language is null or btrim(new.detected_language) = '' then
    new.detected_language := public.detect_feed_language(new.body);
  else
    new.detected_language := lower(btrim(new.detected_language));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_public_feed_posts_detect_language on public.public_feed_posts;
create trigger trg_public_feed_posts_detect_language
  before insert or update of body, detected_language
  on public.public_feed_posts
  for each row
  execute function public.trg_public_feed_posts_detect_language();

-- ---------------------------------------------------------------------------
-- 5. Bounded backfill for recent posts (best-effort, non-blocking)
-- ---------------------------------------------------------------------------

do $$
declare
  v_rows integer := 0;
begin
  with batch as (
    select id
    from public.public_feed_posts
    where detected_language is null
      and parent_post_id is null
      and not coalesce(hidden, false)
      and created_at > now() - interval '30 days'
    order by created_at desc
    limit 2000
  )
  update public.public_feed_posts p
  set detected_language = public.detect_feed_language(p.body)
  from batch
  where p.id = batch.id
    and p.detected_language is null;
  get diagnostics v_rows = row_count;
  raise notice 'feed language backfill: % rows', v_rows;
end $$;

-- ---------------------------------------------------------------------------
-- 6. Expose detected_language in feed_public_rows (For You / recommendation path)
-- ---------------------------------------------------------------------------

create or replace function public.feed_public_rows(p_ids uuid[], p_anonymous boolean default false)
returns setof jsonb language sql stable security definer set search_path = pg_catalog, public as $$
  select jsonb_build_object(
    'id', p.id, 'author_id', p.author_id, 'body', p.body,
    'whisper_link', case when p_anonymous then '' else coalesce(p.whisper_link,'') end,
    'created_at', p.created_at, 'edited_at', p.edited_at, 'expires_at', p.expires_at,
    'parent_post_id', p.parent_post_id, 'topic', p.topic,
    'view_count', coalesce(p.view_count, 0), 'author_role', p.author_role,
    'featured', p.featured, 'is_anonymous', p_anonymous or coalesce(p.is_anonymous, true),
    'author_username', null, 'author_display_name', null, 'author_avatar_url', null,
    'has_image', p.image_preview is not null, 'image_preview', p.image_preview,
    'photo_view_once', p.is_view_once, 'poll_options', p.poll_options,
    'poll_counts', array(select (select count(*) from public.public_feed_poll_votes v where v.post_id=p.id and v.option_index=option.idx-1)
      from generate_subscripts(p.poll_options,1) option(idx) order by option.idx),
    'viewer_vote', (select v.option_index from public.public_feed_poll_votes v where v.post_id=p.id and v.user_id=auth.uid()),
    'quote_post_id', p.quote_post_id,
    'quoted_post', case when public.feed_post_available(p.quote_post_id) then
      (select jsonb_build_object('id',q.id,'author_id',q.author_id,'body',q.body,'created_at',q.created_at,'expires_at',q.expires_at)
        from public.public_feed_posts q where q.id=p.quote_post_id) else null end,
    'like_count', (select count(*) from public.public_feed_likes l where l.post_id = p.id),
    'reply_count', (with recursive descendants(id) as (
      select r.id from public.public_feed_posts r where r.parent_post_id=p.id and not r.hidden and r.expires_at>now()
      union select r.id from public.public_feed_posts r join descendants d on r.parent_post_id=d.id where not r.hidden and r.expires_at>now()
    ) select count(*) from descendants),
    'repost_count', (select count(*) from public.public_feed_reposts r where r.post_id = p.id),
    'viewer_liked', exists(select 1 from public.public_feed_likes l where l.post_id = p.id and l.user_id = auth.uid()),
    'viewer_image_viewed', exists(select 1 from public.public_feed_post_image_views i where i.post_id = p.id and i.viewer_id = auth.uid()),
    'detected_language', p.detected_language
  )
  from unnest(p_ids[1:60]) with ordinality requested(id, position)
  join public.public_feed_posts p on p.id = requested.id
  where public.feed_post_available(p.id)
  order by requested.position;
$$;
revoke all on function public.feed_public_rows(uuid[], boolean) from public;
grant execute on function public.feed_public_rows(uuid[], boolean) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. feed_recommendation_page: soft language + country relevance signals
-- ---------------------------------------------------------------------------

create or replace function public.feed_recommendation_page(
  p_session uuid default null,
  p_cursor integer default 0,
  p_limit integer default 30
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_viewer uuid := auth.uid();
  s public.feed_rank_sessions%rowtype;
  v_limit integer := greatest(1, least(40, coalesce(p_limit, 30)));
  v_cursor integer := greatest(0, coalesce(p_cursor, 0));
  v_before timestamptz;
  v_before_id uuid;
  v_pos_tags text[];
  v_followed uuid[];
  v_blocked uuid[];
  v_has_profile boolean := false;
  v_explore_weight double precision;
  v_raw uuid[];
  v_ids uuid[];
  v_slice uuid[];
  v_rows jsonb;
  v_seed text := gen_random_uuid()::text;
  v_viewer_lang text := '';
  v_viewer_country text := '';
  c_lambda constant double precision := 0.000001146076687;
begin
  if v_viewer is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  -- Viewer locale preferences (soft signals only; never a hard filter).
  select
    coalesce(lower(split_part(btrim(p.preferred_language), '-', 1)), ''),
    coalesce(upper(btrim(p.country_code)), '')
  into v_viewer_lang, v_viewer_country
  from public.profiles p
  where p.id = v_viewer;

  -- Bounded opportunistic cleanup of expired ranking sessions
  delete from public.feed_rank_sessions
   where id in (
     select id from public.feed_rank_sessions
     where expires_at < now()
     order by expires_at
     limit 64
   );

  if p_session is not null then
    select * into s
    from public.feed_rank_sessions
    where id = p_session and viewer_id = v_viewer and expires_at > now();

    if not found then
      raise exception 'Feed session expired. Refresh the feed.' using errcode = '22023';
    end if;

    if v_cursor >= cardinality(s.post_ids) and s.more_candidates then
      v_before := s.before_at;
      v_before_id := s.before_id;
      s.id := null;
    end if;
  end if;

  if s.id is null then
    perform pg_advisory_xact_lock(hashtextextended('feed:' || v_viewer::text, 0));

    delete from public.feed_rank_sessions
     where viewer_id = v_viewer
       and id not in (
         select id from public.feed_rank_sessions
         where viewer_id = v_viewer
         order by expires_at desc, id
         limit 7
       );

    -- Lazy one-time profile bootstrap if the viewer has prior public interactions
    -- from before migration 202611040002.
    if not exists (select 1 from public.feed_user_interest_profiles where viewer_id = v_viewer)
       and not exists (select 1 from public.feed_user_author_profiles where viewer_id = v_viewer) then
      perform public.rebuild_user_feed_interest_profile(v_viewer);
    end if;

    -- Preload compact viewer sets once (avoids per-row correlated subqueries).
    select coalesce(array_agg(distinct u), '{}'::uuid[])
      into v_blocked
      from (
        select b.blocked_user_id as u from public.blocked_users b where b.user_id = v_viewer
        union
        select b.user_id as u from public.blocked_users b where b.blocked_user_id = v_viewer
      ) blk;

    select coalesce(array_agg(f.following_id order by f.created_at desc), '{}'::uuid[])
      into v_followed
      from (
        select following_id, created_at
        from public.follows
        where follower_id = v_viewer
          and not (following_id = any(v_blocked))
        order by created_at desc
        limit 250
      ) f;

    select coalesce(array_agg(ip.feature_key order by decayed desc), '{}'::text[])
      into v_pos_tags
      from (
        select feature_key,
               score * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - updated_at)))) as decayed
        from public.feed_user_interest_profiles
        where viewer_id = v_viewer
        order by score * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - updated_at)))) desc
        limit 24
      ) ip
      where ip.decayed >= 0.30;

    v_has_profile := cardinality(v_pos_tags) > 0 or cardinality(v_followed) > 0;
    v_explore_weight := case when v_has_profile then 0.36 else 0.55 end;

    -- 4-source X-inspired candidate retrieval (Followed + Interest-Match + Trending + Recent),
    -- strictly bounded to <= 1,200 candidates per window and respecting `(v_before, v_before_id)`.
    with pool_followed as (
      select p.id, p.created_at
      from public.public_feed_posts p
      where cardinality(v_followed) > 0
        and p.parent_post_id is null
        and not coalesce(p.hidden, false)
        and not coalesce(p.is_anonymous, true)
        and p.author_id = any(v_followed)
        and p.expires_at > now()
        and (v_before is null or (p.created_at, p.id) < (v_before, v_before_id))
      order by p.created_at desc, p.id desc
      limit 300
    ),
    pool_interest as (
      select p.id, p.created_at
      from public.public_feed_posts p
      where cardinality(v_pos_tags) > 0
        and p.parent_post_id is null
        and not coalesce(p.hidden, false)
        and p.content_tags && v_pos_tags
        and p.expires_at > now()
        and (v_before is null or (p.created_at, p.id) < (v_before, v_before_id))
      order by p.created_at desc, p.id desc
      limit 400
    ),
    pool_trending as (
      select p.id, p.created_at
      from public.public_feed_posts p
      where p.parent_post_id is null
        and not coalesce(p.hidden, false)
        and p.expires_at > now()
        and (p.like_count_cached > 0 or p.reply_count_cached > 0 or p.repost_count_cached > 0)
        and (v_before is null or (p.created_at, p.id) < (v_before, v_before_id))
      order by p.like_count_cached desc, p.reply_count_cached desc, p.created_at desc, p.id desc
      limit 300
    ),
    pool_recent as (
      select p.id, p.created_at
      from public.public_feed_posts p
      where p.parent_post_id is null
        and not coalesce(p.hidden, false)
        and p.expires_at > now()
        and (v_before is null or (p.created_at, p.id) < (v_before, v_before_id))
      order by p.created_at desc, p.id desc
      limit 600
    ),
    merged_candidates as (
      select distinct on (u.id) u.id, u.created_at
      from (
        select * from pool_followed
        union all
        select * from pool_interest
        union all
        select * from pool_trending
        union all
        select * from pool_recent
      ) u
    )
    select coalesce(array_agg(mc.id order by mc.created_at desc, mc.id desc), '{}'::uuid[])
      into v_raw
      from (
        select m.id, m.created_at
        from merged_candidates m
        join public.public_feed_posts p on p.id = m.id
        where not (p.author_id = any(v_blocked))
          and not public.user_is_banned(p.author_id)
          and not exists (
            select 1 from public.public_feed_reports r
            where r.post_id = p.id and r.reporter_id = v_viewer
          )
          and not exists (
            select 1 from public.feed_interest_signals s_hide
            where s_hide.viewer_id = v_viewer
              and s_hide.post_id = p.id
              and (s_hide.hidden or s_hide.interest <= -2.0)
          )
        order by m.created_at desc, m.id desc
        limit 1200
      ) mc;

    -- Single-pass statistical scoring, diversity dampening & creator spacing
    with decayed_features as materialized (
      select feature_key,
             score * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - updated_at)))) as weight
      from public.feed_user_interest_profiles
      where viewer_id = v_viewer
      order by abs(score) desc
      limit 64
    ),
    decayed_authors as materialized (
      select author_id,
             score * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - updated_at)))) as weight
      from public.feed_user_author_profiles
      where viewer_id = v_viewer
      order by abs(score) desc
      limit 128
    ),
    seen_posts as materialized (
      select v.post_id
      from public.public_feed_post_views v
      where v.viewer_id = v_viewer and v.post_id = any(v_raw)
      union
      select e.post_id
      from public.public_feed_impression_events e
      where e.post_id = any(v_raw)
        and e.counted
        and e.actor_key = 'u:' || encode(sha256(convert_to(v_viewer::text, 'UTF8')), 'hex')
      union
      select l.post_id
      from public.public_feed_likes l
      where l.user_id = v_viewer and l.post_id = any(v_raw)
      union
      select sv.post_id
      from public.public_feed_saves sv
      where sv.user_id = v_viewer and sv.post_id = any(v_raw)
      union
      select rp.post_id
      from public.public_feed_reposts rp
      where rp.user_id = v_viewer and rp.post_id = any(v_raw)
      union
      select ie.post_id
      from public.feed_interaction_events ie
      where ie.viewer_id = v_viewer and ie.post_id = any(v_raw)
    ),
    candidate_features as (
      select p.id as post_id,
             coalesce(
               sum(
                 df.weight * case
                   when df.feature_key like 'topic:%' then 1.0
                   when df.feature_key like 'tag:%' then 0.95
                   else 0.35
                 end
               ) / greatest(1.0, sqrt(greatest(1, cardinality(p.content_tags))::double precision)),
               0.0
             ) as feature_dot
      from public.public_feed_posts p
      left join lateral unnest(
        case
          when cardinality(p.content_tags) > 0 then p.content_tags
          else public.extract_feed_post_features(p.body, p.topic)
        end
      ) as tag(key) on true
      left join decayed_features df on df.feature_key = tag.key
      where p.id = any(v_raw)
      group by p.id, p.content_tags
    ),
    scored as (
      select
        p.id,
        p.author_id,
        p.created_at,
        coalesce(p.topic, p.content_tags[1], 'general') as diversity_bucket,
        (
          -- 1. Dual-horizon freshness (30h decay + 4h breaking recency boost)
          1.85 * exp(-greatest(0.0, extract(epoch from (now() - p.created_at)) / 3600.0) / 30.0)
          + 0.45 * exp(-greatest(0.0, extract(epoch from (now() - p.created_at)) / 3600.0) / 4.0)

          -- 2. Personalized content-feature affinity (clamped [-2.4, +3.2])
          + greatest(-2.4, least(3.2, coalesce(cf.feature_dot, 0.0) * 1.15))

          -- 3. Personalized creator affinity & follow boost
          --    (positive boost strictly gated on `not is_anonymous`!)
          + (
            tanh(
              (case
                when not coalesce(p.is_anonymous, true) then coalesce(da.weight, 0.0)
                else least(0.0, coalesce(da.weight, 0.0))
              end) / 2.5
            ) * 1.10
          )
          + (
            case
              when not coalesce(p.is_anonymous, true) and p.author_id = any(v_followed) then 1.35
              else 0.0
            end
          )

          -- 4. Bayesian-smoothed empirical engagement utility (prior M = 25) + log volume
          + least(
            1.10,
            (
              ((greatest(0, p.like_count_cached) + 1.0) * 3.2)
              + ((greatest(0, p.reply_count_cached) + 0.375) * 6.5)
              + ((greatest(0, p.repost_count_cached) + 0.25) * 5.5)
              + ((greatest(0, p.save_count_cached) + 0.30) * 4.5)
            ) / (
              greatest(
                coalesce(p.view_count, 0),
                greatest(0, p.like_count_cached) + greatest(0, p.reply_count_cached)
                  + greatest(0, p.repost_count_cached) + greatest(0, p.save_count_cached)
              ) + 25.0
            )
          )
          + least(
            1.15,
            ln(
              1.0
              + greatest(0, p.like_count_cached)
              + greatest(0, p.reply_count_cached) * 2.2
              + greatest(0, p.repost_count_cached) * 1.9
              + greatest(0, p.save_count_cached) * 1.6
            ) / 4.2
          )

          -- 5. Content-quality & anti-spam / moderation dampening
          + (
            case
              when char_length(btrim(coalesce(p.body, ''))) between 35 and 650 then 0.28
              when char_length(btrim(coalesce(p.body, ''))) > 650 then 0.18
              when char_length(btrim(coalesce(p.body, ''))) < 12
                   and p.image_preview is null
                   and coalesce(cardinality(p.poll_options), 0) < 2 then -0.25
              else 0.05
            end
          )
          + (case when p.image_preview is not null then 0.16 else 0.0 end)
          + (case when coalesce(cardinality(p.poll_options), 0) >= 2 then 0.14 else 0.0 end)
          - least(1.50, greatest(0, p.report_count_cached) * 0.55)
          - least(1.20, coalesce(ms.strikes, 0) * 0.45)

          -- 6. Language affinity (soft signal, never a hard filter).
          --    Unknown post language or unknown viewer language is neutral.
          + (
            case
              when v_viewer_lang = '' then 0.0
              when p.detected_language is null or btrim(p.detected_language) = '' then 0.0
              when lower(split_part(p.detected_language, '-', 1)) = v_viewer_lang then 0.45
              else -0.35
            end
          )

          -- 7. Country relevance (soft local boost).
          --    Uses author profile country inside SECURITY DEFINER only; never exposed.
          + (
            case
              when v_viewer_country = '' then 0.0
              when coalesce(upper(btrim(ap.country_code)), '') = v_viewer_country then 0.30
              else 0.0
            end
          )

          -- 8. Deterministic viewer-session exploration & seen/interacted novelty demotion
          + ((('x' || substr(md5(v_viewer::text || ':' || p.id::text || ':' || v_seed), 1, 7))::bit(28)::bigint / 268435456.0) * v_explore_weight)
          - (case when sp.post_id is not null then 1.65 else 0.0 end)
        ) as raw_score
      from public.public_feed_posts p
      left join candidate_features cf on cf.post_id = p.id
      left join decayed_authors da on da.author_id = p.author_id
      left join seen_posts sp on sp.post_id = p.id
      left join public.public_moderation_strikes ms on ms.user_id = p.author_id
      left join public.profiles ap on ap.id = p.author_id
      where p.id = any(v_raw)
    ),
    diversified as (
      select
        sc.*,
        row_number() over (partition by sc.author_id order by sc.raw_score desc, sc.created_at desc, sc.id desc) as author_pos,
        row_number() over (partition by sc.diversity_bucket order by sc.raw_score desc, sc.created_at desc, sc.id desc) as topic_pos
      from scored sc
    ),
    final_ranked as (
      select
        d.id,
        d.created_at,
        (d.raw_score - (d.author_pos - 1) * 0.85 - least((d.topic_pos - 1) * 0.12, 1.35)) as final_score
      from diversified d
    )
    select coalesce(array_agg(fr.id order by fr.final_score desc, fr.created_at desc, fr.id desc), '{}'::uuid[])
      into v_ids
      from final_ranked fr;

    if cardinality(v_raw) > 0 then
      select p.created_at, p.id
        into v_before, v_before_id
        from public.public_feed_posts p
       where p.id = v_raw[cardinality(v_raw)];
    end if;

    insert into public.feed_rank_sessions (
      viewer_id, post_ids, before_at, before_id, more_candidates, strategy
    )
    values (
      v_viewer,
      coalesce(v_ids, '{}'::uuid[]),
      v_before,
      v_before_id,
      cardinality(v_raw) >= 600,
      'hybrid_v3_lang_country'
    )
    returning * into s;

    v_cursor := 0;
  end if;

  v_slice := s.post_ids[v_cursor + 1 : v_cursor + v_limit];

  select coalesce(jsonb_agg(returned.item order by returned.position), '[]'::jsonb)
    into v_rows
    from public.feed_public_rows(v_slice, false) with ordinality as returned(item, position);

  return jsonb_build_object(
    'session_id', s.id,
    'cursor', least(v_cursor + v_limit, cardinality(s.post_ids)),
    'has_more', v_cursor + v_limit < cardinality(s.post_ids) or s.more_candidates,
    'strategy', coalesce(s.strategy, 'hybrid_v3_lang_country'),
    'rows', v_rows
  );
end;
$$;
revoke all on function public.feed_recommendation_page(uuid, integer, integer) from public, anon;
grant execute on function public.feed_recommendation_page(uuid, integer, integer) to authenticated, service_role;

comment on function public.feed_recommendation_page(uuid, integer, integer) is
  'For You feed ranking: freshness, interest affinity, engagement, quality, diversity, plus soft language affinity and country relevance. Language/country are signals, not hard filters.';

notify pgrst, 'reload schema';

commit;
