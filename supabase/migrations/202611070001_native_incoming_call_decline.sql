-- A native notification action may decline exactly one ringing call addressed
-- to this installation's owner. No account JWT, message access or caller rights.
begin;
create or replace function public.decline_installation_call(
  p_installation_id uuid, p_secret text, p_call_id uuid
)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid; v_log public.call_logs%rowtype;
begin
  if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or p_call_id is null then return false; end if;
  select i.user_id into v_owner from public.push_installations i
    join public.device_tokens t on t.id = i.token_id and t.user_id = i.user_id
      and t.platform = 'android' and t.client_kind = 'expo'
    where i.id = p_installation_id
      and i.secret_hash = pg_catalog.sha256(pg_catalog.convert_to(p_secret, 'UTF8'));
  if v_owner is null then return false; end if;
  -- Atomic predicate: a concurrent answer/cancel wins, and cannot be overwritten.
  update public.call_logs set status = 'declined', ended_at = now(), missed = false
    where call_id = p_call_id and callee_id = v_owner and status = 'ringing'
      and ended_at is null and started_at > now() - interval '30 seconds'
    returning * into v_log;
  if not found then return false; end if;
  update public.notifications set is_read = true
    where source_id = v_log.id and type = 'call' and user_id = v_owner;
  -- Realtime updates the caller; the existing data-only control retires other devices.
  perform public.post_to_edge_function('notify-on-notification',
    jsonb_build_object('action', 'cancel', 'user_id', v_owner, 'call_id', p_call_id));
  return true;
end;
$$;
revoke all on function public.decline_installation_call(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.decline_installation_call(uuid, text, uuid) to anon, authenticated;
notify pgrst, 'reload schema';
commit;
