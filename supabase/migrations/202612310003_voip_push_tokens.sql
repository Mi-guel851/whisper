-- ============================================================================
-- 202612310003_voip_push_tokens.sql
--
-- iOS CallKit VoIP (PushKit) token storage + registration RPC.
--
-- WHY A SEPARATE TABLE, NOT device_tokens
-- A PushKit token is not an APNs alert token: it is a different credential,
-- delivered to a different APNs topic (`<bundle-id>.voip`), with a different
-- payload contract (must report to CallKit immediately, iOS 13+) and a
-- different environment split (sandbox vs production APNs). Mixing it into
-- `device_tokens.fcm_token` would let the alert senders try to deliver
-- ordinary pushes to a VoIP token (APNs rejects / misroutes them) and would
-- lose the environment the VoIP sender must target. So: its own table,
-- mirroring the device_tokens security shape exactly.
--
-- WHAT THIS DOES NOT DO (flagged native/server work, see
-- docs/known-gaps-next-phase.md)
--   * Native: the PushKit registry already exists (plugins/callKeepPatches.js
--     stores the hex token in UserDefaults `whisper.voipToken` and reports
--     incoming VoIP pushes to CallKit), but nothing exposes that token to JS.
--     A native bridge module must hand it to `lib/calls/voipPushToken.ts`
--     (and forward invalidation/rotation). Until then the client upload is a
--     guarded no-op.
--   * Server: no APNs VoIP sender exists yet. It needs an APNs auth key
--     (.p8) with VoIP capability, topic `com.whisper.app.voip`, priority 10,
--     `apns-push-type: voip`, and must prune tokens on 410 Unregistered.
--     service_role can read this table for that sender; clients cannot read
--     anyone else's token.
--
-- ROLLOUT — MANUAL APPLY, CLIENT FALLS BACK UNTIL THEN
-- The client probes `register_voip_push_token` and, on the missing-function
-- codes (PGRST202/42883), disables VoIP upload for the session. Alert push
-- and the existing FCM/APNs call path are untouched either way.
--
-- Re-runnable: `create table if not exists`, drop/create policies,
-- `create or replace` functions.
-- ============================================================================

begin;

create table if not exists public.voip_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  -- PushKit tokens are hex (32 bytes today; Apple does not guarantee the
  -- length forever, so the check is shape, not exact length).
  token text not null check (token ~ '^[0-9a-f]{32,255}$'),
  platform text not null default 'ios' check (platform in ('ios')),
  -- Which APNs environment minted the token. A sandbox token sent to
  -- production APNs (or vice versa) is rejected, so the sender must know.
  environment text not null default 'production'
    check (environment in ('sandbox', 'production')),
  bundle_id text not null default 'com.whisper.app'
    check (bundle_id ~ '^[A-Za-z0-9.-]{1,255}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- One row per physical token; the row changes hands on account switch,
-- exactly like device_tokens.
create unique index if not exists voip_push_tokens_token_key
  on public.voip_push_tokens (token);
create index if not exists voip_push_tokens_user_id_idx
  on public.voip_push_tokens (user_id);

alter table public.voip_push_tokens enable row level security;

-- No client insert/update policy: registration is the definer RPC below,
-- which can only assign a token to auth.uid(). Select/delete own-only so a
-- token (a bearer credential for ringing someone's phone) is never readable
-- or revocable by another account; sign-out revokes via delete/RPC.
drop policy if exists "voip_push_tokens_select_own" on public.voip_push_tokens;
create policy "voip_push_tokens_select_own" on public.voip_push_tokens
  for select to authenticated using (auth.uid() = user_id);

drop policy if exists "voip_push_tokens_delete_own" on public.voip_push_tokens;
create policy "voip_push_tokens_delete_own" on public.voip_push_tokens
  for delete to authenticated using (auth.uid() = user_id);

revoke all on table public.voip_push_tokens from public, anon;
grant select, delete on table public.voip_push_tokens to authenticated;
grant select, insert, update, delete on table public.voip_push_tokens to service_role;

-- Claims a VoIP token for the caller. user_id comes from auth.uid(), never
-- from an argument. Environment/bundle are validated, not trusted blindly:
-- anything unrecognised degrades to the production default bundle rather
-- than storing a sender-breaking value.
create or replace function public.register_voip_push_token(
  p_token text,
  p_environment text default 'production',
  p_bundle_id text default 'com.whisper.app'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
  clean_token text := lower(trim(coalesce(p_token, '')));
begin
  if caller is null then
    raise exception 'not authenticated';
  end if;
  if clean_token !~ '^[0-9a-f]{32,255}$' then
    raise exception 'invalid voip token';
  end if;

  insert into public.voip_push_tokens (user_id, token, platform, environment, bundle_id)
  values (
    caller,
    clean_token,
    'ios',
    case when p_environment in ('sandbox', 'production') then p_environment else 'production' end,
    case when p_bundle_id ~ '^[A-Za-z0-9.-]{1,255}$' then p_bundle_id else 'com.whisper.app' end
  )
  on conflict (token) do update
    set user_id     = caller,
        environment = excluded.environment,
        bundle_id   = excluded.bundle_id,
        updated_at  = now();
end;
$$;

revoke all on function public.register_voip_push_token(text, text, text) from public, anon;
grant execute on function public.register_voip_push_token(text, text, text) to authenticated;

-- Sign-out / PushKit invalidation revoke. Own-row only by construction:
-- the delete is scoped to auth.uid(), so naming someone else's token is a
-- no-op, not a denial-of-service on their calls.
create or replace function public.revoke_voip_push_token(p_token text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
begin
  if caller is null then
    raise exception 'not authenticated';
  end if;
  delete from public.voip_push_tokens
   where user_id = caller
     and token = lower(trim(coalesce(p_token, '')));
end;
$$;

revoke all on function public.revoke_voip_push_token(text) from public, anon;
grant execute on function public.revoke_voip_push_token(text) to authenticated;

commit;
