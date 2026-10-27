-- Read on one device retires the same conversation's alert on the others.
--
-- THE STALE NOTIFICATION
--
-- Read state is already server-side (`direct_messages.read_at` and the
-- conversation's `user_x_last_read_at` stamp), so Whisper knows the moment a
-- conversation is read. Nothing told the user's OTHER phones. A user who
-- answered a message on the tablet still found the phone's shade holding an
-- unread-looking alert for a chat that was already read — the stale row this
-- migration retires.
--
-- HOW
--
-- When either read stamp on `public.conversations` moves, the trigger posts a
-- small payload to `notify-conversation-read`, which sends a silent data-only
-- push to that user's own Expo Android devices. The app's FCM hook dismisses the
-- notification posted under that conversation's tag and presents nothing. No
-- title, no body, no sound, no message text — the packet is one id and one
-- verb.
--
-- WHAT IT DOES NOT DO
--
--   * It does not touch the reader's device. That device already dismissed the
--     row when the chat was opened; dismissing again is a no-op.
--   * It does not mark anything read on the receiving device. Dismissing a
--     notification is not reading the conversation; the server's read state is
--     the only source of truth and this trigger never writes it.
--   * It does not reach the Capacitor wrapper: notify-conversation-read targets
--     `client_kind = 'expo'` only, because the wrapper's renderer has no dismiss
--     verb and would draw a phantom row.
--   * It does not fire for a conversation created or backfilled without a stamp.
--
-- COST
--
-- One queued HTTP request per chat opened (the read stamp moves once per open,
-- and the guard below ignores a rewrite of the same value). `post_to_edge_function`
-- never raises, so a chat that cannot be read is not a chat that cannot open.
--
-- Re-runnable.

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'deliver_message_read_dismissal'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.deliver_message_read_dismissal()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reader uuid;
begin
  /* Only a stamp that actually moved counts: a client that re-sends the same
     timestamp (an optimistic update echoing a server value) is not a read. */
  if new.user_a_last_read_at is distinct from old.user_a_last_read_at then
    v_reader := new.user_a;
  elsif new.user_b_last_read_at is distinct from old.user_b_last_read_at then
    v_reader := new.user_b;
  else
    return new;
  end if;

  if v_reader is null or new.id is null then
    return new;
  end if;

  perform public.post_to_edge_function(
    'notify-conversation-read',
    jsonb_build_object('user_id', v_reader, 'conversation_id', new.id)
  );

  return new;
end;
$$;

do $$
begin
  if to_regprocedure('public.post_to_edge_function(text, jsonb)') is null then
    raise notice 'Message-read dismissal skipped: post_to_edge_function() is missing — apply 202608190003 first.';
    return;
  end if;

  drop trigger if exists conversation_read_dismissal on public.conversations;

  create trigger conversation_read_dismissal
    after update of user_a_last_read_at, user_b_last_read_at on public.conversations
    for each row execute function public.deliver_message_read_dismissal();

  raise notice 'reading a conversation now retires its alert on the user''s other Expo Android devices';
end $$;
