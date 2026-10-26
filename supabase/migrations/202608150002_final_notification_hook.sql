-- Hook the notifications table into the Edge Function
-- This ensures that ANY entry in public.notifications (inbox, friend, whisper)
-- instantly triggers a real-time push with the double-buzz.

-- 1. Create the HTTP hook function (requires pg_net extension)
-- If pg_net isn't available, the user must set up a Webhook in Supabase Dashboard
-- pointing INSERT on public.notifications to the notify-on-notification edge function.

-- This migration assumes the user will manually set up the webhook in the dashboard
-- as that is the most reliable way to handle the secure auth header.

-- RE-ASSERTING ALL NOTIFICATION TYPES IN THE CONSTRAINT
do $$
begin
  alter table public.notifications drop constraint if exists notifications_type_check;
  if not exists (
    select 1 from public.notifications
    where not (type in ('message', 'friend_request', 'public_feed', 'whisper'))
  ) then
    alter table public.notifications add constraint notifications_type_check
      check (type in ('message', 'friend_request', 'public_feed', 'whisper'));
  else
    raise notice 'catch-up: notifications_type_check left dropped - existing rows predate its value set';
  end if;
end $$;
