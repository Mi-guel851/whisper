-- Membership-backed verification. Existing paid reviews and badges are retained.
-- New applications cost ZERO; approval is separate from membership purchase.
begin;

alter table public.verification_applications add column if not exists badge_type text not null default 'legacy_blue';
alter table public.verification_applications add column if not exists is_legacy boolean not null default true;
alter table public.verification_applications add column if not exists membership_subscription_id uuid references public.membership_subscriptions(id);
alter table public.verification_applications add column if not exists eligibility_snapshot jsonb;
alter table public.verification_applications add column if not exists request_key text;
alter table public.verification_applications alter column badge_type set default 'blue';
alter table public.verification_applications alter column is_legacy set default false;
alter table public.verification_applications drop constraint if exists verification_applications_amount_paid_check;
do $$ begin
  alter table public.verification_applications add constraint verification_applications_amount_paid_check check(amount_paid in (0,40,100,600));
exception when duplicate_object then null; end $$;
do $$ begin
  alter table public.verification_applications add constraint verification_applications_badge_type_check check(badge_type in ('blue','white','legacy_blue'));
exception when duplicate_object then null; end $$;
create unique index if not exists verification_applications_request_key on public.verification_applications(user_id,request_key) where request_key is not null;

create table if not exists public.verification_badges (
  user_id uuid not null references auth.users(id) on delete cascade,
  badge_type text not null check(badge_type in ('blue','white','legacy_blue')),
  status text not null check(status in ('active','suspended','expired','revoked')),
  application_id uuid references public.verification_applications(id),
  activated_at timestamptz not null default now(),
  expires_at timestamptz not null,
  is_legacy boolean not null default false,
  suspension_reason text,
  updated_at timestamptz not null default now(),
  primary key(user_id,badge_type)
);
create table if not exists public.verification_badge_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  badge_type text not null,
  event text not null,
  actor_id uuid references auth.users(id) on delete set null,
  application_id uuid references public.verification_applications(id),
  reason text,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);
create table if not exists public.verification_integrity_reviews (
  user_id uuid primary key references auth.users(id) on delete cascade,
  baseline_passed boolean not null default false,
  enhanced_passed boolean not null default false,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz not null default now(),
  notes text check(notes is null or char_length(notes)<=1000)
);
create table if not exists public.verification_violations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check(category in ('community','hate_speech','integrity','other')),
  confirmed boolean not null default false,
  source_id uuid,
  reason text not null check(char_length(reason) between 3 and 1000),
  recorded_by uuid references auth.users(id) on delete set null,
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz,
  created_at timestamptz not null default now(),
  check(not confirmed or (confirmed_by is not null and confirmed_at is not null))
);
create index if not exists verification_violations_user_idx on public.verification_violations(user_id,confirmed);
create index if not exists verification_badge_events_user_idx on public.verification_badge_events(user_id,created_at desc);

do $$ declare t text; begin
  foreach t in array array['verification_badges','verification_badge_events','verification_integrity_reviews','verification_violations'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on table public.%I from public,anon,authenticated',t);
    execute format('grant all on table public.%I to service_role',t);
  end loop;
end $$;
-- Applications remain own-read only. Badge history is exposed through the
-- bounded own-status RPC, not by granting raw moderator notes to a browser.
revoke insert,update,delete on public.verification_applications from public,anon,authenticated;

-- Carefully documented legacy migration: keep the original expiry and every
-- paid application. No membership is fabricated and no badge is made white.
insert into public.verification_badges(user_id,badge_type,status,application_id,activated_at,expires_at,is_legacy)
select p.id,'legacy_blue',case when coalesce(p.verification_expires_at,'infinity'::timestamptz)>now() then 'active' else 'expired' end,
  (select a.id from public.verification_applications a where a.user_id=p.id and a.status in ('approved','expired') order by a.submitted_at desc limit 1),
  coalesce(p.created_at,now()),coalesce(p.verification_expires_at,'infinity'::timestamptz),true
from public.profiles p where p.is_verified
on conflict(user_id,badge_type) do nothing;
insert into public.verification_badge_events(user_id,badge_type,event,reason,metadata)
select user_id,badge_type,'legacy_migrated','Preserve the existing approved badge and its original expiry',
  jsonb_build_object('expires_at',expires_at,'application_id',application_id,'policy','docs/membership-rollout.md')
from public.verification_badges where is_legacy
and not exists(select 1 from public.verification_badge_events e where e.user_id=public.verification_badges.user_id and e.event='legacy_migrated')
on conflict do nothing;
-- Stop future legacy verification debits. Already-paid pending reviews remain
-- reviewable under the explicitly acknowledged legacy policy.
update public.profiles set verification_auto_renew=false where verification_auto_renew;

create or replace function public.verification_badge_valid(p_user uuid,p_type text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.verification_badges b where b.user_id=p_user and b.badge_type=p_type
    and b.status='active' and b.expires_at>now() and not public.user_is_banned(p_user)
    and (b.is_legacy or case when p_type='white' then public.membership_tier(p_user)='gold'
      else public.membership_tier(p_user) in ('premium','gold') end))
$$;
create or replace function public.membership_badge_type(p_user uuid) returns text
language sql stable security definer set search_path='' as $$
  select case when public.verification_badge_valid(p_user,'white') then 'white'
    when public.verification_badge_valid(p_user,'blue') then 'blue'
    when public.verification_badge_valid(p_user,'legacy_blue') then 'legacy_blue' else null end
$$;
create or replace function public.membership_sync_badge(p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_type text; v_expiry timestamptz;
begin
  perform 1 from public.profiles where id=p_user for update;
  v_type:=public.membership_badge_type(p_user);
  if v_type is not null then
    select expires_at into v_expiry from public.verification_badges where user_id=p_user and badge_type=v_type;
    update public.profiles set is_verified=true,verification_expires_at=v_expiry where id=p_user;
  else
    update public.profiles set is_verified=false where id=p_user;
  end if;
end $$;

create or replace function public.verification_activity_days(p_user uuid) returns integer
language plpgsql stable security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' and auth.uid() is distinct from p_user then
    raise exception 'Not authorized' using errcode='42501';
  end if;
  return (select count(*)::integer from public.membership_activity_days where user_id=p_user and qualified);
end $$;
create or replace function public.verification_eligibility(p_user uuid,p_badge text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_tier text; v_days integer; v_required integer; r jsonb; v_bans boolean; v_violations boolean;
begin
  if p_badge is null or p_badge not in ('blue','white') then return jsonb_build_object('eligible',false,'error','invalid_badge'); end if;
  v_tier:=public.membership_tier(p_user); v_days:=public.verification_activity_days(p_user);
  v_required:=(public.membership_config()->'verification'->>case when p_badge='white' then 'white_activity_days' else 'blue_activity_days' end)::integer;
  select exists(select 1 from public.user_bans where user_id=p_user) into v_bans;
  select exists(select 1 from public.verification_violations where user_id=p_user and confirmed)
    or exists(select 1 from public.public_moderation_strikes where user_id=p_user and strikes>0) into v_violations;
  select to_jsonb(i) into r from public.verification_integrity_reviews i where i.user_id=p_user;
  return jsonb_build_object('badge_type',p_badge,'active_membership',
    case when p_badge='white' then v_tier='gold' else v_tier in ('premium','gold') end,
    'activity_days',v_days,'required_activity_days',v_required,'no_previous_bans',not v_bans,
    'no_confirmed_violations',not v_violations,'integrity_passed',coalesce((r->>'baseline_passed')::boolean,false),
    'enhanced_integrity_passed',coalesce((r->>'enhanced_passed')::boolean,false),
    -- Application eligibility is the member's progress gate. Integrity is a
    -- separate human review performed on the pending application; requiring it
    -- here would deadlock the queue because only an admin can record it.
    'eligible',(case when p_badge='white' then v_tier='gold' else v_tier in ('premium','gold') end)
      and v_days>=v_required and not v_bans and not v_violations);
end $$;

create or replace function public.apply_member_verification(p_badge text,p_request_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); e jsonb; v_id uuid;
begin
  if v_user is null then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  if p_badge is null or p_badge not in ('blue','white') or p_request_key is null or char_length(p_request_key) not between 8 and 128 then
    return jsonb_build_object('success',false,'error','invalid_arguments');
  end if;
  perform 1 from public.profiles where id=v_user for update;
  select id into v_id from public.verification_applications where user_id=v_user and request_key=p_request_key;
  if v_id is not null then return jsonb_build_object('success',true,'application_id',v_id,'replayed',true); end if;
  if exists(select 1 from public.verification_applications where user_id=v_user and status='pending') then
    return jsonb_build_object('success',false,'error','already_pending');
  end if;
  if public.verification_badge_valid(v_user,p_badge) then return jsonb_build_object('success',false,'error','already_verified'); end if;
  e:=public.verification_eligibility(v_user,p_badge);
  if not (e->>'eligible')::boolean then return jsonb_build_object('success',false,'error','not_eligible','eligibility',e); end if;
  insert into public.verification_applications(user_id,status,amount_paid,auto_renew,badge_type,is_legacy,membership_subscription_id,eligibility_snapshot,request_key)
    values(v_user,'pending',0,false,p_badge,false,public.membership_active_subscription(v_user),e,p_request_key) returning id into v_id;
  return jsonb_build_object('success',true,'application_id',v_id,'status','pending','coins_charged',0);
end $$;

create or replace function public.my_member_verification() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid();
begin
  if v_user is null then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  return jsonb_build_object('success',true,'badge',public.membership_badge_type(v_user),
    'tier',public.membership_tier(v_user),'blue',public.verification_eligibility(v_user,'blue'),'white',public.verification_eligibility(v_user,'white'),
    'badges',coalesce((select jsonb_agg(to_jsonb(b) order by b.badge_type) from public.verification_badges b where b.user_id=v_user),'[]'::jsonb),
    'applications',coalesce((select jsonb_agg(to_jsonb(a) order by a.submitted_at desc) from
      (select * from public.verification_applications where user_id=v_user order by submitted_at desc limit 50) a),'[]'::jsonb),
    'activity',coalesce((select jsonb_agg(jsonb_build_object('day',activity_day,'source',first_source,'qualified',qualified) order by activity_day desc)
      from (select * from public.membership_activity_days where user_id=v_user order by activity_day desc limit 60) d),'[]'::jsonb),
    'server_time',now());
end $$;

-- Old clients cannot buy another review or enable an automatic deduction.
create or replace function public.purchase_verification_application(target_user uuid,auto_renew boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or auth.uid()<>target_user then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  return jsonb_build_object('success',false,'error','verification_now_free','message','Update Whisper to apply for membership verification. No coins were charged.');
end $$;
create or replace function public.set_verification_auto_renew(enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  update public.profiles set verification_auto_renew=false where id=auth.uid();
  return jsonb_build_object('success',true,'auto_renew',false,'message','Renewal is manual. No automatic deductions.');
end $$;

create or replace function public.expire_verifications() returns jsonb
language plpgsql security definer set search_path='' as $$
declare r record; v_expired integer:=0; v_suspended integer:=0;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Not authorized' using errcode='42501'; end if;
  for r in select * from public.verification_badges where status='active' order by user_id,badge_type loop
    if not public.verification_badge_valid(r.user_id,r.badge_type) then
      update public.verification_badges set status=case when expires_at<=now() then 'expired' else 'suspended' end,
        suspension_reason=case when expires_at<=now() then 'expired' when public.user_is_banned(r.user_id) then 'account_banned' else 'membership_expired' end,
        updated_at=now() where user_id=r.user_id and badge_type=r.badge_type;
      if r.expires_at<=now() then
        v_expired:=v_expired+1;
        if r.is_legacy and r.application_id is not null then
          update public.verification_applications set status='expired' where id=r.application_id and status='approved';
        end if;
      else v_suspended:=v_suspended+1; end if;
      insert into public.verification_badge_events(user_id,badge_type,event,application_id,reason)
        values(r.user_id,r.badge_type,case when r.expires_at<=now() then 'expired' else 'suspended' end,r.application_id,
          case when r.expires_at<=now() then 'Original approval period ended' else 'Membership or account eligibility ended' end);
      perform public.membership_sync_badge(r.user_id);
    end if;
  end loop;
  -- Also normalize legacy profile-only rows if a previous sweep missed them.
  update public.profiles set is_verified=false where is_verified and verification_expires_at<=now();
  return jsonb_build_object('expired',v_expired,'suspended',v_suspended,'auto_renewed',0,'auto_renew_failed',0);
end $$;
create or replace function public.expire_memberships() returns jsonb
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Not authorized' using errcode='42501'; end if;
  update public.membership_accounts a
     set current_subscription_id=a.next_subscription_id,next_subscription_id=null,updated_at=now()
    from public.membership_subscriptions cur, public.membership_subscriptions nxt
   where a.current_subscription_id=cur.id and a.next_subscription_id=nxt.id
     and cur.expires_at<=now() and nxt.starts_at<=now() and nxt.expires_at>now();
  select count(*) into n from public.membership_accounts a join public.membership_subscriptions s on s.id=a.current_subscription_id where s.expires_at<=now();
  -- Effective tier and all paid gates already consult timestamps, so expiry is
  -- correct even if this maintenance job never runs. No wallet is touched.
  return jsonb_build_object('expired',n,'verification',public.expire_verifications(),'automatic_deductions',0);
end $$;

-- Existing boolean consumers keep working; new renderers use the badge type.
create or replace function public.user_is_verified(target uuid) returns boolean
language sql stable security definer set search_path='' as $$ select public.membership_badge_type(target) is not null $$;
create or replace function public.profile_is_verified_by_username(uname text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.profiles p where lower(p.username)=lower(btrim(coalesce(uname,''))) and public.membership_badge_type(p.id) is not null)
$$;
create or replace function public.verified_author_ids(ids uuid[]) returns setof uuid
language sql stable security definer set search_path='' as $$
  select p.id from public.profiles p where p.id=any((coalesce(ids,'{}'::uuid[]))[1:200]) and public.membership_badge_type(p.id) is not null
$$;
create or replace function public.public_feed_verified_author_ids(ids uuid[]) returns setof uuid
language sql stable security definer set search_path='' as $$
  select p.id from public.profiles p where p.id=any((coalesce(ids,'{}'::uuid[]))[1:200])
    and public.membership_badge_type(p.id) is not null and exists(select 1 from public.public_feed_posts f
      where f.author_id=p.id and not f.hidden and f.expires_at>now())
$$;
create or replace function public.profile_badge_by_username(uname text) returns text
language sql stable security definer set search_path='' as $$
  select case when public.membership_badge_type(p.id)='white' then 'white'
    when public.membership_badge_type(p.id) is not null then 'blue' else null end
  from public.profiles p where lower(p.username)=lower(btrim(coalesce(uname,'')))
$$;
drop function if exists public.public_feed_verified_author_badges(uuid[]);
drop function if exists public.verified_author_badges(uuid[]);
create function public.verified_author_badges(ids uuid[]) returns table(user_id uuid,badge_type text,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select p.id,case when public.membership_badge_type(p.id)='white' then 'white' else 'blue' end,
    (select b.expires_at from public.verification_badges b where b.user_id=p.id and b.badge_type=public.membership_badge_type(p.id))
  from public.profiles p where p.id=any((coalesce(ids,'{}'::uuid[]))[1:200]) and public.membership_badge_type(p.id) is not null
$$;
create function public.public_feed_verified_author_badges(ids uuid[]) returns table(user_id uuid,badge_type text,expires_at timestamptz)
language sql stable security definer set search_path='' as $$
  select b.user_id,b.badge_type,b.expires_at from public.verified_author_badges(ids) b
  where exists(select 1 from public.public_feed_posts f where f.author_id=b.user_id and not f.hidden and f.expires_at>now())
$$;

-- A signed-in profile editor cannot mint or extend a badge. Only the service
-- role / definer migration paths may change verification columns.
create or replace function public.membership_guard_profile_badge() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' and current_user not in ('postgres','supabase_admin') and (
    new.is_verified is distinct from old.is_verified
    or new.verification_expires_at is distinct from old.verification_expires_at
    or new.verification_auto_renew is distinct from old.verification_auto_renew
  ) then
    raise exception 'Verification is server-managed.' using errcode='42501';
  end if;
  return new;
end $$;
drop trigger if exists membership_guard_profile_badge on public.profiles;
create trigger membership_guard_profile_badge before update on public.profiles
  for each row execute function public.membership_guard_profile_badge();

-- Legacy admin approval RPCs are no longer a client-reachable badge path.
do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('approve_verification_application','reject_verification_application') loop
    execute format('revoke all on function %s from public,anon,authenticated',f.sig);
    execute format('grant execute on function %s to service_role',f.sig);
  end loop;
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('verification_badge_valid','membership_sync_badge','verification_activity_days','verification_eligibility') loop
    execute format('revoke all on function %s from public,anon,authenticated',f.sig);
  end loop;
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('membership_badge_type','profile_badge_by_username','verified_author_badges','public_feed_verified_author_badges','profile_is_verified_by_username','public_feed_verified_author_ids') loop
    execute format('revoke all on function %s from public',f.sig);
    execute format('grant execute on function %s to anon,authenticated,service_role',f.sig);
  end loop;
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('apply_member_verification','my_member_verification','verification_activity_days','user_is_verified','verified_author_ids','purchase_verification_application','set_verification_auto_renew') loop
    execute format('revoke all on function %s from public,anon',f.sig);
    execute format('grant execute on function %s to authenticated,service_role',f.sig);
  end loop;
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('expire_verifications','expire_memberships') loop
    execute format('revoke all on function %s from public,anon,authenticated',f.sig);
    execute format('grant execute on function %s to service_role',f.sig);
  end loop;
end $$;
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    begin
      alter publication supabase_realtime add table public.verification_badges;
    exception when duplicate_object then null; end;
  end if;
end $$;

notify pgrst,'reload schema';
commit;
