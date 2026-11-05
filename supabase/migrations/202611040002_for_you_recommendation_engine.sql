-- ============================================================================
-- 202611040002_for_you_recommendation_engine.sql
--
-- WHISPER ZERO-ADDITIONAL-HOSTING PERSONALIZED "FOR YOU" RECOMMENDATION ENGINE
--
-- Upgrades the public-feed recommendation pipeline in PostgreSQL without any
-- external AI APIs, paid inference services, or pgvector bloat (pgvector is
-- intentionally omitted because client/server neural embeddings are not
-- universally generated across Web and Expo React Native).
--
-- Core capabilities:
--   1. Public-content feature extraction (`extract_feed_post_features`):
--      explicit topics, #hashtags, curated lexical topic taxonomy, and salient
--      stemmed public keywords stored in `public_feed_posts.content_tags` (GIN).
--   2. Continuous personalization with 7-day exponential time decay
--      (`feed_user_interest_profiles`, `feed_user_author_profiles`, and
--      deduplicated `feed_interaction_events`) updated automatically from
--      public likes, replies, quotes, reposts, saves, poll votes, follows,
--      meaningful reading dwell time, post opens, skips, hides, and reports.
--   3. Multi-source X-inspired candidate retrieval + statistical Bayesian
--      ranking (`feed_recommendation_page`):
--        - Followed non-anonymous accounts (`public.follows`)
--        - Interest-matched public posts (`content_tags && top_tags`)
--        - Trending engagement-velocity posts
--        - Fresh recent posts + cold-start exploration
--      Scored via time-decayed relevance, Beta-Binomial smoothed engagement
--      rates, freshness, structural content quality, anti-spam/strike filters,
--      seen-post demotion, and creator/topic diversity with stable session
--      cursor pagination.
--   4. Strict privacy & anonymity firewall:
--      Never reads private `messages`, `conversations`, `direct_messages`,
--      `anonymous_hint_metadata`, or `anonymous_sender_reveals`. Positive
--      author affinity and `follows` boosts NEVER apply to `is_anonymous`
--      posts so following a profile can never correlate anonymous whispers.
-- ============================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Schema extensions & materialized counters/tags on public_feed_posts
-- ---------------------------------------------------------------------------

alter table public.public_feed_posts
  add column if not exists content_tags text[] not null default '{}'::text[];
alter table public.public_feed_posts
  add column if not exists like_count_cached integer not null default 0;
alter table public.public_feed_posts
  add column if not exists reply_count_cached integer not null default 0;
alter table public.public_feed_posts
  add column if not exists repost_count_cached integer not null default 0;
alter table public.public_feed_posts
  add column if not exists save_count_cached integer not null default 0;
alter table public.public_feed_posts
  add column if not exists report_count_cached integer not null default 0;

alter table public.feed_interest_signals
  add column if not exists dwell_ms integer not null default 0;
alter table public.feed_interest_signals
  add column if not exists open_count integer not null default 0;
alter table public.feed_interest_signals
  add column if not exists skip_count integer not null default 0;
alter table public.feed_interest_signals
  add column if not exists hidden boolean not null default false;

alter table public.feed_rank_sessions
  add column if not exists strategy text not null default 'hybrid_v2';

create table if not exists public.feed_interaction_events (
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  event_id uuid not null,
  post_id uuid not null,
  signal_kind text not null check (
    signal_kind in ('read', 'skip', 'open', 'not_interested', 'hide', 'interested', 'share')
  ),
  dwell_ms integer not null default 0 check (dwell_ms between 0 and 600000),
  weight double precision not null default 0 check (weight between -5 and 5),
  created_at timestamptz not null default now(),
  primary key (viewer_id, event_id)
);

create table if not exists public.feed_user_interest_profiles (
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  feature_key text not null check (char_length(feature_key) between 3 and 64),
  score double precision not null default 0 check (score between -5 and 8),
  positive_count integer not null default 0 check (positive_count >= 0),
  negative_count integer not null default 0 check (negative_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (viewer_id, feature_key)
);

create table if not exists public.feed_user_author_profiles (
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  score double precision not null default 0 check (score between -5 and 8),
  updated_at timestamptz not null default now(),
  primary key (viewer_id, author_id),
  constraint feed_author_profile_no_self check (viewer_id <> author_id)
);

-- Strict RLS: viewers may inspect only their own profile/events; all mutations
-- happen exclusively through SECURITY DEFINER RPCs and server triggers.
alter table public.feed_interaction_events enable row level security;
alter table public.feed_user_interest_profiles enable row level security;
alter table public.feed_user_author_profiles enable row level security;

drop policy if exists "Read own feed interaction events" on public.feed_interaction_events;
create policy "Read own feed interaction events"
  on public.feed_interaction_events for select to authenticated
  using (viewer_id = auth.uid());

drop policy if exists "Read own feed interest profile" on public.feed_user_interest_profiles;
create policy "Read own feed interest profile"
  on public.feed_user_interest_profiles for select to authenticated
  using (viewer_id = auth.uid());

drop policy if exists "Read own feed author profile" on public.feed_user_author_profiles;
create policy "Read own feed author profile"
  on public.feed_user_author_profiles for select to authenticated
  using (viewer_id = auth.uid());

revoke all on public.feed_interaction_events from public, anon, authenticated;
revoke all on public.feed_user_interest_profiles from public, anon, authenticated;
revoke all on public.feed_user_author_profiles from public, anon, authenticated;
grant select on public.feed_interaction_events to authenticated, service_role;
grant select on public.feed_user_interest_profiles to authenticated, service_role;
grant select on public.feed_user_author_profiles to authenticated, service_role;
grant insert, update, delete on public.feed_interaction_events to service_role;
grant insert, update, delete on public.feed_user_interest_profiles to service_role;
grant insert, update, delete on public.feed_user_author_profiles to service_role;

-- Indexes for fast multi-source candidate retrieval & interest lookups.
create index if not exists public_feed_posts_content_tags_gin
  on public.public_feed_posts using gin (content_tags)
  where parent_post_id is null and not hidden;

create index if not exists public_feed_posts_trending_candidates_idx
  on public.public_feed_posts (like_count_cached desc, reply_count_cached desc, created_at desc, id desc)
  where parent_post_id is null and not hidden;

create index if not exists public_feed_posts_author_public_roots_idx
  on public.public_feed_posts (author_id, created_at desc, id desc)
  where parent_post_id is null and not hidden and not is_anonymous;

create index if not exists feed_user_interest_profiles_top_idx
  on public.feed_user_interest_profiles (viewer_id, score desc, updated_at desc);

create index if not exists feed_user_author_profiles_top_idx
  on public.feed_user_author_profiles (viewer_id, score desc, updated_at desc);

create index if not exists feed_interaction_events_recent_idx
  on public.feed_interaction_events (viewer_id, created_at desc);

create index if not exists follows_follower_recent_idx
  on public.follows (follower_id, created_at desc);

-- ---------------------------------------------------------------------------
-- 2. Lexical & taxonomy content-feature extraction (zero external AI needed)
-- ---------------------------------------------------------------------------

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'extract_feed_post_features'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.extract_feed_post_features(p_body text, p_topic text default null)
returns text[]
language plpgsql
immutable
parallel safe
set search_path = pg_catalog, public
as $$
declare
  v_features text[] := '{}'::text[];
  v_topic text;
  v_raw text;
  v_clean text;
  v_tokens text[];
  v_tag record;
  v_kw text;
  v_inferred integer := 0;
begin
  v_topic := regexp_replace(lower(btrim(coalesce(p_topic, ''))), '[^a-z0-9_]+', '', 'g');
  if char_length(v_topic) between 2 and 32 then
    v_features := array_append(v_features, 'topic:' || v_topic);
  end if;

  v_raw := left(coalesce(p_body, ''), 2000);
  if v_raw = '' then
    return v_features;
  end if;

  -- 1. Explicit #hashtags (up to 5)
  for v_tag in
    select distinct lower(m[1]) as tag
    from regexp_matches(v_raw, '(?:^|[\s(])#([a-zA-Z][a-zA-Z0-9_]{1,29})', 'g') as m
    limit 5
  loop
    if not (('tag:' || v_tag.tag) = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'tag:' || v_tag.tag);
    end if;
  end loop;

  -- Strip URLs and @handles so links/usernames never pollute topic signals
  v_clean := lower(v_raw);
  v_clean := regexp_replace(v_clean, 'https?://\S+', ' ', 'g');
  v_clean := regexp_replace(v_clean, '@[a-z0-9_.-]+', ' ', 'g');
  v_clean := regexp_replace(v_clean, '[^a-z0-9\s]+', ' ', 'g');
  v_tokens := regexp_split_to_array(btrim(v_clean), '\s+');

  -- 2. Curated public-domain lexical taxonomy (up to 3 inferred clusters)
  if v_tokens && array['music','song','songs','album','playlist','afrobeats','hiphop','rapper','singer','concert','lyrics','guitar','piano','spotify','melody','melodies','soundtrack','burna','wizkid','davido','asake','rema','amapiano'] then
    if not ('topic:music' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:music'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['tech','coding','code','programming','software','developer','javascript','typescript','python','react','nextjs','linux','github','startup','engineer','engineering','algorithm','database','postgres','cloud','cybersecurity','android','iphone','laptop'] then
    if not ('topic:tech' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:tech'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['football','soccer','basketball','arsenal','chelsea','madrid','barcelona','liverpool','united','champions','league','match','goal','coach','striker','tennis','athletics','nba','fifa','afcon'] then
    if not ('topic:sports' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:sports'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['crush','dating','relationship','relationships','boyfriend','girlfriend','marriage','heartbreak','breakup','romance','partner','situationship','talkingstage','loyal','cheating','wedding'] then
    if not ('topic:relationships' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:relationships'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['campus','university','college','lecture','lecturer','exam','exams','semester','hostel','freshers','graduation','thesis','assignment','library','faculty','department','cgpa','student','students'] then
    if not ('topic:campus' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:campus'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['career','interview','resume','hiring','remote','salary','promotion','internship','freelance','office','manager','business','founder','founderlife','workplace','client','clients'] then
    if not ('topic:career' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:career'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['money','finance','investing','investment','stocks','savings','budget','crypto','bitcoin','trading','wealth','income','inflation','naira','dollar'] then
    if not ('topic:finance' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:finance'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['gaming','gamer','playstation','xbox','nintendo','valorant','minecraft','fortnite','esports','codm','elden','gta','steam'] then
    if not ('topic:gaming' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:gaming'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['movie','movies','cinema','netflix','anime','manga','series','episode','finale','director','actor','nollywood','marvel'] then
    if not ('topic:movies' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:movies'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['therapy','healing','anxiety','peace','sleep','mental','health','workout','fitness','running','meditation','gratitude','journal'] then
    if not ('topic:wellness' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:wellness'); v_inferred := v_inferred + 1;
    end if;
  end if;
  if v_inferred < 3 and v_tokens && array['food','cooking','recipe','jollof','suya','coffee','restaurant','breakfast','dinner','lunch','baking','pasta','shawarma'] then
    if not ('topic:food' = any(v_features)) and cardinality(v_features) < 12 then
      v_features := array_append(v_features, 'topic:food'); v_inferred := v_inferred + 1;
    end if;
  end if;

  -- 3. Salient stemmed public keywords (up to 5 specific non-stopword terms)
  for v_kw in
    with raw_words as (
      select
        case
          when char_length(tok) > 6 and right(tok, 3) = 'ing' then left(tok, char_length(tok) - 3)
          when char_length(tok) > 5 and right(tok, 2) in ('ed', 'es') then left(tok, char_length(tok) - 2)
          when char_length(tok) > 5 and right(tok, 1) = 's' and right(tok, 2) <> 'ss' then left(tok, char_length(tok) - 1)
          else tok
        end as stem
      from unnest(v_tokens) as tok
      where char_length(tok) between 4 and 24
        and tok !~ '^[0-9]+$'
        and tok not in (
          'about','actually','after','again','also','always','another','anyone','anything','around',
          'because','been','before','being','between','both','could','different','does','doing',
          'done','down','each','even','evening','every','everyone','everything','feel','feels',
          'felt','find','first','friday','from','getting','give','going','good','great','have',
          'having','here','honestly','into','just','keep','know','like','literally','little',
          'look','looking','love','made','make','makes','making','many','maybe','mean','monday',
          'more','morning','most','much','must','need','never','next','night','nobody','nothing',
          'only','other','over','people','post','posts','really','right','said','same','should',
          'since','some','someone','something','still','such','take','tell','than','that','their',
          'them','then','there','these','they','thing','things','think','thinking','this','those',
          'though','through','time','today','tomorrow','tonight','very','want','weekend','well',
          'were','what','when','where','which','while','whisper','whispers','with','without',
          'would','year','years','yesterday','your','youre','dont','cant','wont','isnt','arent',
          'wasnt','didnt'
        )
    )
    select stem
    from raw_words
    where char_length(stem) >= 4
    group by stem
    order by count(*) desc, char_length(stem) desc, stem asc
    limit 5
  loop
    if cardinality(v_features) < 12 and not (('kw:' || v_kw) = any(v_features)) then
      v_features := array_append(v_features, 'kw:' || v_kw);
    end if;
  end loop;

  return v_features;
end;
$$;
revoke all on function public.extract_feed_post_features(text, text) from public;
grant execute on function public.extract_feed_post_features(text, text) to anon, authenticated, service_role;

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'trg_feed_post_features_before_write'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.trg_feed_post_features_before_write()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  new.content_tags := public.extract_feed_post_features(new.body, new.topic);
  return new;
end;
$$;
revoke all on function public.trg_feed_post_features_before_write() from public, anon, authenticated;
grant execute on function public.trg_feed_post_features_before_write() to service_role;

drop trigger if exists trg_feed_post_features_before_write on public.public_feed_posts;
create trigger trg_feed_post_features_before_write
  before insert or update of body, topic on public.public_feed_posts
  for each row execute function public.trg_feed_post_features_before_write();

-- Backfill cached counts and content_tags on active posts (bounded to live feed window).
update public.public_feed_posts p
set
  content_tags = public.extract_feed_post_features(p.body, p.topic),
  like_count_cached = (select count(*)::integer from public.public_feed_likes l where l.post_id = p.id),
  reply_count_cached = (
    select count(*)::integer from public.public_feed_posts r
    where r.parent_post_id = p.id and not coalesce(r.hidden, false)
  ),
  repost_count_cached = (select count(*)::integer from public.public_feed_reposts rp where rp.post_id = p.id),
  save_count_cached = (select count(*)::integer from public.public_feed_saves s where s.post_id = p.id),
  report_count_cached = (select count(*)::integer from public.public_feed_reports fr where fr.post_id = p.id)
where p.expires_at > now() - interval '1 day';

-- ---------------------------------------------------------------------------
-- 3. Continuous exponential time-decayed interest profile updater (7d half-life)
-- ---------------------------------------------------------------------------

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'apply_feed_interest_delta'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.apply_feed_interest_delta(
  p_viewer uuid,
  p_post_id uuid,
  p_feature_delta double precision,
  p_author_delta double precision
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_post record;
  v_tags text[];
  v_feat text;
  -- ln(2) / (7 * 86400) = 0.000001146076687 (exact 7-day half-life)
  c_lambda constant double precision := 0.000001146076687;
begin
  if p_viewer is null or p_post_id is null then
    return;
  end if;

  select p.id, p.author_id, p.body, p.topic, p.content_tags, coalesce(p.is_anonymous, true) as is_anon
  into v_post
  from public.public_feed_posts p
  where p.id = p_post_id and not coalesce(p.hidden, false);

  if not found or v_post.author_id is null or v_post.author_id = p_viewer then
    return;
  end if;

  v_tags := case
    when v_post.content_tags is not null and cardinality(v_post.content_tags) > 0 then v_post.content_tags
    else public.extract_feed_post_features(v_post.body, v_post.topic)
  end;

  if p_feature_delta <> 0 and cardinality(v_tags) > 0 then
    foreach v_feat in array v_tags loop
      insert into public.feed_user_interest_profiles (
        viewer_id, feature_key, score,
        positive_count, negative_count, updated_at
      )
      values (
        p_viewer,
        v_feat,
        greatest(-5.0, least(8.0, p_feature_delta)),
        case when p_feature_delta > 0 then 1 else 0 end,
        case when p_feature_delta < 0 then 1 else 0 end,
        now()
      )
      on conflict (viewer_id, feature_key) do update set
        score = greatest(
          -5.0,
          least(
            8.0,
            feed_user_interest_profiles.score * exp(
              -c_lambda * greatest(0.0, extract(epoch from (now() - feed_user_interest_profiles.updated_at)))
            ) + p_feature_delta
          )
        ),
        positive_count = feed_user_interest_profiles.positive_count + case when p_feature_delta > 0 then 1 else 0 end,
        negative_count = feed_user_interest_profiles.negative_count + case when p_feature_delta < 0 then 1 else 0 end,
        updated_at = now();
    end loop;
  end if;

  -- Privacy invariant: positive creator affinity ONLY updates when the post is
  -- explicitly non-anonymous (`not v_post.is_anon`). Negative dampening applies
  -- regardless so hiding/reporting an abusive sender suppresses repeat spam.
  if p_author_delta < 0 or (p_author_delta > 0 and not v_post.is_anon) then
    insert into public.feed_user_author_profiles (viewer_id, author_id, score, updated_at)
    values (p_viewer, v_post.author_id, greatest(-5.0, least(8.0, p_author_delta)), now())
    on conflict (viewer_id, author_id) do update set
      score = greatest(
        -5.0,
        least(
          8.0,
          feed_user_author_profiles.score * exp(
            -c_lambda * greatest(0.0, extract(epoch from (now() - feed_user_author_profiles.updated_at)))
          ) + p_author_delta
        )
      ),
      updated_at = now();
  end if;
end;
$$;
revoke all on function public.apply_feed_interest_delta(uuid, uuid, double precision, double precision) from public, anon, authenticated;
grant execute on function public.apply_feed_interest_delta(uuid, uuid, double precision, double precision) to service_role;

-- Cold-start profile builder: populates decayed interest & author profiles from
-- the viewer's existing public interactions (never reading private messages/hints).
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'rebuild_user_feed_interest_profile'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.rebuild_user_feed_interest_profile(p_viewer uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  c_lambda constant double precision := 0.000001146076687;
begin
  if p_viewer is null then return; end if;

  with raw_events as (
    select p.id as post_id, p.author_id, coalesce(p.is_anonymous, true) as is_anon,
           coalesce(nullif(p.content_tags, '{}'::text[]), public.extract_feed_post_features(p.body, p.topic)) as tags,
           1.2::double precision * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - l.created_at)))) as weight
    from public.public_feed_likes l
    join public.public_feed_posts p on p.id = l.post_id
    where l.user_id = p_viewer and l.created_at > now() - interval '30 days'
      and p.author_id <> p_viewer and not coalesce(p.hidden, false)
    union all
    select p.id, p.author_id, coalesce(p.is_anonymous, true),
           coalesce(nullif(p.content_tags, '{}'::text[]), public.extract_feed_post_features(p.body, p.topic)),
           1.5::double precision * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - s.created_at))))
    from public.public_feed_saves s
    join public.public_feed_posts p on p.id = s.post_id
    where s.user_id = p_viewer and s.created_at > now() - interval '30 days'
      and p.author_id <> p_viewer and not coalesce(p.hidden, false)
    union all
    select p.id, p.author_id, coalesce(p.is_anonymous, true),
           coalesce(nullif(p.content_tags, '{}'::text[]), public.extract_feed_post_features(p.body, p.topic)),
           1.6::double precision * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - r.created_at))))
    from public.public_feed_reposts r
    join public.public_feed_posts p on p.id = r.post_id
    where r.user_id = p_viewer and r.created_at > now() - interval '30 days'
      and p.author_id <> p_viewer and not coalesce(p.hidden, false)
    union all
    select parent.id, parent.author_id, coalesce(parent.is_anonymous, true),
           coalesce(nullif(parent.content_tags, '{}'::text[]), public.extract_feed_post_features(parent.body, parent.topic)),
           1.8::double precision * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - reply.created_at))))
    from public.public_feed_posts reply
    join public.public_feed_posts parent on parent.id = reply.parent_post_id
    where reply.author_id = p_viewer and not coalesce(reply.hidden, false)
      and reply.created_at > now() - interval '30 days'
      and parent.author_id <> p_viewer and not coalesce(parent.hidden, false)
    union all
    select q.id, q.author_id, coalesce(q.is_anonymous, true),
           coalesce(nullif(q.content_tags, '{}'::text[]), public.extract_feed_post_features(q.body, q.topic)),
           1.7::double precision * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - qp.created_at))))
    from public.public_feed_posts qp
    join public.public_feed_posts q on q.id = qp.quote_post_id
    where qp.author_id = p_viewer and not coalesce(qp.hidden, false)
      and qp.created_at > now() - interval '30 days'
      and q.author_id <> p_viewer and not coalesce(q.hidden, false)
    union all
    select p.id, p.author_id, coalesce(p.is_anonymous, true),
           coalesce(nullif(p.content_tags, '{}'::text[]), public.extract_feed_post_features(p.body, p.topic)),
           i.interest * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - i.updated_at))))
    from public.feed_interest_signals i
    join public.public_feed_posts p on p.id = i.post_id
    where i.viewer_id = p_viewer and i.updated_at > now() - interval '30 days'
      and p.author_id <> p_viewer
  ),
  agg_features as (
    select feat as feature_key,
           greatest(-5.0, least(8.0, sum(e.weight))) as score,
           count(*) filter (where e.weight > 0)::integer as pos_cnt,
           count(*) filter (where e.weight < 0)::integer as neg_cnt
    from raw_events e, unnest(e.tags) as feat
    group by feat
  )
  insert into public.feed_user_interest_profiles (viewer_id, feature_key, score, positive_count, negative_count, updated_at)
  select p_viewer, feature_key, score, pos_cnt, neg_cnt, now()
  from agg_features
  where abs(score) >= 0.02
  on conflict (viewer_id, feature_key) do update set
    score = excluded.score,
    positive_count = greatest(feed_user_interest_profiles.positive_count, excluded.positive_count),
    negative_count = greatest(feed_user_interest_profiles.negative_count, excluded.negative_count),
    updated_at = now();

  with raw_authors as (
    select f.following_id as author_id,
           2.0::double precision * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - f.created_at)))) as weight
    from public.follows f
    where f.follower_id = p_viewer and f.following_id <> p_viewer
    union all
    select p.author_id,
           0.9::double precision * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - l.created_at))))
    from public.public_feed_likes l
    join public.public_feed_posts p on p.id = l.post_id
    where l.user_id = p_viewer and l.created_at > now() - interval '30 days'
      and p.author_id <> p_viewer and not coalesce(p.is_anonymous, true) and not coalesce(p.hidden, false)
    union all
    select p.author_id,
           i.interest * 0.6 * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - i.updated_at))))
    from public.feed_interest_signals i
    join public.public_feed_posts p on p.id = i.post_id
    where i.viewer_id = p_viewer and i.updated_at > now() - interval '30 days'
      and p.author_id <> p_viewer and (i.interest < 0 or not coalesce(p.is_anonymous, true))
  ),
  agg_authors as (
    select author_id, greatest(-5.0, least(8.0, sum(weight))) as score
    from raw_authors
    where author_id is not null
    group by author_id
  )
  insert into public.feed_user_author_profiles (viewer_id, author_id, score, updated_at)
  select p_viewer, author_id, score, now()
  from agg_authors
  where abs(score) >= 0.02
  on conflict (viewer_id, author_id) do update set
    score = excluded.score,
    updated_at = now();
end;
$$;
revoke all on function public.rebuild_user_feed_interest_profile(uuid) from public, anon, authenticated;
grant execute on function public.rebuild_user_feed_interest_profile(uuid) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Continuous personalization triggers on public interactions & counters
-- ---------------------------------------------------------------------------

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'trg_feed_like_personalize'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.trg_feed_like_personalize()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts
       set like_count_cached = greatest(0, coalesce(like_count_cached, 0) + 1)
     where id = new.post_id;
    perform public.apply_feed_interest_delta(new.user_id, new.post_id, 1.2, 0.8);
    return new;
  elsif tg_op = 'DELETE' then
    update public.public_feed_posts
       set like_count_cached = greatest(0, coalesce(like_count_cached, 0) - 1)
     where id = old.post_id;
    perform public.apply_feed_interest_delta(old.user_id, old.post_id, -0.8, -0.5);
    return old;
  end if;
  return null;
end;
$$;
revoke all on function public.trg_feed_like_personalize() from public, anon, authenticated;
grant execute on function public.trg_feed_like_personalize() to service_role;

drop trigger if exists trg_feed_like_personalize on public.public_feed_likes;
create trigger trg_feed_like_personalize
  after insert or delete on public.public_feed_likes
  for each row execute function public.trg_feed_like_personalize();

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'trg_feed_save_personalize'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.trg_feed_save_personalize()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts
       set save_count_cached = greatest(0, coalesce(save_count_cached, 0) + 1)
     where id = new.post_id;
    perform public.apply_feed_interest_delta(new.user_id, new.post_id, 1.5, 0.9);
    return new;
  elsif tg_op = 'DELETE' then
    update public.public_feed_posts
       set save_count_cached = greatest(0, coalesce(save_count_cached, 0) - 1)
     where id = old.post_id;
    perform public.apply_feed_interest_delta(old.user_id, old.post_id, -0.8, -0.4);
    return old;
  end if;
  return null;
end;
$$;
revoke all on function public.trg_feed_save_personalize() from public, anon, authenticated;
grant execute on function public.trg_feed_save_personalize() to service_role;

drop trigger if exists trg_feed_save_personalize on public.public_feed_saves;
create trigger trg_feed_save_personalize
  after insert or delete on public.public_feed_saves
  for each row execute function public.trg_feed_save_personalize();

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'trg_feed_repost_personalize'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.trg_feed_repost_personalize()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    update public.public_feed_posts
       set repost_count_cached = greatest(0, coalesce(repost_count_cached, 0) + 1)
     where id = new.post_id;
    perform public.apply_feed_interest_delta(new.user_id, new.post_id, 1.6, 1.0);
    return new;
  elsif tg_op = 'DELETE' then
    update public.public_feed_posts
       set repost_count_cached = greatest(0, coalesce(repost_count_cached, 0) - 1)
     where id = old.post_id;
    perform public.apply_feed_interest_delta(old.user_id, old.post_id, -0.9, -0.5);
    return old;
  end if;
  return null;
end;
$$;
revoke all on function public.trg_feed_repost_personalize() from public, anon, authenticated;
grant execute on function public.trg_feed_repost_personalize() to service_role;

drop trigger if exists trg_feed_repost_personalize on public.public_feed_reposts;
create trigger trg_feed_repost_personalize
  after insert or delete on public.public_feed_reposts
  for each row execute function public.trg_feed_repost_personalize();

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'trg_feed_post_activity_personalize'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.trg_feed_post_activity_personalize()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  if tg_op = 'INSERT' then
    if new.parent_post_id is not null and not coalesce(new.hidden, false) then
      update public.public_feed_posts
         set reply_count_cached = greatest(0, coalesce(reply_count_cached, 0) + 1)
       where id = new.parent_post_id;
      perform public.apply_feed_interest_delta(new.author_id, new.parent_post_id, 1.8, 1.1);
    end if;
    if new.quote_post_id is not null and not coalesce(new.hidden, false) then
      perform public.apply_feed_interest_delta(new.author_id, new.quote_post_id, 1.7, 1.0);
    end if;
    return new;
  elsif tg_op = 'UPDATE' then
    if new.parent_post_id is not null and coalesce(old.hidden, false) is distinct from coalesce(new.hidden, false) then
      update public.public_feed_posts
         set reply_count_cached = greatest(
           0,
           coalesce(reply_count_cached, 0) + case when coalesce(new.hidden, false) then -1 else 1 end
         )
       where id = new.parent_post_id;
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    if old.parent_post_id is not null and not coalesce(old.hidden, false) then
      update public.public_feed_posts
         set reply_count_cached = greatest(0, coalesce(reply_count_cached, 0) - 1)
       where id = old.parent_post_id;
    end if;
    return old;
  end if;
  return null;
end;
$$;
revoke all on function public.trg_feed_post_activity_personalize() from public, anon, authenticated;
grant execute on function public.trg_feed_post_activity_personalize() to service_role;

drop trigger if exists trg_feed_post_activity_personalize on public.public_feed_posts;
create trigger trg_feed_post_activity_personalize
  after insert or update of hidden or delete on public.public_feed_posts
  for each row execute function public.trg_feed_post_activity_personalize();

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'trg_feed_poll_vote_personalize'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.trg_feed_poll_vote_personalize()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform public.apply_feed_interest_delta(new.user_id, new.post_id, 0.7, 0.4);
  return new;
end;
$$;
revoke all on function public.trg_feed_poll_vote_personalize() from public, anon, authenticated;
grant execute on function public.trg_feed_poll_vote_personalize() to service_role;

drop trigger if exists trg_feed_poll_vote_personalize on public.public_feed_poll_votes;
create trigger trg_feed_poll_vote_personalize
  after insert on public.public_feed_poll_votes
  for each row execute function public.trg_feed_poll_vote_personalize();

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'trg_feed_report_personalize'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.trg_feed_report_personalize()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  update public.public_feed_posts
     set report_count_cached = greatest(0, coalesce(report_count_cached, 0) + 1)
   where id = new.post_id;
  perform public.apply_feed_interest_delta(new.reporter_id, new.post_id, -2.0, -3.0);
  return new;
end;
$$;
revoke all on function public.trg_feed_report_personalize() from public, anon, authenticated;
grant execute on function public.trg_feed_report_personalize() to service_role;

drop trigger if exists trg_feed_report_personalize on public.public_feed_reports;
create trigger trg_feed_report_personalize
  after insert on public.public_feed_reports
  for each row execute function public.trg_feed_report_personalize();

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'trg_follow_personalize'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.trg_follow_personalize()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  c_lambda constant double precision := 0.000001146076687;
begin
  if tg_op = 'INSERT' and new.follower_id <> new.following_id then
    insert into public.feed_user_author_profiles (viewer_id, author_id, score, updated_at)
    values (new.follower_id, new.following_id, 2.0, now())
    on conflict (viewer_id, author_id) do update set
      score = greatest(
        -5.0,
        least(
          8.0,
          feed_user_author_profiles.score * exp(
            -c_lambda * greatest(0.0, extract(epoch from (now() - feed_user_author_profiles.updated_at)))
          ) + 2.0
        )
      ),
      updated_at = now();
    return new;
  elsif tg_op = 'DELETE' and old.follower_id <> old.following_id then
    update public.feed_user_author_profiles
       set score = greatest(
             -5.0,
             least(
               8.0,
               score * exp(-c_lambda * greatest(0.0, extract(epoch from (now() - updated_at)))) - 1.5
             )
           ),
           updated_at = now()
     where viewer_id = old.follower_id and author_id = old.following_id;
    return old;
  end if;
  return null;
end;
$$;
revoke all on function public.trg_follow_personalize() from public, anon, authenticated;
grant execute on function public.trg_follow_personalize() to service_role;

drop trigger if exists trg_follow_personalize on public.follows;
create trigger trg_follow_personalize
  after insert or delete on public.follows
  for each row execute function public.trg_follow_personalize();

-- ---------------------------------------------------------------------------
-- 5. Deduplicated implicit/explicit feedback recorder (`record_feed_interest`)
-- ---------------------------------------------------------------------------

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'record_feed_interest'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.record_feed_interest(p_events jsonb, p_owner uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_viewer uuid := auth.uid();
  e jsonb;
  p public.public_feed_posts%rowtype;
  v_kind text;
  v_dwell integer;
  v_event_id uuid;
  v_expected_ms double precision;
  v_delta double precision;
  v_author_delta double precision;
  v_prev public.feed_interest_signals%rowtype;
  v_inserted integer;
begin
  if v_viewer is null or p_owner is distinct from v_viewer then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 40 then
    raise exception 'Invalid feedback batch' using errcode = '22023';
  end if;

  for e in select value from jsonb_array_elements(p_events) loop
    v_kind := e->>'kind';
    if v_kind is null or v_kind not in ('read', 'skip', 'open', 'not_interested', 'hide', 'interested', 'share') then
      continue;
    end if;
    if coalesce(e->>'post_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      continue;
    end if;

    select * into p from public.public_feed_posts where id = (e->>'post_id')::uuid;
    if not found or p.author_id = v_viewer or not public.feed_post_available(p.id) then
      continue;
    end if;

    v_dwell := 0;
    if jsonb_typeof(e->'dwell_ms') = 'number' then
      v_dwell := greatest(0, least(600000, floor((e->>'dwell_ms')::numeric)::integer));
    end if;

    if v_kind = 'read' then
      v_expected_ms := greatest(2200.0, least(12000.0, (greatest(40, char_length(coalesce(p.body, ''))) / 18.0) * 1000.0));
      v_delta := case
        when v_dwell > 0 then least(0.38, 0.12 + 0.13 * least(2.0, v_dwell / v_expected_ms))
        else 0.16
      end;
      v_author_delta := v_delta * 0.5;
    elsif v_kind = 'open' then
      v_delta := 0.45; v_author_delta := 0.30;
    elsif v_kind = 'interested' then
      v_delta := 1.40; v_author_delta := 0.90;
    elsif v_kind = 'share' then
      v_delta := 1.10; v_author_delta := 0.70;
    elsif v_kind = 'skip' then
      v_delta := -0.10; v_author_delta := -0.05;
    else
      -- 'not_interested' or 'hide'
      v_delta := -1.20; v_author_delta := -1.40;
    end if;

    -- Optional client event_id makes network retries strictly idempotent.
    v_event_id := null;
    if coalesce(e->>'event_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      v_event_id := (e->>'event_id')::uuid;
      insert into public.feed_interaction_events (viewer_id, event_id, post_id, signal_kind, dwell_ms, weight)
      values (v_viewer, v_event_id, p.id, v_kind, v_dwell, v_delta)
      on conflict (viewer_id, event_id) do nothing;
      get diagnostics v_inserted = row_count;
      if v_inserted = 0 then
        continue;
      end if;
    end if;

    select * into v_prev
    from public.feed_interest_signals
    where viewer_id = v_viewer and post_id = p.id;

    insert into public.feed_interest_signals (
      viewer_id, post_id, author_id, topic, interest,
      dwell_ms, open_count, skip_count, hidden, updated_at
    )
    values (
      v_viewer,
      p.id,
      p.author_id,
      p.topic,
      case when v_kind in ('not_interested', 'hide') then -3.0 else greatest(-3.0, least(3.0, v_delta)) end,
      v_dwell,
      case when v_kind = 'open' then 1 else 0 end,
      case when v_kind = 'skip' then 1 else 0 end,
      v_kind in ('not_interested', 'hide'),
      now()
    )
    on conflict (viewer_id, post_id) do update set
      interest = case
        when v_kind in ('not_interested', 'hide') then -3.0
        when v_kind = 'interested' then greatest(1.0, least(3.0, feed_interest_signals.interest + 1.0))
        when feed_interest_signals.hidden or feed_interest_signals.interest <= -2.0 then feed_interest_signals.interest
        when v_kind = 'read' then greatest(feed_interest_signals.interest, least(0.65, feed_interest_signals.interest + v_delta))
        else greatest(-1.5, least(3.0, feed_interest_signals.interest + v_delta))
      end,
      dwell_ms = greatest(feed_interest_signals.dwell_ms, v_dwell),
      open_count = least(50, feed_interest_signals.open_count + case when v_kind = 'open' then 1 else 0 end),
      skip_count = least(50, feed_interest_signals.skip_count + case when v_kind = 'skip' then 1 else 0 end),
      hidden = feed_interest_signals.hidden or v_kind in ('not_interested', 'hide'),
      updated_at = now();

    -- Saturation guard: avoid inflating topic profiles from repeated passive reads/skips on the same post.
    if not found
       or v_kind in ('not_interested', 'hide', 'interested', 'share')
       or (v_kind = 'open' and coalesce(v_prev.open_count, 0) < 2)
       or (v_kind = 'read' and coalesce(v_prev.dwell_ms, 0) = 0)
       or (v_kind = 'skip' and coalesce(v_prev.skip_count, 0) = 0 and coalesce(v_prev.interest, 0) <= 0) then
      perform public.apply_feed_interest_delta(v_viewer, p.id, v_delta, v_author_delta);
    end if;
  end loop;

  delete from public.feed_interest_signals
   where viewer_id = v_viewer and updated_at < now() - interval '60 days' and not hidden;
end;
$$;
revoke all on function public.record_feed_interest(jsonb, uuid) from public, anon;
grant execute on function public.record_feed_interest(jsonb, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Availability & Multi-Source X-Inspired Recommendation Ranking Pipeline
-- ---------------------------------------------------------------------------

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'feed_post_available'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.feed_post_available(p_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
declare
  v_viewer uuid := auth.uid();
begin
  if p_id is null then
    return false;
  end if;
  return exists(
    select 1
    from public.public_feed_posts p
    where p.id = p_id
      and not coalesce(p.hidden, false)
      and p.expires_at > now()
      and not public.user_is_banned(p.author_id)
      and (
        v_viewer is null or (
          not exists(
            select 1 from public.blocked_users b
            where (b.user_id = v_viewer and b.blocked_user_id = p.author_id)
               or (b.blocked_user_id = v_viewer and b.user_id = p.author_id)
          )
          and not exists(
            select 1 from public.public_feed_reports r
            where r.post_id = p.id and r.reporter_id = v_viewer
          )
        )
      )
      and not exists(
        select 1 from public.public_feed_posts parent
        where parent.id = p.parent_post_id
          and (coalesce(parent.hidden, false) or parent.expires_at <= now())
      )
  );
end;
$$;
revoke all on function public.feed_post_available(uuid) from public;
grant execute on function public.feed_post_available(uuid) to anon, authenticated, service_role;

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'feed_recommendation_page'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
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
  c_lambda constant double precision := 0.000001146076687;
begin
  if v_viewer is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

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

          -- 6. Deterministic viewer-session exploration & seen/interacted novelty demotion
          + ((('x' || substr(md5(v_viewer::text || ':' || p.id::text || ':' || v_seed), 1, 7))::bit(28)::bigint / 268435456.0) * v_explore_weight)
          - (case when sp.post_id is not null then 1.65 else 0.0 end)
        ) as raw_score
      from public.public_feed_posts p
      left join candidate_features cf on cf.post_id = p.id
      left join decayed_authors da on da.author_id = p.author_id
      left join seen_posts sp on sp.post_id = p.id
      left join public.public_moderation_strikes ms on ms.user_id = p.author_id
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
      'hybrid_v2'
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
    'strategy', coalesce(s.strategy, 'hybrid_v2'),
    'rows', v_rows
  );
end;
$$;
revoke all on function public.feed_recommendation_page(uuid, integer, integer) from public, anon;
grant execute on function public.feed_recommendation_page(uuid, integer, integer) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7. Scheduled maintenance & profile decay pruning (pg_cron when available)
-- ---------------------------------------------------------------------------

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'maintain_feed_recommendations'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.maintain_feed_recommendations()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_sessions integer := 0;
  v_events integer := 0;
  v_features integer := 0;
begin
  if auth.role() is distinct from 'service_role' and current_user not in ('postgres', 'supabase_admin') then
    raise exception 'Not authorized' using errcode = '42501';
  end if;

  delete from public.feed_rank_sessions where expires_at < now();
  get diagnostics v_sessions = row_count;

  delete from public.feed_interaction_events where created_at < now() - interval '30 days';
  get diagnostics v_events = row_count;

  delete from public.feed_user_interest_profiles
   where updated_at < now() - interval '45 days'
     and abs(score * exp(-0.000001146076687 * extract(epoch from (now() - updated_at)))) < 0.04;
  get diagnostics v_features = row_count;

  delete from public.feed_user_author_profiles
   where updated_at < now() - interval '45 days'
     and abs(score * exp(-0.000001146076687 * extract(epoch from (now() - updated_at)))) < 0.04;

  return jsonb_build_object(
    'expired_sessions_removed', v_sessions,
    'old_events_removed', v_events,
    'decayed_features_pruned', v_features
  );
end;
$$;
revoke all on function public.maintain_feed_recommendations() from public, anon, authenticated;
grant execute on function public.maintain_feed_recommendations() to service_role;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule(
        'whisper-maintain-feed-recommendations',
        '17 * * * *',
        'select public.maintain_feed_recommendations()'
      );
    exception when others then
      null;
    end;
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
