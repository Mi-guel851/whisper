begin;

do $$ begin
  if to_regclass('public.user_bans') is null or to_regclass('public.admin_audit_logs') is null then
    raise exception 'Apply 202609080001_admin_control_center.sql before three-strike moderation';
  end if;
  if to_regclass('public.moderation_events') is null then
    raise exception 'Apply 202609160001_verification_and_moderation.sql before three-strike moderation';
  end if;
end $$;

create table if not exists public.public_moderation_strikes (
  user_id uuid primary key references auth.users(id) on delete cascade,
  strikes integer not null default 0 check (strikes between 0 and 3),
  updated_at timestamptz not null default now()
);
create table if not exists public.public_moderation_attempts (
  user_id uuid not null references auth.users(id) on delete cascade,
  attempt_hash text not null,
  created_at timestamptz not null default now(),
  primary key(user_id,attempt_hash)
);
alter table public.public_moderation_strikes enable row level security;
alter table public.public_moderation_attempts enable row level security;
revoke all on public.public_moderation_strikes,public.public_moderation_attempts from public,anon,authenticated;
grant all on public.public_moderation_strikes,public.public_moderation_attempts to service_role;
create index if not exists public_moderation_attempts_age on public.public_moderation_attempts(created_at);

create or replace function public.record_public_moderation_violation(
  p_user_id uuid,p_attempt_hash text,p_category text,p_content_type text default 'post')
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare
  v_strikes integer; v_last timestamptz; v_ban uuid; v_duplicate boolean := false;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Server only' using errcode='42501'; end if;
  if p_attempt_hash !~ '^[a-f0-9]{64}$' or p_content_type not in ('post','reply') then raise exception 'Invalid violation'; end if;
  -- Same lock is used by admin unban, so concurrent checks cannot lose a strike
  -- or recreate a ban from an attempt that completed before the admin review.
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text, 112026));
  insert into public.public_moderation_strikes(user_id) values(p_user_id) on conflict do nothing;
  select strikes into v_strikes from public.public_moderation_strikes where user_id=p_user_id for update;
  select id into v_ban from public.user_bans where user_id=p_user_id and active
    and (duration='permanent' or expires_at>now()) order by created_at desc limit 1;
  if v_ban is not null then return jsonb_build_object('strikes',v_strikes,'banned',true,'ban_id',v_ban,'duplicate',true); end if;
  select created_at into v_last from public.public_moderation_attempts where user_id=p_user_id and attempt_hash=p_attempt_hash;
  v_duplicate := v_last is not null and v_last>now()-interval '60 seconds';
  if not v_duplicate then
    insert into public.public_moderation_attempts(user_id,attempt_hash,created_at) values(p_user_id,p_attempt_hash,now())
      on conflict(user_id,attempt_hash) do update set created_at=excluded.created_at;
    v_strikes := least(3,v_strikes+1);
    update public.public_moderation_strikes set strikes=v_strikes,updated_at=now() where user_id=p_user_id;
    insert into public.moderation_events(content_id,content_type,user_id,action,category,reason)
      values(null,p_content_type,p_user_id,'blocked',left(p_category,100),'Public publishing violation; strike '||v_strikes||' of 3');
    if v_strikes>=3 then
      insert into public.user_bans(user_id,banned_by,reason,duration,expires_at,active)
        values(p_user_id,null,'Three public publishing attempts violated the community guidelines. An admin must review this restriction.','permanent',null,true)
        returning id into v_ban;
      insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
        values(null,'user.auto_banned',p_user_id,jsonb_build_object('strikes',v_strikes,'source','public_content_moderation','ban_id',v_ban));
    end if;
  end if;
  delete from public.public_moderation_attempts where (user_id,attempt_hash) in
    (select user_id,attempt_hash from public.public_moderation_attempts where created_at<now()-interval '1 day' order by created_at limit 200);
  return jsonb_build_object('strikes',v_strikes,'banned',v_ban is not null,'ban_id',v_ban,'duplicate',v_duplicate);
end;
$$;
revoke all on function public.record_public_moderation_violation(uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.record_public_moderation_violation(uuid,text,text,text) to service_role;

-- Existing admin page and requireAdmin route stay the only client unban path.
-- Review starts a fresh strike cycle; historical events/audits are preserved.
create or replace function public.admin_unban_user(p_user_id uuid,p_by uuid default null)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare cleared integer;
begin
  if auth.role() is distinct from 'service_role' then raise exception 'admin_unban_user is server-side only' using errcode='42501'; end if;
  if p_user_id is null then raise exception 'No user selected.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_user_id::text,112026));
  update public.user_bans set active=false,revoked_at=now() where user_id=p_user_id and active;
  get diagnostics cleared=row_count;
  update public.public_moderation_strikes set strikes=0,updated_at=now() where user_id=p_user_id;
  delete from public.public_moderation_attempts where user_id=p_user_id;
  insert into public.admin_audit_logs(admin_user_id,action,target_user_id,metadata)
    values(p_by,'user.unbanned',p_user_id,jsonb_build_object('bans_cleared',cleared,'moderation_strikes_reset',true));
  return cleared>0;
end;
$$;
revoke all on function public.admin_unban_user(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_unban_user(uuid,uuid) to service_role;
notify pgrst,'reload schema';
commit;
