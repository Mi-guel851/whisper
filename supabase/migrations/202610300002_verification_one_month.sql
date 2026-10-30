-- A verified badge lasts ONE MONTH from activation (was 7 days).
--
-- Where the period is decided: `approve_verification_application()`. Every
-- approval — a first application and a renewal, which this product models as a
-- brand-new application — writes `v_expires_at` into BOTH
-- `verification_applications.expires_at` (the record) and
-- `profiles.verification_expires_at` (what every render checks). It is
-- therefore the only place to change.
--
-- WHY `interval '1 month'` AND NOT `interval '30 days'`: "one month" is the
-- promise in the copy, and the eligibility rule is already a calendar month
-- (`created_at + interval '1 month'`, 202610210005_verification_minimum_account_
-- age.sql). A calendar month keeps the two consistent across February and
-- keeps a renewal on the same day of the month rather than drifting earlier by
-- a day each cycle. Postgres clamps 31 Jan + 1 month to 28/29 Feb, which is the
-- behaviour a user expects from "a month".
--
-- Existing badges are NOT extended by this migration. A badge bought under the
-- 7-day terms keeps the expiry it was granted with; silently stretching live
-- rows would also stretch the auto-renew refund logic and the notifications
-- already written against those dates. The next approval (fresh or renewal)
-- grants a month.
-- =============================================================================

begin;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'approve_verification_application'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;

create or replace function public.approve_verification_application(
  application_id uuid,
  admin_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_app public.verification_applications%rowtype;
  v_activated_at timestamptz := now();
  -- ONE MONTH. The single source of the badge's duration — see the header.
  v_expires_at timestamptz := now() + interval '1 month';
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Not authorized' using errcode = '42501';
  end if;
  if application_id is null or admin_id is null then
    return jsonb_build_object('success', false, 'error', 'invalid_arguments');
  end if;

  select * into v_app
  from public.verification_applications a
  where a.id = application_id
  for update;

  if v_app.id is null then
    return jsonb_build_object('success', false, 'error', 'not_found');
  end if;
  if v_app.status <> 'pending' then
    return jsonb_build_object('success', false, 'error', 'not_pending',
                              'current_status', v_app.status);
  end if;

  -- Lock the profile row too, so approval and the expiration sweep cannot
  -- interleave into a half-written badge.
  perform 1 from public.profiles where id = v_app.user_id for update;

  update public.verification_applications
     set status = 'approved',
         reviewed_at = now(),
         reviewed_by = admin_id,
         activated_at = v_activated_at,
         expires_at = v_expires_at
   where id = application_id and status = 'pending';

  if not found then
    return jsonb_build_object('success', false, 'error', 'not_pending');
  end if;

  -- The ONLY writer of these two columns besides the expiration sweep.
  update public.profiles
     set is_verified = true,
         verification_expires_at = v_expires_at
   where id = v_app.user_id;

  insert into public.notifications (user_id, type, title, body, source_id)
  values (
    v_app.user_id,
    'verification',
    'Verification approved 🎉',
    '🎉 Your Whisper verification application has been approved! Your verified badge is now active for one month.',
    application_id
  )
  on conflict do nothing;

  insert into public.admin_audit_logs (admin_user_id, action, target_user_id, metadata)
  values (admin_id, 'verification.approve', v_app.user_id,
          jsonb_build_object('application_id', application_id,
                             'expires_at', v_expires_at,
                             'period', '1 month'));

  return jsonb_build_object(
    'success', true,
    'application_id', application_id,
    'user_id', v_app.user_id,
    'activated_at', v_activated_at,
    'expires_at', v_expires_at
  );
end;
$$;

revoke all on function public.approve_verification_application(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.approve_verification_application(uuid, uuid)
  to service_role;

commit;
