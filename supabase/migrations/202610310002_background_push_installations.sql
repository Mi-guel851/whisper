-- A native job can rotate/revoke this installation's FCM token while JS is
-- asleep. It never receives an account access/refresh token or read access.
begin;

alter table public.device_tokens add column if not exists direct_boot_ready boolean not null default false;

create table if not exists public.push_installations (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  secret_hash bytea not null,
  token_id uuid not null,
  token_snapshot jsonb not null,
  updated_at timestamptz not null default now()
);
create index if not exists push_installations_token_idx on public.push_installations(token_id);
alter table public.push_installations enable row level security;
revoke all on public.push_installations from public, anon, authenticated;
grant select, insert, update, delete on public.push_installations to service_role;

create or replace function public.enroll_push_installation(p_installation_id uuid, p_secret text, p_fcm_token text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_owner uuid := auth.uid();
  v_token public.device_tokens%rowtype;
begin
  if v_owner is null or p_installation_id is null or p_secret is null or p_secret !~ '^[a-f0-9]{64}$' then return false; end if;
  select * into v_token from public.device_tokens
    where fcm_token = p_fcm_token and user_id = v_owner and platform = 'android' and client_kind = 'expo' for update;
  if not found then return false; end if;
  -- Keep one lease per physical token. An authenticated account cannot replace
  -- a different account's lease merely by learning its installation UUID.
  if exists(select 1 from public.push_installations where id = p_installation_id and user_id <> v_owner) then return false; end if;
  update public.device_tokens set direct_boot_ready = true where id = v_token.id returning * into v_token;
  delete from public.push_installations where token_id = v_token.id and id <> p_installation_id;
  insert into public.push_installations(id, user_id, secret_hash, token_id, token_snapshot)
    values(p_installation_id, v_owner, pg_catalog.sha256(pg_catalog.convert_to(p_secret, 'UTF8')), v_token.id, to_jsonb(v_token))
    on conflict(id) do update set secret_hash = excluded.secret_hash, token_id = excluded.token_id,
      token_snapshot = excluded.token_snapshot, updated_at = now()
    where public.push_installations.user_id = v_owner;
  return found;
end;
$$;

create or replace function public.rotate_push_installation_token(p_installation_id uuid, p_secret text, p_fcm_token text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_lease public.push_installations%rowtype;
  v_token public.device_tokens%rowtype;
  v_new_id uuid;
begin
  if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' or p_fcm_token is null or length(p_fcm_token) not between 20 and 4096 then return false; end if;
  select * into v_lease from public.push_installations where id = p_installation_id for update;
  if not found or v_lease.secret_hash <> pg_catalog.sha256(pg_catalog.convert_to(p_secret, 'UTF8')) then return false; end if;
  -- Enrollment/settings take the device lock first. Never wait on that row
  -- while holding the lease: native retries 55P03 instead of a lock cycle.
  select * into v_token from public.device_tokens where id = v_lease.token_id for update nowait;
  if found then
    if v_token.user_id <> v_lease.user_id or v_token.platform <> 'android' or v_token.client_kind <> 'expo' then return false; end if;
    -- Never transfer an unrelated token through an anonymous recovery RPC.
    if exists(select 1 from public.device_tokens where fcm_token = p_fcm_token and id <> v_token.id) then return false; end if;
    update public.device_tokens set fcm_token = p_fcm_token, updated_at = now() where id = v_token.id;
  else
    -- FCM may prune the old token before the network job runs. Recover only
    -- this lease's snapshot, retaining its device settings and owner.
    v_new_id := gen_random_uuid();
    insert into public.device_tokens select * from jsonb_populate_record(null::public.device_tokens,
      v_lease.token_snapshot || jsonb_build_object('id', v_new_id, 'user_id', v_lease.user_id,
        'fcm_token', p_fcm_token, 'platform', 'android', 'client_kind', 'expo', 'updated_at', now()))
      on conflict(fcm_token) do nothing;
    if not found then return false; end if;
    update public.push_installations set token_id = v_new_id,
      token_snapshot = (select to_jsonb(t) from public.device_tokens t where t.id = v_new_id), updated_at = now()
      where id = p_installation_id;
  end if;
  return true;
exception when unique_violation then return false;
end;
$$;

create or replace function public.revoke_push_installation(p_installation_id uuid, p_secret text)
returns boolean language plpgsql security definer set search_path = public, pg_temp as $$
declare v_lease public.push_installations%rowtype;
begin
  if p_secret is null or p_secret !~ '^[a-f0-9]{64}$' then return false; end if;
  select * into v_lease from public.push_installations where id = p_installation_id for update;
  if not found then return true; end if; -- Idempotent offline sign-out recovery.
  if v_lease.secret_hash <> pg_catalog.sha256(pg_catalog.convert_to(p_secret, 'UTF8')) then return false; end if;
  perform 1 from public.device_tokens where id = v_lease.token_id for update nowait;
  delete from public.device_tokens where id = v_lease.token_id and user_id = v_lease.user_id;
  delete from public.push_installations where id = p_installation_id;
  return true;
end;
$$;

-- Mirror later sound/preview changes so recovery never restores stale privacy
-- settings. Account/client changes invalidate the old installation's authority.
create or replace function public.sync_push_installation_snapshot()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from public.push_installations where token_id = new.id and
    (user_id <> new.user_id or new.platform <> 'android' or new.client_kind <> 'expo');
  update public.push_installations set token_snapshot = to_jsonb(new), updated_at = now()
    where token_id = new.id and user_id = new.user_id;
  return new;
end;
$$;
drop trigger if exists sync_push_installation_snapshot on public.device_tokens;
create trigger sync_push_installation_snapshot after update on public.device_tokens
  for each row execute function public.sync_push_installation_snapshot();

revoke all on function public.sync_push_installation_snapshot() from public, anon, authenticated;
revoke all on function public.enroll_push_installation(uuid, text, text) from public, anon, authenticated;
grant execute on function public.enroll_push_installation(uuid, text, text) to authenticated;
revoke all on function public.rotate_push_installation_token(uuid, text, text) from public, anon, authenticated;
revoke all on function public.revoke_push_installation(uuid, text) from public, anon, authenticated;
grant execute on function public.rotate_push_installation_token(uuid, text, text) to anon, authenticated;
grant execute on function public.revoke_push_installation(uuid, text) to anon, authenticated;
commit;
