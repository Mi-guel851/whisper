begin;
-- A submission and its decision used to share (user,type,source_id), so the
-- global duplicate guard discarded every decision after the submitted alert.
create or replace function public.verification_notification_identity() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_event text; v_base uuid;
begin
 if new.type<>'verification' then return new; end if;
 v_event:=new.metadata->>'verification_event';
 if v_event is null then
  v_event:=case
   when lower(new.title) like '%expires soon%' then 'expiring'
   when lower(new.title) like '%expired%' then 'expired'
   when lower(new.title) like '%approved%' then 'approved'
   when lower(new.title) like '%submitted%' then 'pending'
   when lower(new.title) like '%application update%' or lower(new.title) like '%declin%' or lower(new.title) like '%reject%' then 'rejected'
   when lower(new.title) like '%revok%' or lower(new.title) like '%removed%' then 'revoked'
   else null end;
 end if;
 if v_event is null or new.source_id is null then return new; end if;
 v_base:=coalesce(nullif(new.metadata->>'verification_base','')::uuid,new.source_id);
 new.metadata:=coalesce(new.metadata,'{}'::jsonb)||jsonb_build_object('verification_event',v_event,'verification_base',v_base,'route','/profile?verification=1');
 new.source_id:=md5('verification|'||v_base::text||'|'||v_event)::uuid;
 return new;
end;
$$;
revoke all on function public.verification_notification_identity() from public,anon,authenticated;
drop trigger if exists a_verification_notification_identity on public.notifications;
create trigger a_verification_notification_identity before insert on public.notifications for each row execute function public.verification_notification_identity();

create or replace function public.notify_verification_application_event() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_event text; v_title text; v_body text;
begin
 if tg_op='UPDATE' and old.status is not distinct from new.status then return new; end if;
 v_event:=new.status;
 v_title:=case v_event when 'pending' then 'Verification application submitted' when 'approved' then 'Verification approved 🎉' when 'rejected' then 'Verification application update' when 'expired' then 'Verification expired' else null end;
 if v_title is null then return new; end if;
 v_body:=case v_event when 'pending' then 'Your application is awaiting review.' when 'approved' then 'Your application was approved and your verified badge is active.' when 'rejected' then 'Your application was not approved. Open verification to see the review.' when 'expired' then 'Your verified badge has expired. You can apply again.' end;
 insert into public.notifications(user_id,type,title,body,source_id,metadata)
 values(new.user_id,'verification',v_title,v_body,new.id,jsonb_build_object('verification_event',v_event,'verification_base',new.id)) on conflict do nothing;
 return new;
end;
$$;
revoke all on function public.notify_verification_application_event() from public,anon,authenticated;
drop trigger if exists notify_verification_application_event on public.verification_applications;
create trigger notify_verification_application_event after insert or update on public.verification_applications for each row execute function public.notify_verification_application_event();

create or replace function public.notify_verification_badge_event() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_base uuid; v_event text;
begin
 if not coalesce(new.is_verified,false) and not coalesce(old.is_verified,false) then return new; end if;
 if old.is_verified is not distinct from new.is_verified and old.verification_expires_at is not distinct from new.verification_expires_at then return new; end if;
 select id into v_base from public.verification_applications where user_id=new.id and status='approved' order by submitted_at desc limit 1;
 if v_base is null then v_base:=md5(new.id::text||coalesce(new.verification_expires_at,old.verification_expires_at)::text)::uuid; end if;
 if v_base is null then v_base:=new.id; end if;
 v_event:=case when new.is_verified and new.verification_expires_at>now() then 'approved'
   when coalesce(old.verification_expires_at,new.verification_expires_at)<=now() then 'expired' else 'revoked' end;
 insert into public.notifications(user_id,type,title,body,source_id,metadata)
 values(new.id,'verification',case v_event when 'approved' then 'Verification approved 🎉' when 'expired' then 'Verification expired' else 'Verified badge removed' end,
 case v_event when 'approved' then 'Your verified badge is now active.' when 'expired' then 'Your verified badge has expired.' else 'Your verified badge was removed. Open verification for your account status.' end,
 v_base,jsonb_build_object('verification_event',v_event,'verification_base',v_base)) on conflict do nothing;
 return new;
end;
$$;
revoke all on function public.notify_verification_badge_event() from public,anon,authenticated;
drop trigger if exists notify_verification_badge_event on public.profiles;
create trigger notify_verification_badge_event after update of is_verified,verification_expires_at on public.profiles for each row execute function public.notify_verification_badge_event();
do $$ begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='notifications') then
  alter publication supabase_realtime add table public.notifications;
 end if;
end $$;
notify pgrst,'reload schema';
commit;
