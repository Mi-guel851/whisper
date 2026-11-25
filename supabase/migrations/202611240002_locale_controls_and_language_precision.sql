-- Private language/region controls; country is a soft signal, never citizenship or GPS.
begin;
create table if not exists public.user_locale_preferences (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 reply_locale text, content_languages text[] not null default '{}',
 region_mode text not null default 'profile' check(region_mode in ('profile','worldwide','custom')),
 feed_country text, device_locale text not null default 'en', device_languages text[] not null default '{en}',
 updated_at timestamptz not null default now()
);
alter table public.user_locale_preferences enable row level security;
revoke all on public.user_locale_preferences from public, anon, authenticated;
grant select on public.user_locale_preferences to authenticated;
grant all on public.user_locale_preferences to service_role;
drop policy if exists locale_owner_read on public.user_locale_preferences;
create policy locale_owner_read on public.user_locale_preferences for select to authenticated using(user_id=auth.uid());

create or replace function public.locale_tag_valid(p_value text) returns boolean
language sql immutable set search_path=pg_catalog,public as $$
 select p_value is not null and length(p_value) between 2 and 64 and p_value ~ '^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$'
$$;
create or replace function public.locale_preferences_current() returns jsonb
language sql stable security definer set search_path=pg_catalog,public as $$
 select jsonb_build_object('reply_locale',l.reply_locale,'content_languages',l.content_languages,
 'region_mode',l.region_mode,'feed_country',l.feed_country,
 'effective_country',case l.region_mode when 'worldwide' then null when 'custom' then l.feed_country else nullif(upper(p.country_code),'') end)
 from public.user_locale_preferences l join public.profiles p on p.id=l.user_id where l.user_id=auth.uid()
$$;
create or replace function public.locale_preferences_get(p_locale text default 'en',p_languages text[] default '{en}',p_owner uuid default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare me uuid:=auth.uid(); langs text[]; old public.user_locale_preferences%rowtype;
begin
 if me is null or p_owner is distinct from me then raise exception 'Sign in required' using errcode='42501'; end if;
 if not public.locale_tag_valid(p_locale) or coalesce(cardinality(p_languages),0)>5
 or exists(select 1 from unnest(p_languages) l where not public.locale_tag_valid(l)) then raise exception 'Invalid language' using errcode='22023'; end if;
 select coalesce(array_agg(t order by n),'{}') into langs from (select lower(t) t,min(n) n from unnest(p_languages) with ordinality a(t,n) group by lower(t)) d;
 if cardinality(langs)=0 then langs:=array[lower(p_locale)]; end if;
 -- One lock order for preference changes and ranked-session invalidation.
 perform pg_advisory_xact_lock(hashtextextended('feed:'||me::text,0));
 select * into old from public.user_locale_preferences where user_id=me;
 insert into public.user_locale_preferences(user_id,device_locale,device_languages) values(me,lower(p_locale),langs)
 on conflict(user_id) do update set device_locale=excluded.device_locale,device_languages=excluded.device_languages,
 updated_at=case when user_locale_preferences.device_languages is distinct from excluded.device_languages then now() else user_locale_preferences.updated_at end;
 return public.locale_preferences_current();
end $$;

create or replace function public.locale_preferences_save(p_locale text,p_languages text[],p_region_mode text,p_country text default null,p_owner uuid default null) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare me uuid:=auth.uid(); langs text[]; old public.user_locale_preferences%rowtype;
begin
 if me is null or p_owner is distinct from me then raise exception 'Sign in required' using errcode='42501'; end if;
 if (p_locale is not null and not public.locale_tag_valid(p_locale)) or p_languages is null or cardinality(p_languages)>5
 or exists(select 1 from unnest(p_languages) l where not public.locale_tag_valid(l))
 or p_region_mode is null or p_region_mode not in ('profile','worldwide','custom')
 or (p_region_mode='custom' and (p_country is null or p_country <> all(array['AF','AL','DZ','AD','AO','AG','AR','AM','AU','AT','AZ','BS','BH','BD','BB','BY','BE','BZ','BJ','BT','BO','BA','BW','BR','BN','BG','BF','BI','CV','KH','CM','CA','CF','TD','CL','CN','CO','KM','CG','CD','CR','CI','HR','CU','CY','CZ','DK','DJ','DM','DO','EC','EG','SV','GQ','ER','EE','SZ','ET','FJ','FI','FR','GA','GM','GE','DE','GH','GR','GD','GT','GN','GW','GY','HT','HN','HU','IS','IN','ID','IR','IQ','IE','IL','IT','JM','JP','JO','KZ','KE','KI','KW','KG','LA','LV','LB','LS','LR','LY','LI','LT','LU','MG','MW','MY','MV','ML','MT','MH','MR','MU','MX','FM','MD','MC','MN','ME','MA','MZ','MM','NA','NR','NP','NL','NZ','NI','NE','NG','KP','MK','NO','OM','PK','PW','PA','PG','PY','PE','PH','PL','PT','QA','RO','RU','RW','KN','LC','VC','WS','SM','ST','SA','SN','RS','SC','SL','SG','SK','SI','SB','SO','ZA','KR','SS','ES','LK','SD','SR','SE','CH','SY','TW','TJ','TZ','TH','TL','TG','TO','TT','TN','TR','TM','TV','UG','UA','AE','GB','US','UY','UZ','VU','VA','VE','VN','YE','ZM','ZW']::text[]))) then raise exception 'Invalid language or region preference' using errcode='22023'; end if;
 select coalesce(array_agg(t order by n),'{}') into langs from (select lower(t) t,min(n) n from unnest(p_languages) with ordinality a(t,n) group by lower(t)) d;
 perform pg_advisory_xact_lock(hashtextextended('feed:'||me::text,0));
 select * into old from public.user_locale_preferences where user_id=me;
 insert into public.user_locale_preferences(user_id,reply_locale,content_languages,region_mode,feed_country)
 values(me,lower(p_locale),langs,p_region_mode,case when p_region_mode='custom' then p_country else null end)
 on conflict(user_id) do update set reply_locale=excluded.reply_locale,content_languages=excluded.content_languages,
 region_mode=excluded.region_mode,feed_country=excluded.feed_country,updated_at=now();
 if old.user_id is null or old.content_languages is distinct from langs or old.region_mode is distinct from p_region_mode or old.feed_country is distinct from (case when p_region_mode='custom' then p_country else null end) then
  delete from public.feed_rank_sessions where viewer_id=me;
 end if;
 return public.locale_preferences_current();
end $$;
revoke all on function public.locale_preferences_current(),public.locale_preferences_get(text,text[],uuid),public.locale_preferences_save(text,text[],text,text,uuid) from public,anon;
grant execute on function public.locale_preferences_current(),public.locale_preferences_get(text,text[],uuid),public.locale_preferences_save(text,text[],text,text,uuid) to authenticated;

create or replace function public.locale_content_matches(p_language text,p_languages text[]) returns boolean
language sql immutable set search_path=pg_catalog,public as $$
 select coalesce(exists(select 1 from unnest(p_languages) l where lower(split_part(l,'-',1))=lower(split_part(p_language,'-',1))
 and (substring(lower(l) from '-([a-z]{4})(-|$)') is null or substring(lower(p_language) from '-([a-z]{4})(-|$)') is null
 or substring(lower(l) from '-([a-z]{4})(-|$)')=substring(lower(p_language) from '-([a-z]{4})(-|$)'))),false)
$$;

create or replace function public.feed_locale_boost(p_language text,p_version smallint,p_anonymous boolean,p_country text,p_languages text[],p_region text) returns double precision
language sql immutable set search_path=pg_catalog,public as $$
 select (case when p_version=2 and public.locale_content_matches(p_language,p_languages) then .45 else 0 end)
 + (case when p_anonymous is false and nullif(upper(p_country),'')=nullif(upper(p_region),'') then .30 else 0 end)
$$;

alter table public.public_feed_posts add column if not exists language_version smallint not null default 1;
create or replace function public.detect_feed_language(p_body text) returns text
language plpgsql immutable set search_path=pg_catalog,public as $$
declare signal text; letters int; n int; cyr int; han int; markers int; row record; words text[]; hits int; best int:=0; runner int:=0; winner text;
begin
 signal:=normalize(left(coalesce(p_body,''),4000),NFC);
 signal:=regexp_replace(regexp_replace(signal,'https?://\S+',' ','gi'),'@[a-z0-9_.-]+',' ','gi');
 letters:=length(regexp_replace(signal,'[^[:alpha:]]','','g')); if letters<4 then return null; end if;
 cyr:=length(regexp_replace(signal,'[^Ѐ-ӿ]','','g'));
 if cyr>=3 and cyr::float/letters>=.7 then if signal ~* '[ў]' then return 'be'; end if; if signal ~* '[їєґ]' then return 'uk'; end if; end if;
 han:=length(regexp_replace(signal,'[^一-鿿]','','g'));
 if han>=6 and han::float/letters>=.7 then
 select count(distinct m[1]) into markers from regexp_matches(signal,'([这们为说时会吗让还没个])','g') as x(m); if markers>=2 then return 'zh-hans'; end if;
 select count(distinct m[1]) into markers from regexp_matches(signal,'([這們為說時會嗎讓還沒個])','g') as x(m); if markers>=2 then return 'zh-hant'; end if;
 select count(distinct m[1]) into markers from regexp_matches(signal,'([的了在是有我你不])','g') as x(m); if markers>=4 then return 'zh'; end if;
 end if;
 for row in select * from (values
('ja','[぀-ヿ]'),
('ko','[가-힯ᄀ-ᇿ]'),
('he','[֐-׿]'),
('el','[Ͱ-Ͽ]'),
('th','[฀-๿]'),
('ta','[஀-௿]'),
('te','[ఀ-౿]'),
('ml','[ഀ-ൿ]'),
('gu','[઀-૿]'),
('pa','[਀-੿]'),
('kn','[ಀ-೿]'),
('hy','[԰-֏]'),
('ka','[Ⴀ-ჿ]')) r(lang,pattern) loop
 select count(*) into n from regexp_matches(signal,row.pattern,'g');
 if n>=3 and n::float/letters>=.7 then return row.lang; end if;
 if row.lang='ja' and n>=2 and (n+length(regexp_replace(signal,'[^一-鿿]','','g')))::float/letters>=.7 then return 'ja'; end if;
 end loop;
 words:=regexp_split_to_array(lower(btrim(regexp_replace(signal,'[^[:alpha:][:space:]'']',' ','g'))),'\s+');
 if cardinality(words)<3 then return null; end if;
 for row in select * from (values
('en',array['the','and','you','that','for','with','this','was','are','have','not','but','what','your','from','they','just','like','about','been']::text[]),
('es',array['que','los','las','por','para','con','una','del','este','esta','pero','como','más','todo','muy','cuando','también','porque','donde','hola']::text[]),
('pt',array['que','não','para','com','uma','por','mais','como','mas','foi','ele','ela','isso','esse','esta','muito','quando','também','aqui','você']::text[]),
('fr',array['les','des','pour','pas','une','que','est','dans','qui','avec','sur','plus','mais','nous','vous','cette','tout','comme','fait','être']::text[]),
('de',array['und','der','die','das','nicht','ist','ich','ein','eine','mit','auf','für','den','dass','sich','sie','auch','wie','aber','wir']::text[]),
('it',array['che','per','con','una','sono','non','questo','questa','come','più','ma','anche','della','tutto','fatto','qui','loro','quando','perché','ciao']::text[]),
('nl',array['het','een','van','dat','niet','met','voor','zijn','maar','ook','als','nog','wel','naar','heb','heeft','deze','waar','wat','meer']::text[]),
('tr',array['bir','ve','bu','için','ama','ile','çok','daha','ben','sen','gibi','değil','var','yok','olan','bana','kadar','sonra','şey','mi']::text[]),
('id',array['yang','dan','ini','itu','dengan','untuk','tidak','dari','ada','saya','kamu','jadi','akan','sudah','juga','kalau','bisa','apa','lagi','karena']::text[]),
('pl',array['nie','jest','się','jak','ale','dla','tak','to','że','tym','mam','tego','czy','tylko','już','może','być','kiedy','bardzo','przez']::text[]),
('ro',array['și','care','este','din','pentru','mai','sunt','dar','cum','aici','este','asta','lui','sau','fost','foarte','tot','cand','bine','ceva']::text[]),
('sv',array['och','att','det','som','inte','för','med','har','jag','den','till','är','på','men','ett','var','kan','hon','han','så']::text[]),
('vi',array['không','một','những','của','là','có','được','trong','cho','người','tôi','anh','em','này','đã','với','khi','như','cũng','rất']::text[]),
('tl',array['ang','mga','sa','ng','na','ko','ka','ito','hindi','ako','lang','naman','may','pero','siya','yung','kung','para','din','mo']::text[]),
('sw',array['kwa','na','ya','ni','wa','katika','hii','kuwa','lakini','kama','sana','yako','watu','hiyo','sisi','pia','hapa','kila','zaidi','wake']::text[]),
('yo',array['ni','ti','fẹ́','ṣé','wọ́n','kan','pé','sí','kò','náà','bí','lè','ọjọ́','jù','rẹ̀','àwa','ẹni','tí','máa','ọ̀rọ̀']::text[]),
('ha',array['da','ya','ba','na','ce','za','wannan','sai','amma','don','ina','kai','shi','ita','mu','su','cikin','wani','yana','kuma']::text[]),
('ig',array['na','bụ','mụ','ya','anyị','ihe','anyị','mụ','gụ','ka','nke','anyị','nwere','ga','si','anyị','dị','bụ','ma','ebe']::text[]),
('af',array['die','en','nie','het','vir','wat','met','dit','jy','ek','is','van','maar','ook','kan','sal','hy','sy','ons','hulle']::text[]),
('ru',array['это','что','для','очень','меня','есть','было','когда','только','сегодня']::text[]),
('ar',array['هذا','هذه','التي','الذي','ولكن','هناك','اليوم','نحن','على','من']::text[]),
('fa',array['این','است','برای','شما','خود','اما','یک','امروز','من','را']::text[]),
('ur',array['ہے','ہیں','کے','کی','کو','اور','میں','یہ','لیکن','آج']::text[]),
('hi',array['है','हैं','और','यह','नहीं','मुझे','लेकिन','आप','क्या','लिए']::text[]),
('mr',array['आहे','आणि','नाही','माझे','तुम्ही','मला','पण','होते','आम्ही']::text[]),
('ne',array['छ','छन्','यो','हो','मेरो','तपाईं','रहेको','मलाई','हामी']::text[])) p(lang,words) loop
 select count(distinct word) into hits from unnest(words) word where word=any(row.words);
 if hits>best then runner:=best;best:=hits;winner:=row.lang; elsif hits>runner then runner:=hits;end if;
 end loop;
 if best>=2 and best-runner>=2 and best::float/greatest(1,cardinality(words))>=.12 then return winner; end if;
 return null;
end $$;
create or replace function public.trg_public_feed_posts_detect_language() returns trigger
language plpgsql set search_path=pg_catalog,public as $$ begin
 new.detected_language:=public.detect_feed_language(new.body);new.language_version:=2;return new;
end $$;
-- Bounded repair, no rewrite of expired history. Unrepaired languages rank neutrally.
with recent as (select id from public.public_feed_posts where language_version<>2 and not hidden and expires_at>now() order by created_at desc,id limit 5000)
update public.public_feed_posts p set detected_language=null,language_version=2 from recent r where r.id=p.id;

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
    'detected_language', case when p.language_version=2 then p.detected_language else null end
  )
  from unnest(p_ids[1:60]) with ordinality requested(id, position)
  join public.public_feed_posts p on p.id = requested.id
  where public.feed_post_available(p.id)
  order by requested.position;
$$;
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
  v_viewer_langs text[] := '{}';
  v_viewer_country text := '';
  c_lambda constant double precision := 0.000001146076687;
begin
  if v_viewer is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;

  select coalesce(case when cardinality(l.content_languages)>0 then l.content_languages else
    case when nullif(current_setting('whisper.feed_languages',true),'') is not null then array(select jsonb_array_elements_text(current_setting('whisper.feed_languages',true)::jsonb)) else l.device_languages end end,
    case when p.preferred_language is null then '{}'::text[] else array[p.preferred_language] end),
    case coalesce(l.region_mode,'profile') when 'worldwide' then '' when 'custom' then coalesce(l.feed_country,'') else coalesce(upper(p.country_code),'') end
  into v_viewer_langs,v_viewer_country from public.profiles p left join public.user_locale_preferences l on l.user_id=p.id where p.id=v_viewer;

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

          -- Bounded relevance only: no mismatched-language penalty and no anonymous-country inference.
          + public.feed_locale_boost(p.detected_language,p.language_version,p.is_anonymous,ap.country_code,v_viewer_langs,v_viewer_country)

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
      'hybrid_v4_locale_controls'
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
    'strategy', coalesce(s.strategy, 'hybrid_v4_locale_controls'),
    'rows', v_rows
  );
end;
$$;
-- Auto language is request/device scoped; explicit account preferences still win.
create or replace function public.feed_recommendation_page_locale(p_session uuid,p_cursor integer,p_limit integer,p_languages text[]) returns jsonb
language plpgsql security invoker set search_path=pg_catalog,public as $$
begin
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if p_languages is null or cardinality(p_languages)>5 or exists(select 1 from unnest(p_languages) l where not public.locale_tag_valid(l)) then raise exception 'Invalid languages' using errcode='22023'; end if;
 perform set_config('whisper.feed_languages',to_jsonb(array(select lower(l) from unnest(p_languages) l))::text,true);
 return public.feed_recommendation_page(p_session,p_cursor,p_limit);
end $$;
revoke all on function public.feed_recommendation_page_locale(uuid,integer,integer,text[]) from public,anon;
grant execute on function public.feed_recommendation_page_locale(uuid,integer,integer,text[]) to authenticated;
commit;
