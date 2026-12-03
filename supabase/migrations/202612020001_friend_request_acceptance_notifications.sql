-- A request and its later acceptance share the friend_requests.id. The
-- notifications unique key is (user_id, type, source_id), so writing both as
-- type=friend_request silently discarded the acceptance alert. Give acceptance
-- its own durable type while keeping metadata.type as the push route.
do $guard$ declare r record; begin
  for r in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname='public' and p.proname = 'notify_friend_request_events'
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  loop execute format('drop function %s',r.sig); end loop;
end $guard$;
create or replace function public.notify_friend_request_events()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    begin
      insert into public.notifications (user_id, type, title, body, source_id, metadata)
      select
        new.receiver_id,
        'friend_request',
        'New Friend Request 🤝',
        'Someone wants to be your friend on Whisper!',
        new.id,
        jsonb_build_object(
          'sender_id', new.sender_id,
          'type', 'friend_request',
          'event', 'requested',
          'route', '/friends'
        )
      where new.receiver_id <> new.sender_id
        and not exists (
          select 1
          from public.profiles p
          where p.id = new.receiver_id
            and (p.push_notifications is not distinct from false
              or p.notify_friend_requests is not distinct from false)
        )
      on conflict do nothing;
    exception when others then
      raise warning 'notify_friend_request_events (insert): notification skipped (%)', sqlerrm;
    end;
  end if;

  if tg_op = 'UPDATE' and old.status = 'pending' and new.status = 'accepted' then
    begin
      insert into public.notifications (user_id, type, title, body, source_id, metadata)
      select
        new.sender_id,
        'friend_request_accepted',
        'Friend Request Accepted! ✨',
        'You are now friends on Whisper.',
        new.id,
        jsonb_build_object(
          'receiver_id', new.receiver_id,
          'type', 'friend_request',
          'event', 'accepted',
          'route', '/friends'
        )
      where new.sender_id <> new.receiver_id
        and not exists (
          select 1
          from public.profiles p
          where p.id = new.sender_id
            and (p.push_notifications is not distinct from false
              or p.notify_friend_requests is not distinct from false)
        )
      on conflict do nothing;
    exception when others then
      raise warning 'notify_friend_request_events (accept): notification skipped (%)', sqlerrm;
    end;
  end if;

  return new;
end;
$$;
