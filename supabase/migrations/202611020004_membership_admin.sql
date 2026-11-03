-- Admin membership and verification operations. The web boundary remains
-- requireAdmin (validated JWT + allowlist + PIN); these RPCs are service-only.
begin;
create or replace function public.membership_admin_guard(p_admin uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.role() is distinct from 'service_role' or p_admin is null
    or not exists(select 1 from public.profiles where id=p_admin) then
    raise exception 'Not authorized' using errcode='42501';
  end if;
end $$;

create or replace function public.admin_membership_overview(p_admin uuid,p_view text default 'members',p_user uuid default null,p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb; v_limit integer:=greatest(1,least(coalesce(p_limit,50),100)); v_offset integer:=greatest(0,coalesce(p_offset,0));
begin
  perform public.membership_admin_guard(p_admin);
  if p_view='members' then
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_result from (
      select p.id as user_id,p.username,p.display_name,p.avatar_url,public.membership_tier(p.id) as tier,
        coalesce(c.balance,0) as balance,s.expires_at,s.starts_at,public.membership_context(p.id) as usage,
        public.membership_badge_type(p.id) as badge,public.verification_activity_days(p.id) as activity_days,
        (select count(*) from public.chat_unlocks u where u.user_id=p.id) as permanent_unlocks
      from public.profiles p left join public.coins c on c.user_id=p.id
      left join public.membership_accounts a on a.user_id=p.id left join public.membership_subscriptions s on s.id=a.current_subscription_id
      where p_user is null or p.id=p_user order by p.created_at desc limit v_limit offset v_offset) x;
  elsif p_view='history' then
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_result from (
      select s.*,p.username from public.membership_subscriptions s join public.profiles p on p.id=s.user_id
      where p_user is null or s.user_id=p_user order by s.created_at desc limit v_limit offset v_offset) x;
  elsif p_view='transactions' then
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_result from (
      select t.id,t.user_id,p.username,t.amount,t.description,t.metadata,t.created_at from public.coin_transactions t
      join public.profiles p on p.id=t.user_id where (t.metadata ? 'subscription_id' or t.description ilike '%membership%')
      and (p_user is null or t.user_id=p_user) order by t.created_at desc limit v_limit offset v_offset) x;
  elsif p_view='activity' then
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_result from (
      select d.*,p.username from public.membership_activity_days d join public.profiles p on p.id=d.user_id
      where p_user is null or d.user_id=p_user order by d.activity_day desc limit v_limit offset v_offset) x;
  elsif p_view='audit' then
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_result from (
      select l.*,p.username as admin_username from public.admin_audit_logs l left join public.profiles p on p.id=l.admin_user_id
      where l.action like 'membership.%' or l.action like 'verification.%' order by l.created_at desc limit v_limit offset v_offset) x;
  elsif p_view='suspicious' then
    select jsonb_build_object(
      'unbound_photos',coalesce((select jsonb_agg(to_jsonb(q)) from (select id,user_id,conversation_id,coins_charged,created_at from public.chat_photo_payments
        where message_id is null and created_at<now()-interval '1 hour' order by created_at desc limit v_limit) q),'[]'::jsonb),
      'high_rate_windows',coalesce((select jsonb_agg(to_jsonb(w)) from (select * from public.membership_rate_windows
        where (action='direct_message' and attempts>1000) or (action='chat_photo' and attempts>60) or (action='hint_unlock' and attempts>60)
        order by window_start desc limit v_limit) w),'[]'::jsonb),
      'disqualified_activity',coalesce((select jsonb_agg(to_jsonb(d)) from (select * from public.membership_activity_days where not qualified order by activity_day desc limit v_limit) d),'[]'::jsonb)
    ) into v_result;
  else raise exception 'invalid_view' using errcode='22023'; end if;
  insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
    values(p_admin,'membership.'||p_view||'.viewed',p_user,jsonb_build_object('limit',v_limit,'offset',v_offset));
  return v_result;
end $$;

create or replace function public.admin_member_verification_queue(p_admin uuid,p_status text default 'pending',p_limit integer default 50,p_offset integer default 0)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_result jsonb;
begin
  perform public.membership_admin_guard(p_admin);
  select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into v_result from (
    select a.*,p.username,p.display_name,p.avatar_url,public.membership_tier(a.user_id) as tier,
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

create or replace function public.admin_review_verification(p_application uuid,p_admin uuid,p_approve boolean,p_reason text default null,
  p_integrity boolean default false,p_enhanced boolean default false,p_legacy_ack boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.verification_applications; e jsonb; v_type text; v_expiry timestamptz; v_sub uuid;
begin
  perform public.membership_admin_guard(p_admin);
  select * into a from public.verification_applications where id=p_application for update;
  if not found then return jsonb_build_object('success',false,'error','not_found'); end if;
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
    insert into public.verification_integrity_reviews(user_id,baseline_passed,enhanced_passed,reviewed_by,reviewed_at,notes)
      values(a.user_id,p_integrity,p_enhanced,p_admin,now(),left(p_reason,1000))
      on conflict(user_id) do update set baseline_passed=excluded.baseline_passed,enhanced_passed=excluded.enhanced_passed,
        reviewed_by=excluded.reviewed_by,reviewed_at=excluded.reviewed_at,notes=excluded.notes;
    if p_integrity is distinct from true or (v_type='white' and p_enhanced is distinct from true) then
      return jsonb_build_object('success',false,'error','integrity_review_required');
    end if;
    e:=public.verification_eligibility(a.user_id,v_type);
    if not (e->>'eligible')::boolean then return jsonb_build_object('success',false,'error','not_eligible','eligibility',e); end if;
    v_sub:=public.membership_active_subscription(a.user_id);
    select expires_at into v_expiry from public.membership_subscriptions where id=v_sub;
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
    if b.expires_at<=now() or (not b.is_legacy and (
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

create or replace function public.admin_record_verification_violation(p_user uuid,p_admin uuid,p_category text,p_reason text,p_source uuid,p_confirmed boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  perform public.membership_admin_guard(p_admin);
  if p_category not in ('community','hate_speech','integrity','other') or p_reason is null or char_length(trim(p_reason)) not between 3 and 1000 then
    return jsonb_build_object('success',false,'error','invalid_arguments');
  end if;
  insert into public.verification_violations(user_id,category,source_id,reason,recorded_by,confirmed,confirmed_by,confirmed_at)
    values(p_user,p_category,p_source,p_reason,p_admin,p_confirmed,case when p_confirmed then p_admin end,case when p_confirmed then now() end) returning id into v_id;
  insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
    values(p_admin,'verification.violation_recorded',p_user,jsonb_build_object('violation_id',v_id,'category',p_category,'confirmed',p_confirmed,'reason',p_reason));
  return jsonb_build_object('success',true,'id',v_id);
end $$;

create or replace function public.admin_review_activity_day(p_user uuid,p_day date,p_admin uuid,p_qualified boolean,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform public.membership_admin_guard(p_admin);
  if p_reason is null or char_length(trim(p_reason)) not between 3 and 1000 then return jsonb_build_object('success',false,'error','invalid_arguments'); end if;
  update public.membership_activity_days set qualified=p_qualified,review_reason=p_reason where user_id=p_user and activity_day=p_day;
  if not found then return jsonb_build_object('success',false,'error','not_found'); end if;
  insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
    values(p_admin,'membership.activity_reviewed',p_user,jsonb_build_object('day',p_day,'qualified',p_qualified,'reason',p_reason));
  return jsonb_build_object('success',true);
end $$;

do $$ declare f record; begin
  for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and (p.proname like 'admin_%verification%' or p.proname in ('membership_admin_guard','admin_membership_overview','admin_set_badge_suspension','admin_record_verification_violation','admin_review_activity_day')) loop
    execute format('revoke all on function %s from public,anon,authenticated',f.sig);
    execute format('grant execute on function %s to service_role',f.sig);
  end loop;
end $$;
notify pgrst,'reload schema';
commit;
