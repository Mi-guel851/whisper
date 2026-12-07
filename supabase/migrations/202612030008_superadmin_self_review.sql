-- ===========================================================================
-- 202612030008 — a superadmin may review their own badge application.
--
-- WHY
--
--   `admin_review_verification` has always refused to let an admin review
--   their own application. With several admins that is the right default: it
--   is what stops a moderator from granting themselves a verified badge.
--
--   It is the wrong rule for the owner. A superadmin already holds every
--   permission in the product — coins, bans, content, the admin team — so a
--   badge is not an escalation for that role, and a solo owner has nobody else
--   to ask. The check is therefore narrowed and not removed: an active
--   superadmin may review their own application; every other admin, and every
--   caller from the legacy gate, still cannot.
--
--   The decision is made here and not in the app because the app is not the
--   only caller of this function.
--
-- WHAT CHANGED
--
--   1. The self-review check passes for an active superadmin.
--   2. Both audit rows and the badge event carry `self_review`, so a
--      self-approval is visible in the audit trail instead of looking like any
--      other review.
--
--   Nothing else moved. Eligibility is still re-checked under the row locks,
--   a Blue approval still binds the live paid period, the return shapes are
--   unchanged, and `create or replace` keeps the grants from 202611050001 —
--   the function stays unreachable from `anon` and `authenticated`.
-- ===========================================================================

create or replace function public.admin_review_verification(p_application uuid,p_admin uuid,p_approve boolean,p_reason text default null,
  p_integrity boolean default false,p_enhanced boolean default false,p_legacy_ack boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare a public.verification_applications; e jsonb; v_type text; v_expiry timestamptz; v_sub uuid; v_self boolean;
begin
  perform public.membership_admin_guard(p_admin);
  select * into a from public.verification_applications where id=p_application for update;
  if not found then return jsonb_build_object('success',false,'error','not_found'); end if;
  v_self := p_admin=a.user_id;
  -- A superadmin may review their own application; nobody else may. The role
  -- is read from admin_users, which the legacy gate never has a row in.
  if v_self and not exists (
    select 1 from public.admin_users x where x.user_id=p_admin and x.role='superadmin' and x.is_active
  ) then
    raise exception 'Administrators cannot review their own application' using errcode='42501';
  end if;
  if a.status<>'pending' then return jsonb_build_object('success',false,'error','not_pending','current_status',a.status); end if;
  perform 1 from public.profiles where id=a.user_id for update;
  if p_approve is distinct from true then
    update public.verification_applications set status='rejected',reviewed_at=now(),reviewed_by=p_admin,
      rejection_reason=nullif(left(trim(coalesce(p_reason,'')),1000),'') where id=a.id;
    insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
      values(p_admin,'verification.reject',a.user_id,jsonb_build_object('application_id',a.id,'badge_type',a.badge_type,'reason',p_reason,'self_review',v_self));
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
    values(a.user_id,v_type,'approved',p_admin,a.id,p_reason,jsonb_build_object('legacy',a.is_legacy,'eligibility',e,'self_review',v_self));
  insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
    values(p_admin,'verification.approve',a.user_id,jsonb_build_object('application_id',a.id,'badge_type',v_type,'legacy',a.is_legacy,'expires_at',v_expiry,'self_review',v_self));
  perform public.membership_sync_badge(a.user_id);
  return jsonb_build_object('success',true,'status','approved','badge_type',v_type,'expires_at',v_expiry);
end $$;
