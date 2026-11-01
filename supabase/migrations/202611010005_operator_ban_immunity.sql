begin;
create or replace function public.protected_operator(p_user uuid) returns boolean
language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from auth.users u where u.id=p_user and lower(btrim(u.email)) in ('mfonisobassey851@gmail.com','basseyaniekeme43@gmail.com'));
$$;
revoke all on function public.protected_operator(uuid) from public,anon,authenticated;
grant execute on function public.protected_operator(uuid) to service_role;
create or replace function public.guard_operator_ban() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if new.active and public.protected_operator(new.user_id) then raise exception 'Operator accounts cannot be banned' using errcode='42501'; end if;
 return new;
end;
$$;
revoke all on function public.guard_operator_ban() from public,anon,authenticated;
drop trigger if exists guard_operator_ban on public.user_bans;
create trigger guard_operator_ban before insert or update on public.user_bans for each row execute function public.guard_operator_ban();
create or replace function public.guard_operator_auth_ban() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if lower(btrim(new.email)) in ('mfonisobassey851@gmail.com','basseyaniekeme43@gmail.com') then new.banned_until:=null; end if;
 return new;
end;
$$;
revoke all on function public.guard_operator_auth_ban() from public,anon,authenticated;
drop trigger if exists guard_operator_auth_ban on auth.users;
create trigger guard_operator_auth_ban before insert or update on auth.users for each row execute function public.guard_operator_auth_ban();
update public.user_bans set active=false,revoked_at=now() where active and public.protected_operator(user_id);
update auth.users set banned_until=null where public.protected_operator(id) and banned_until is not null;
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
  if public.protected_operator(p_user_id) then
    return jsonb_build_object('strikes',0,'banned',false,'protected',true,'duplicate',false);
  end if;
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
notify pgrst,'reload schema';
commit;
