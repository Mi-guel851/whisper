-- Blue Premium verification only. White/Gold verification, legacy paid badges,
-- membership prices, wallets and renewal mechanics are intentionally untouched.
--
-- Blue eligibility is EXACTLY: a live paid Premium/Gold subscription AND no
-- recorded rule violation in the preceding 7 * 24 hours. The window includes
-- the current partial day: a violation today cannot hide outside a calendar-day
-- shortcut. now() is the database transaction clock, never a client parameter.
--
-- An approval is bound to the subscription active when it was reviewed. Only an
-- uninterrupted, already-paid subscription chain can extend that approval. A
-- purchase after a gap creates a new period, not a badge restoration. No trigger
-- below activates an expired/suspended badge or changes a coin balance.
begin;

-- Existing records and the one-pending partial unique index are preserved.
-- Keep own-row RLS, but do not expose reviewer identities, idempotency keys or
-- internal eligibility/moderation snapshots through a direct PostgREST select.
alter table public.verification_applications enable row level security;
revoke select on public.verification_applications from anon, authenticated;
grant select (id,user_id,status,badge_type,is_legacy,amount_paid,submitted_at,
  reviewed_at,activated_at,expires_at,membership_subscription_id)
  on public.verification_applications to authenticated;
revoke insert,update,delete,truncate,references,trigger
  on public.verification_applications from anon,authenticated;

create index if not exists moderation_events_user_recent_idx
  on public.moderation_events(user_id,created_at desc)
  where action in ('blocked','flagged','hidden');
create index if not exists public_moderation_attempts_user_recent_idx
  on public.public_moderation_attempts(user_id,created_at desc);
create index if not exists verification_violations_user_recent_idx
  on public.verification_violations(user_id,created_at desc) where confirmed;
create index if not exists user_bans_user_recent_idx
  on public.user_bans(user_id,created_at desc);

-- A boolean-only projection of EXISTING moderation evidence. Unconfirmed
-- reports/notes, successful checks and restored content are not new violations.
-- A later confirmation makes the original recorded violation count at its
-- original occurrence time, not at the time an administrator clicked Confirm.
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'verification_blue_conduct'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.verification_blue_conduct(p_user uuid,p_at timestamptz default now())
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object(
    'no_recent_violations',not (
      exists(select 1 from public.moderation_events e
        where e.user_id=p_user and e.action in ('blocked','flagged','hidden')
          and e.created_at>=p_at-interval '7 days' and e.created_at<=p_at)
      or exists(select 1 from public.public_moderation_attempts a
        where a.user_id=p_user and a.created_at>=p_at-interval '7 days' and a.created_at<=p_at)
      or exists(select 1 from public.verification_violations v
        where v.user_id=p_user and v.confirmed
          and v.created_at>=p_at-interval '7 days' and v.created_at<=p_at)
      or exists(select 1 from public.user_bans b
        where b.user_id=p_user and b.created_at>=p_at-interval '7 days' and b.created_at<=p_at)
    ),
    'conduct_window_start',p_at-interval '7 days',
    'conduct_checked_at',p_at,
    'lookback_days',7
  )
$$;

-- The current subscription must be reachable from the approved subscription
-- without a single instant uncovered. Same-tier renewals start at the previous
-- expiry; an active upgrade may replace the remaining period. A new purchase
-- after expiry fails the adjacency test even if previous_subscription_id points
-- at the old receipt. Future scheduled receipts alone do not authorize a badge.
do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'blue_badge_subscription'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.blue_badge_subscription(p_user uuid)
returns uuid language plpgsql stable security definer set search_path='' as $$
declare v_anchor uuid; v_current uuid; v_result uuid;
begin
  v_current:=public.membership_active_subscription(p_user);
  if v_current is null then return null; end if;
  select a.membership_subscription_id into v_anchor
    from public.verification_badges b
    join public.verification_applications a on a.id=b.application_id and a.user_id=b.user_id
   where b.user_id=p_user and b.badge_type='blue' and not b.is_legacy
     and b.status='active' and a.badge_type='blue' and not a.is_legacy
     and a.status='approved' and a.reviewed_by is not null and a.reviewed_at is not null
     and a.activated_at is not null;
  if v_anchor is null then return null; end if;
  with recursive paid_chain as (
    select s.id,s.user_id,s.starts_at,s.expires_at,s.purchase_kind,0 as depth
      from public.membership_subscriptions s
     where s.id=v_anchor and s.user_id=p_user and s.starts_at<=now()
    union all
    select s.id,s.user_id,s.starts_at,s.expires_at,s.purchase_kind,c.depth+1
      from paid_chain c join public.membership_subscriptions s
        on s.previous_subscription_id=c.id and s.user_id=p_user
     where c.depth<366 and s.expires_at>now()
       and ((s.purchase_kind='renewal' and s.starts_at=c.expires_at)
         or (s.purchase_kind='upgrade' and s.starts_at>=c.starts_at and s.starts_at<c.expires_at))
  )
  select id into v_result from paid_chain where id=v_current and starts_at<=now() and expires_at>now() limit 1;
  return v_result;
end $$;
-- Extend the existing eligibility RPC; the White branch is unchanged.

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'verification_eligibility'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.verification_eligibility(p_user uuid,p_badge text) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_tier text; v_days integer; v_required integer; r jsonb; v_bans boolean; v_violations boolean;
begin
  if p_badge='blue' then
    return jsonb_build_object('badge_type','blue','active_membership',public.membership_tier(p_user) in ('premium','gold'),
      'eligible',public.membership_tier(p_user) in ('premium','gold') and (public.verification_blue_conduct(p_user)->>'no_recent_violations')::boolean)
      || public.verification_blue_conduct(p_user);
  end if;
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


-- Blue uses the approved, uninterrupted subscription chain. Legacy/White keep
-- their original expiry predicate; no existing badge row is deleted or converted.

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'verification_badge_valid'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.verification_badge_valid(p_user uuid,p_type text) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.verification_badges b where b.user_id=p_user and b.badge_type=p_type
    and b.status='active' and not public.user_is_banned(p_user)
    and (
      (b.is_legacy and b.expires_at>now())
      or (p_type='blue' and not b.is_legacy and b.application_id is not null and public.blue_badge_subscription(p_user) is not null)
      or (p_type='white' and b.expires_at>now() and public.membership_tier(p_user)='gold')
    ))
$$;


-- Same idempotent application RPC; Blue has no activity, lifetime-ban or
-- integrity-review prerequisite. No payment is involved.

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'apply_member_verification'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.apply_member_verification(p_badge text,p_request_key text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid(); e jsonb; v_id uuid; v_badge text;
begin
  if v_user is null then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  if p_badge is null or p_badge not in ('blue','white') or p_request_key is null or char_length(p_request_key) not between 8 and 128 then
    return jsonb_build_object('success',false,'error','invalid_arguments');
  end if;
  perform 1 from public.profiles where id=v_user for update;
  select id,badge_type into v_id,v_badge from public.verification_applications where user_id=v_user and request_key=p_request_key;
  if v_id is not null then
    if v_badge<>p_badge then return jsonb_build_object('success',false,'error','idempotency_conflict'); end if;
    return jsonb_build_object('success',true,'application_id',v_id,'status',(select status from public.verification_applications where id=v_id),'replayed',true); end if;
  if exists(select 1 from public.verification_applications where user_id=v_user and status='pending') then
    return jsonb_build_object('success',false,'error','already_pending');
  end if;
  if public.verification_badge_valid(v_user,p_badge)
     or (p_badge='blue' and public.membership_badge_type(v_user) in ('blue','legacy_blue','white')) then
    return jsonb_build_object('success',false,'error','already_verified');
  end if;
  e:=public.verification_eligibility(v_user,p_badge);
  if p_badge='blue' then
    if coalesce((e->>'active_membership')::boolean,false) is not true
       or coalesce((e->>'no_recent_violations')::boolean,false) is not true then
      return jsonb_build_object('success',false,'error','not_eligible');
    end if;
  elsif coalesce((e->>'eligible')::boolean,false) is not true
     or coalesce((e->>'active_membership')::boolean,false) is not true
     or coalesce((e->>'activity_days')::integer,0) < coalesce((e->>'required_activity_days')::integer,7)
     or coalesce((e->>'no_previous_bans')::boolean,false) is not true
     or coalesce((e->>'no_confirmed_violations')::boolean,false) is not true then
    return jsonb_build_object('success',false,'error','not_eligible','eligibility',e);
  end if;
  insert into public.verification_applications(user_id,status,amount_paid,auto_renew,badge_type,is_legacy,membership_subscription_id,eligibility_snapshot,request_key)
    values(v_user,'pending',0,false,p_badge,false,public.membership_active_subscription(v_user),e,p_request_key) returning id into v_id;
  return jsonb_build_object('success',true,'application_id',v_id,'status','pending','coins_charged',0);
end $$;


-- Own status/history reuse. Blue exposes no moderator notes or decisions actor.

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'my_member_verification'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.my_member_verification() returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_user uuid:=auth.uid();
begin
  if v_user is null then return jsonb_build_object('success',false,'error','unauthorized'); end if;
  return jsonb_build_object('success',true,'badge',public.membership_badge_type(v_user),
    'tier',public.membership_tier(v_user),'blue',public.verification_eligibility(v_user,'blue'),'white',public.verification_eligibility(v_user,'white'),
    'badges',coalesce((select jsonb_agg(to_jsonb(b) order by b.badge_type) from public.verification_badges b where b.user_id=v_user),'[]'::jsonb),
    'applications',coalesce((select jsonb_agg(case when a.badge_type='blue' and not a.is_legacy then
        to_jsonb(a)-'eligibility_snapshot'-'reviewed_by'-'request_key'||jsonb_build_object('rejection_reason',null)
        else to_jsonb(a) end order by a.submitted_at desc) from
      (select * from public.verification_applications where user_id=v_user order by submitted_at desc limit 50) a),'[]'::jsonb),
    'activity',coalesce((select jsonb_agg(jsonb_build_object('day',activity_day,'source',first_source,'qualified',qualified) order by activity_day desc)
      from (select * from public.membership_activity_days where user_id=v_user order by activity_day desc limit 60) d),'[]'::jsonb),
    'server_time',now());
end $$;


-- Existing admin board queue, with live subscription and account details.

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_member_verification_queue'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.admin_member_verification_queue(p_admin uuid,p_status text default 'pending',p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
  perform public.membership_admin_guard(p_admin);
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_result from (
    select a.*,p.username,p.display_name,p.avatar_url,p.created_at as account_created_at,
      public.membership_subscription_json(public.membership_active_subscription(a.user_id)) as current_subscription,public.membership_tier(a.user_id) as tier,
      public.verification_eligibility(a.user_id,case when a.badge_type='white' then 'white' else 'blue' end) as eligibility,
      (select count(*) from public.user_bans b where b.user_id=a.user_id) as previous_bans,
      (select count(*) from public.verification_violations v where v.user_id=a.user_id and v.confirmed) as confirmed_violations,
      (select count(*) from public.public_feed_reports r join public.public_feed_posts f on f.id=r.post_id where f.author_id=a.user_id) as reports,
      (select coalesce(strikes,0) from public.public_moderation_strikes s where s.user_id=a.user_id) as moderation_strikes,
      (select to_jsonb(i) from public.verification_integrity_reviews i where i.user_id=a.user_id) as integrity,
      (select b.status from public.verification_badges b where b.user_id=a.user_id and b.badge_type=a.badge_type) as badge_status,
      (select b.suspension_reason from public.verification_badges b where b.user_id=a.user_id and b.badge_type=a.badge_type) as suspension_reason
    from public.verification_applications a join public.profiles p on p.id=a.user_id
    where p_status is null or a.status=p_status order by a.submitted_at desc
    limit greatest(1,least(coalesce(p_limit,50),100)) offset greatest(0,coalesce(p_offset,0))) x;
  insert into public.admin_audit_logs(admin_user_id,action,metadata)
    values(p_admin,'verification.queue.viewed',jsonb_build_object('status',p_status));
  return v_result;
end $$;


-- Existing JWT+allowlist+PIN admin routes call this service-only RPC. The
-- application/profile locks serialize review with submission and purchases.

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_review_verification'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.admin_review_verification(p_application uuid,p_admin uuid,p_approve boolean,p_reason text default null,
  p_integrity boolean default false,p_enhanced boolean default false,p_legacy_ack boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.verification_applications; e jsonb; v_type text; v_expiry timestamptz; v_sub uuid;
begin
  perform public.membership_admin_guard(p_admin);
  select * into a from public.verification_applications where id=p_application for update;
  if not found then return jsonb_build_object('success',false,'error','not_found'); end if;
  if p_admin=a.user_id then raise exception 'Administrators cannot review their own application' using errcode='42501'; end if;
  if a.status<>'pending' then return jsonb_build_object('success',false,'error','not_pending','current_status',a.status); end if;
  perform 1 from public.profiles where id=a.user_id for update;
  if p_approve is distinct from true then
    update public.verification_applications set status='rejected',reviewed_at=now(),reviewed_by=p_admin,
      rejection_reason=nullif(left(trim(coalesce(p_reason,'')),1000),'') where id=a.id;
    insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
      values(p_admin,'verification.reject',a.user_id,jsonb_build_object('application_id',a.id,'badge_type',a.badge_type,'reason',p_reason));
    return jsonb_build_object('success',true,'status','rejected');
  end if;
  if a.is_legacy then
    if not p_legacy_ack then return jsonb_build_object('success',false,'error','legacy_acknowledgement_required'); end if;
    v_type:='legacy_blue'; v_expiry:=now()+interval '1 month';
  else
    v_type:=a.badge_type;
    e:=public.verification_eligibility(a.user_id,v_type);
    if not (e->>'eligible')::boolean then return jsonb_build_object('success',false,'error','not_eligible','eligibility',e); end if;
    v_sub:=public.membership_active_subscription(a.user_id);
    select expires_at into v_expiry from public.membership_subscriptions where id=v_sub;
    if v_type='blue' then
      -- A fresh, explicit human approval binds THIS live paid period. Neither
      -- p_integrity nor p_enhanced is a Blue prerequisite anymore.
      if v_sub is null or v_expiry<=now() then return jsonb_build_object('success',false,'error','not_eligible'); end if;
      update public.verification_applications set membership_subscription_id=v_sub,eligibility_snapshot=e where id=a.id;
    else
      -- Original White/Gold review, unchanged.
      insert into public.verification_integrity_reviews(user_id,baseline_passed,enhanced_passed,reviewed_by,reviewed_at,notes)
        values(a.user_id,p_integrity,p_enhanced,p_admin,now(),left(p_reason,1000))
        on conflict(user_id) do update set baseline_passed=excluded.baseline_passed,enhanced_passed=excluded.enhanced_passed,
          reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at,notes=excluded.notes;
      if p_integrity is distinct from true or p_enhanced is distinct from true then
        return jsonb_build_object('success',false,'error','integrity_review_required');
      end if;
    end if;
  end if;
  update public.verification_applications set status='approved',reviewed_at=now(),reviewed_by=p_admin,
    activated_at=now(),expires_at=v_expiry,rejection_reason=null where id=a.id;
  insert into public.verification_badges(user_id,badge_type,status,application_id,activated_at,expires_at,is_legacy)
    values(a.user_id,v_type,'active',a.id,now(),v_expiry,a.is_legacy)
    on conflict(user_id,badge_type) do update set status='active',application_id=excluded.application_id,
      activated_at=excluded.activated_at,expires_at=excluded.expires_at,is_legacy=excluded.is_legacy,suspension_reason=null,updated_at=now();
  insert into public.verification_badge_events(user_id,badge_type,event,actor_id,application_id,reason,metadata)
    values(a.user_id,v_type,'approved',p_admin,a.id,p_reason,jsonb_build_object('legacy',a.is_legacy,'eligibility',e));
  insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
    values(p_admin,'verification.approve',a.user_id,jsonb_build_object('application_id',a.id,'badge_type',v_type,'legacy',a.is_legacy,'expires_at',v_expiry));
  perform public.membership_sync_badge(a.user_id);
  return jsonb_build_object('success',true,'status','approved','badge_type',v_type,'expires_at',v_expiry);
end $$;


-- An admin may undo a suspension only within the still-approved live period.
-- After a subscription gap, even an administrator must use a NEW application.

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'admin_set_badge_suspension'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.admin_set_badge_suspension(p_user uuid,p_type text,p_admin uuid,p_suspend boolean,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b public.verification_badges;
begin
  perform public.membership_admin_guard(p_admin);
  if p_reason is null or char_length(trim(p_reason)) not between 3 and 1000 or p_type not in ('blue','white','legacy_blue') then
    return jsonb_build_object('success',false,'error','invalid_arguments');
  end if;
  perform 1 from public.profiles where id=p_user for update;
  select * into b from public.verification_badges where user_id=p_user and badge_type=p_type for update;
  if not found then return jsonb_build_object('success',false,'error','not_found'); end if;
  if not p_suspend then
    if p_type='blue' and not b.is_legacy then
      if b.application_id is null or public.blue_badge_subscription(p_user) is null then
        return jsonb_build_object('success',false,'error','not_eligible');
      end if;
    elsif b.expires_at<=now() or (not b.is_legacy and (
      not (public.verification_eligibility(p_user,case when p_type='white' then 'white' else 'blue' end)->>'eligible')::boolean
      or not exists(select 1 from public.verification_integrity_reviews i where i.user_id=p_user and i.baseline_passed and (p_type<>'white' or i.enhanced_passed))
    )) then
      return jsonb_build_object('success',false,'error','not_eligible');
    end if;
  end if;
  update public.verification_badges set status=case when p_suspend then 'suspended' else 'active' end,
    suspension_reason=case when p_suspend then p_reason else null end,updated_at=now() where user_id=p_user and badge_type=p_type;
  insert into public.verification_badge_events(user_id,badge_type,event,actor_id,application_id,reason)
    values(p_user,p_type,case when p_suspend then 'suspended' else 'restored' end,p_admin,b.application_id,p_reason);
  insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
    values(p_admin,case when p_suspend then 'verification.suspend' else 'verification.restore' end,p_user,jsonb_build_object('badge_type',p_type,'reason',p_reason));
  perform public.membership_sync_badge(p_user);
  return jsonb_build_object('success',true);
end $$;


do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'membership_reconcile_blue'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.membership_reconcile_blue(p_user uuid) returns void
language plpgsql security definer set search_path='' as $$
declare b public.verification_badges; v_sub uuid; v_expiry timestamptz; v_now timestamptz:=now();
begin
  perform 1 from public.profiles where id=p_user for update;
  select * into b from public.verification_badges
    where user_id=p_user and badge_type='blue' and not is_legacy and status='active' for update;
  if not found then return; end if;
  v_sub:=public.blue_badge_subscription(p_user);
  if v_sub is not null then
    if public.user_is_banned(p_user) then
      -- Preserve the existing moderation suspension, distinct from a paid gap.
      update public.verification_badges set status='suspended',suspension_reason='account_banned',updated_at=v_now
        where user_id=p_user and badge_type='blue' and status='active';
      insert into public.verification_badge_events(user_id,badge_type,event,application_id,reason)
        values(p_user,'blue','suspended',b.application_id,'Existing account restriction');
    else
      select s.expires_at into v_expiry from public.membership_subscriptions s where s.id=v_sub;
      -- Extensions are not activations. The status predicate above and in the
      -- UPDATE make a lapsed/rejected/suspended badge impossible to resurrect.
      update public.verification_badges set expires_at=v_expiry,updated_at=v_now
        where user_id=p_user and badge_type='blue' and status='active' and expires_at is distinct from v_expiry;
    end if;
  else
    update public.verification_badges set status='expired',suspension_reason='membership_expired',expires_at=least(expires_at,v_now),updated_at=v_now
      where user_id=p_user and badge_type='blue' and status='active';
    insert into public.verification_badge_events(user_id,badge_type,event,application_id,reason,metadata)
      values(p_user,'blue','expired',b.application_id,'Paid membership ended without uninterrupted renewal',
        jsonb_build_object('subscription_id',(select a.membership_subscription_id from public.verification_applications a where a.id=b.application_id),'detected_at',v_now));
  end if;
  perform public.membership_sync_badge(p_user);
end $$;

do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'membership_reconcile_blue_trigger'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.membership_reconcile_blue_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  perform public.membership_reconcile_blue(new.user_id);
  return new;
end $$;
drop trigger if exists blue_membership_purchase_reconcile on public.membership_subscriptions;
create trigger blue_membership_purchase_reconcile after insert on public.membership_subscriptions
  for each row execute function public.membership_reconcile_blue_trigger();
drop trigger if exists blue_membership_period_reconcile on public.membership_subscriptions;
create trigger blue_membership_period_reconcile after update of starts_at,expires_at,tier on public.membership_subscriptions
  for each row execute function public.membership_reconcile_blue_trigger();
drop trigger if exists blue_membership_promotion_reconcile on public.membership_accounts;
create trigger blue_membership_promotion_reconcile after update of current_subscription_id on public.membership_accounts
  for each row execute function public.membership_reconcile_blue_trigger();


do $$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'expire_verifications'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s', r.sig); end loop;
end $$;
create or replace function public.expire_verifications() returns jsonb
language plpgsql security definer set search_path='' as $$
declare r record; v_expired integer:=0; v_suspended integer:=0;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Not authorized' using errcode='42501'; end if;
  -- Promote/extend contiguous paid coverage BEFORE checking for expiry. This
  -- is the existing sweep, not an automatic purchase or coin deduction.
  perform public.membership_reconcile_blue(b.user_id)
    from public.verification_badges b where b.badge_type='blue' and not b.is_legacy and b.status='active';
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


do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in (
      'verification_blue_conduct','blue_badge_subscription','membership_reconcile_blue',
      'membership_reconcile_blue_trigger','verification_badge_valid','verification_eligibility',
      'admin_member_verification_queue','admin_review_verification','admin_set_badge_suspension',
      'expire_verifications') loop
    execute format('revoke all on function %s from public,anon,authenticated',f.sig);
    execute format('grant execute on function %s to service_role',f.sig);
  end loop;
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname in ('apply_member_verification','my_member_verification') loop
    execute format('revoke all on function %s from public,anon',f.sig);
    execute format('grant execute on function %s to authenticated,service_role',f.sig);
  end loop;
end $$;

notify pgrst,'reload schema';
commit;
