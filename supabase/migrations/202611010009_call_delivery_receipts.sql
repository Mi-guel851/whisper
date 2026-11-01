-- A queued push is not evidence that the recipient's phone is ringing.
begin;

alter table public.call_logs add column if not exists ringing_received_at timestamptz;

-- Foreground clients acknowledge only after presenting their incoming surface.
create or replace function public.acknowledge_call_ringing(p_call_id uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if auth.uid() is null then return false; end if;
  update public.call_logs set ringing_received_at = coalesce(ringing_received_at, now())
    where call_id = p_call_id and callee_id = auth.uid() and status = 'ringing'
      and ended_at is null and started_at > now() - interval '30 seconds';
  return found;
end;
$$;
revoke all on function public.acknowledge_call_ringing(uuid) from public, anon, authenticated;
grant execute on function public.acknowledge_call_ringing(uuid) to authenticated;

-- Android can post a call with JS asleep. Reuse the scoped installation lease;
-- no account token, call state transition, or message access is granted here.
create or replace function public.acknowledge_installation_call_ringing(
  p_installation_id uuid, p_secret text, p_call_id uuid
)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_owner uuid;
begin
  if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' then return false; end if;
  select i.user_id into v_owner from public.push_installations i
    join public.device_tokens t on t.id = i.token_id and t.user_id = i.user_id
      and t.platform = 'android' and t.client_kind = 'expo'
    where i.id = p_installation_id
      and i.secret_hash = pg_catalog.sha256(pg_catalog.convert_to(p_secret, 'UTF8'));
  if v_owner is null then return false; end if;
  update public.call_logs set ringing_received_at = coalesce(ringing_received_at, now())
    where call_id = p_call_id and callee_id = v_owner and status = 'ringing'
      and ended_at is null and started_at > now() - interval '30 seconds';
  return found;
end;
$$;
revoke all on function public.acknowledge_installation_call_ringing(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.acknowledge_installation_call_ringing(uuid, text, uuid) to anon, authenticated;

-- Existing participant-only SELECT and realtime publication cover the receipt.
-- The caller also polls this one column during its bounded outgoing window.
notify pgrst, 'reload schema';
commit;
