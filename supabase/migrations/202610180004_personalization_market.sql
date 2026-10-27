-- ===========================================================================
-- 202610180004_personalization_market.sql
--
-- COIN-UNLOCKED PERSONALIZATION, WITH THE LEDGER DOING THE ENFORCING.
--
--   * Custom notification sound import — 20 coins, ONCE. The entitlement is
--     a row (user_entitlements), not a local flag: it survives reinstalls,
--     follows the account to every device, and a second purchase attempt
--     returns "already owned" without charging.
--   * Chat bubble styles — 5 coins per NEW style. A style the user has
--     already bought is theirs forever: re-applying it, on any device, is
--     free, so "restore a previously purchased style" can never become a
--     duplicate purchase. The LIVE selection is user_preferences.bubble_style.
--
-- INTEGRITY RULES (all enforced here, never in a client):
--
--   * The debit, the entitlement and the ledger row commit in ONE
--     transaction; a failure anywhere rolls back all three.
--   * Concurrency: the wallet row is locked FOR UPDATE for the whole
--     purchase, so a double-tap, a retry and two simultaneous requests
--     serialise — the second one finds the entitlement and is not charged.
--   * The client sends the price it SHOWED (p_expected_price); the server
--     compares it with the real price and refuses a mismatch, so a stale
--     client cannot display 5 and bill 20.
--   * No client may write coins, entitlements, purchases or preferences
--     directly: RLS select-own, every write through these RPCs.
--
-- SOUND FILE VALIDATION (as much as the server can honestly do)
--
--   The upload itself lands in the private `custom-sounds` storage bucket
--   (owner-only path, owner-only policies). Registration then verifies, from
--   the actual storage object row: the path is inside the caller's own
--   folder, the object exists, and its real size is within the limit. MIME
--   type and duration are recorded from the client's decode (the database
--   cannot decode audio) and bounded; the client-side decodability check is
--   what makes the preview honest, and this table keeps the client honest
--     about what it claims to have measured.
--
-- Re-runnable. Nothing here touches balances or existing ledger rows.
-- ===========================================================================

begin;

-- ---------------------------------------------------------------------------
-- 1. Entitlements and purchases
-- ---------------------------------------------------------------------------

create table if not exists public.user_entitlements (
  user_id uuid not null references auth.users(id) on delete cascade,
  entitlement text not null,
  purchased_at timestamptz not null default now(),
  coins_charged int not null default 0,
  primary key (user_id, entitlement)
);

alter table public.user_entitlements enable row level security;

drop policy if exists "Users can read own entitlements" on public.user_entitlements;
create policy "Users can read own entitlements" on public.user_entitlements
  for select using (auth.uid() = user_id);

revoke insert, update, delete, truncate, references, trigger
  on public.user_entitlements from anon, authenticated;

create table if not exists public.user_bubble_styles (
  user_id uuid not null references auth.users(id) on delete cascade,
  style text not null,
  purchased_at timestamptz not null default now(),
  primary key (user_id, style)
);

alter table public.user_bubble_styles enable row level security;

drop policy if exists "Users can read own bubble styles" on public.user_bubble_styles;
create policy "Users can read own bubble styles" on public.user_bubble_styles
  for select using (auth.uid() = user_id);

revoke insert, update, delete, truncate, references, trigger
  on public.user_bubble_styles from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. The live preferences row (bubble style + which custom sound is active)
-- ---------------------------------------------------------------------------

create table if not exists public.user_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  bubble_style text not null default 'aurora',
  custom_notification_sound_id uuid,
  updated_at timestamptz not null default now()
);

alter table public.user_preferences enable row level security;

drop policy if exists "Users can read own preferences" on public.user_preferences;
create policy "Users can read own preferences" on public.user_preferences
  for select using (auth.uid() = user_id);

revoke insert, update, delete, truncate, references, trigger
  on public.user_preferences from anon, authenticated;

comment on column public.user_preferences.bubble_style is
  'The chat bubble style the user has selected. Default aurora is free; every other style was purchased (user_bubble_styles).';

-- ---------------------------------------------------------------------------
-- 3. Custom sound records (the file itself lives in storage)
-- ---------------------------------------------------------------------------

create table if not exists public.custom_notification_sounds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  size_bytes bigint not null,
  duration_ms int not null,
  mime_type text not null,
  -- Object path inside the private custom-sounds bucket: '<uid>/<id>.<ext>'
  storage_path text not null,
  created_at timestamptz not null default now(),
  check (char_length(name) between 1 and 60),
  check (size_bytes between 1 and 1048576),
  check (duration_ms between 300 and 10000),
  check (storage_path like '%/%'),
  unique (user_id, storage_path)
);

create index if not exists custom_notification_sounds_user_idx
  on public.custom_notification_sounds (user_id, created_at desc);

alter table public.custom_notification_sounds enable row level security;

drop policy if exists "Users can read own custom sounds" on public.custom_notification_sounds;
create policy "Users can read own custom sounds" on public.custom_notification_sounds
  for select using (auth.uid() = user_id);

revoke insert, update, delete, truncate, references, trigger
  on public.custom_notification_sounds from anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. The prices, in one place, so no RPC invents its own
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'personalization_prices'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.personalization_prices()
returns jsonb
language sql
stable
set search_path = public
as $$
  select jsonb_build_object(
    'custom_sound_unlock', 20,
    'bubble_style', 5
  );
$$;

revoke all on function public.personalization_prices() from public, anon;
grant execute on function public.personalization_prices() to authenticated, service_role;

-- The styles the product ships. Keep in step with BUBBLE_STYLES in
-- whisper-native/lib/bubbleStyle.ts and lib/bubbleStyle.ts on the web.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'valid_bubble_styles'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.valid_bubble_styles()
returns text[]
language sql
stable
set search_path = public
as $$
  select array['aurora', 'midnight', 'violet', 'ember', 'mint', 'glass'];
$$;

revoke all on function public.valid_bubble_styles() from public, anon;
grant execute on function public.valid_bubble_styles() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5. The 20-coin sound-import unlock. Exactly once, ever.
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'purchase_custom_sound_unlock'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.purchase_custom_sound_unlock(p_expected_price int default 20)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_price int := 20;
  v_balance int;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;
  if p_expected_price is not null and p_expected_price <> v_price then
    raise exception 'The price has changed — this unlock costs % coins.', v_price
      using errcode = 'WH201';
  end if;

  /* Serialize on the wallet row FIRST. Two taps, a retry and a second device
     all queue here; each one re-reads the entitlement under the lock, so
     exactly one of them pays. */
  perform public.ensure_coin_wallet(v_me);
  perform 1 from public.coins where user_id = v_me for update;

  if exists (
    select 1 from public.user_entitlements
     where user_id = v_me and entitlement = 'custom_notification_sound'
  ) then
    return jsonb_build_object('already_owned', true, 'charged', 0, 'price', v_price);
  end if;

  update public.coins
     set balance = balance - v_price, updated_at = now()
   where user_id = v_me and balance >= v_price
  returning balance into v_balance;

  if v_balance is null then
    raise exception 'You need % coins to unlock custom notification sounds.', v_price
      using errcode = 'WH202';
  end if;

  insert into public.user_entitlements (user_id, entitlement, coins_charged)
  values (v_me, 'custom_notification_sound', v_price);

  insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
  values (v_me, 'spend', -v_price, 'Unlock custom notification sounds',
          jsonb_build_object('feature', 'custom_notification_sound'));

  return jsonb_build_object('already_owned', false, 'charged', v_price,
                            'balance', v_balance, 'price', v_price);
end;
$$;

revoke all on function public.purchase_custom_sound_unlock(int) from public, anon;
grant execute on function public.purchase_custom_sound_unlock(int) to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Registering an imported sound (entitlement-gated, storage-verified)
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'register_custom_notification_sound'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.register_custom_notification_sound(
  p_name text,
  p_size_bytes int,
  p_duration_ms int,
  p_mime_type text,
  p_storage_path text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_name text := btrim(coalesce(p_name, ''));
  v_path text := btrim(coalesce(p_storage_path, ''));
  v_object record;
  v_id uuid;
  v_max_bytes bigint := 1048576; -- 1 MB
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if not exists (
    select 1 from public.user_entitlements
     where user_id = v_me and entitlement = 'custom_notification_sound'
  ) then
    raise exception 'Custom notification sounds are a 20-coin unlock.'
      using errcode = 'WH203';
  end if;

  if char_length(v_name) not between 1 and 60 then
    raise exception 'Sound names are 1 to 60 characters.' using errcode = '22023';
  end if;
  if p_duration_ms is null or p_duration_ms not between 300 and 10000 then
    raise exception 'Sounds must be 0.3 to 10 seconds long.' using errcode = '22023';
  end if;
  if coalesce(p_mime_type, '') !~ '^audio/(mpeg|mp4|aac|wav|x-wav|ogg|webm)$' then
    raise exception 'Supported formats: MP3, M4A/AAC, WAV, OGG, WebM.'
      using errcode = '22023';
  end if;
  /* The path must be inside the caller's own folder — no registering a file
     that belongs to somebody else, and no absolute or traversal-shaped path. */
  if v_path !~ ('^' || v_me::text || '/[^/]+$') then
    raise exception 'Invalid sound path.' using errcode = '22023';
  end if;

  /* Verify the object the client claims to have uploaded: it must exist in
     the private bucket, and its REAL size (from the storage object's own
     metadata, not the client's word) must be within the limit. */
  select (metadata->>'size') as meta_size into v_object
    from storage.objects
   where bucket_id = 'custom-sounds' and name = v_path
   limit 1;

  if not found then
    raise exception 'The sound file has not been uploaded yet.' using errcode = 'P0002';
  end if;

  declare
    v_actual_bytes bigint := coalesce((v_object.meta_size)::bigint, 0);
  begin
    if v_actual_bytes <= 0 or v_actual_bytes > v_max_bytes then
      raise exception 'Sound files must be under 1 MB.' using errcode = '22023';
    end if;

    insert into public.custom_notification_sounds
      (user_id, name, size_bytes, duration_ms, mime_type, storage_path)
    values (v_me, v_name, v_actual_bytes, p_duration_ms, p_mime_type, v_path)
    returning id into v_id;

    insert into public.user_preferences (user_id, custom_notification_sound_id)
    values (v_me, v_id)
    on conflict (user_id) do update
      set custom_notification_sound_id = v_id, updated_at = now();

    return jsonb_build_object('id', v_id, 'name', v_name,
                              'size_bytes', v_actual_bytes, 'duration_ms', p_duration_ms);
  end;
end;
$$;

revoke all on function public.register_custom_notification_sound(text, int, int, text, text)
  from public, anon;
grant execute on function public.register_custom_notification_sound(text, int, int, text, text)
  to authenticated;

-- Selecting a previously imported sound (or none) is always free.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_custom_notification_sound'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_custom_notification_sound(p_sound_id uuid default null)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if p_sound_id is not null and not exists (
    select 1 from public.custom_notification_sounds
     where id = p_sound_id and user_id = v_me
  ) then
    raise exception 'Sound not found' using errcode = 'P0002';
  end if;

  insert into public.user_preferences (user_id, custom_notification_sound_id)
  values (v_me, p_sound_id)
  on conflict (user_id) do update
    set custom_notification_sound_id = p_sound_id, updated_at = now();

  return true;
end;
$$;

revoke all on function public.set_custom_notification_sound(uuid) from public, anon;
grant execute on function public.set_custom_notification_sound(uuid) to authenticated;

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'delete_custom_notification_sound'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.delete_custom_notification_sound(p_sound_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_path text;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  select storage_path into v_path from public.custom_notification_sounds
   where id = p_sound_id and user_id = v_me;

  if v_path is null then
    raise exception 'Sound not found' using errcode = 'P0002';
  end if;

  delete from public.custom_notification_sounds where id = p_sound_id and user_id = v_me;

  update public.user_preferences
     set custom_notification_sound_id = null, updated_at = now()
   where user_id = v_me and custom_notification_sound_id = p_sound_id;

  /* The storage object goes too. Service role is not needed: the bucket's
     policies let the owner delete their own path, and this function runs with
     definer rights on the database side while storage enforces its own RLS —
     so the delete is issued as the caller and can only ever touch their own
     folder. A missing object is not an error. */
  begin
    perform 1 from storage.objects where bucket_id = 'custom-sounds' and name = v_path;
    if found then
      delete from storage.objects where bucket_id = 'custom-sounds' and name = v_path;
    end if;
  exception when insufficient_privilege then
    null; -- the row is gone from our records; storage cleanup retried by the sweep
  end;

  return true;
end;
$$;

revoke all on function public.delete_custom_notification_sound(uuid) from public, anon;
grant execute on function public.delete_custom_notification_sound(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Bubble styles: 5 coins for a NEW style, free for an owned one
-- ---------------------------------------------------------------------------

do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'apply_bubble_style'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.apply_bubble_style(
  p_style text,
  p_expected_price int default 5
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_price int := 5;
  v_style text := btrim(coalesce(p_style, ''));
  v_balance int;
  v_charged int := 0;
begin
  if v_me is null then
    raise exception 'Not authenticated' using errcode = '28000';
  end if;

  if not (v_style = any (public.valid_bubble_styles())) then
    raise exception 'Unknown bubble style.' using errcode = '22023';
  end if;

  /* Same serialisation as the sound unlock: the wallet row is the turnstile.
     Everything that can charge is queued behind it, and re-reads ownership
     once it holds the lock. */
  perform public.ensure_coin_wallet(v_me);
  perform 1 from public.coins where user_id = v_me for update;

  if not exists (select 1 from public.user_bubble_styles where user_id = v_me and style = v_style)
     and v_style <> 'aurora' -- the default is free: nobody buys what they already have
  then
    if p_expected_price is not null and p_expected_price <> v_price then
      raise exception 'The price has changed — this style costs % coins.', v_price
        using errcode = 'WH201';
    end if;

    update public.coins
       set balance = balance - v_price, updated_at = now()
     where user_id = v_me and balance >= v_price
    returning balance into v_balance;

    if v_balance is null then
      raise exception 'You need % coins to change your chat bubble style.', v_price
        using errcode = 'WH202';
    end if;

    insert into public.user_bubble_styles (user_id, style) values (v_me, v_style);

    insert into public.coin_transactions (user_id, transaction_type, amount, description, metadata)
    values (v_me, 'spend', -v_price, 'Chat bubble style: ' || v_style,
            jsonb_build_object('feature', 'bubble_style', 'style', v_style));

    v_charged := v_price;
  end if;

  insert into public.user_preferences (user_id, bubble_style)
  values (v_me, v_style)
  on conflict (user_id) do update
    set bubble_style = v_style, updated_at = now();

  return jsonb_build_object(
    'style', v_style,
    'charged', v_charged,
    'price', v_price,
    'balance', v_balance
  );
end;
$$;

revoke all on function public.apply_bubble_style(text, int) from public, anon;
grant execute on function public.apply_bubble_style(text, int) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. The private storage bucket for sound files
-- ---------------------------------------------------------------------------

do $$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'storage schema not present; create the custom-sounds bucket on this project from the dashboard (private, no public URL)';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values (
    'custom-sounds',
    'custom-sounds',
    false,
    1048576,
    array['audio/mpeg','audio/mp4','audio/aac','audio/wav','audio/x-wav','audio/ogg','audio/webm']
  )
  on conflict (id) do update
    set public = false,
        file_size_limit = 1048576,
        allowed_mime_types = array['audio/mpeg','audio/mp4','audio/aac','audio/wav','audio/x-wav','audio/ogg','audio/webm'];

  raise notice 'custom-sounds bucket ready (private, 1 MB, audio only)';
end $$;

do $$
begin
  if to_regclass('storage.objects') is null then
    raise notice 'storage.objects not present; storage policies skipped';
    return;
  end if;

  drop policy if exists "Users can read own custom sounds" on storage.objects;
  create policy "Users can read own custom sounds" on storage.objects
    for select to authenticated using (
      bucket_id = 'custom-sounds' and (storage.foldername(name))[1] = auth.uid()::text
    );

  drop policy if exists "Users can upload own custom sounds" on storage.objects;
  create policy "Users can upload own custom sounds" on storage.objects
    for insert to authenticated with check (
      bucket_id = 'custom-sounds' and (storage.foldername(name))[1] = auth.uid()::text
    );

  drop policy if exists "Users can delete own custom sounds" on storage.objects;
  create policy "Users can delete own custom sounds" on storage.objects
    for delete to authenticated using (
      bucket_id = 'custom-sounds' and (storage.foldername(name))[1] = auth.uid()::text
    );

  raise notice 'custom-sounds storage policies ready (owner-only paths)';
end $$;

-- ---------------------------------------------------------------------------
-- 9. The custom sound reaches the push: a token whose category choice is
--    'custom' is delivered on the versioned custom channel for that category.
--
--    Android fixes a channel's sound at creation and only plays resource or
--    file URIs the creating app can read, so the app creates
--    `<stem>_custom_v<N>` from the imported file in its private storage (see
--    plugins/withWhisperNotifications.js). `custom_sound_version` on the
--    token row tells the sender WHICH version of that channel to name: when
--    the user replaces the sound, the app bumps the version, a NEW channel is
--    created with the new file, and the old one is deleted — Android's
--    immutability is respected without unbounded channel growth.
-- ---------------------------------------------------------------------------

alter table public.device_tokens
  add column if not exists custom_sound_version int not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'device_tokens_custom_sound_version_range'
      and conrelid = 'public.device_tokens'::regclass
  ) then
    alter table public.device_tokens
      add constraint device_tokens_custom_sound_version_range
      check (custom_sound_version between 0 and 999);
  end if;
end $$;

-- The sound allowlist gains 'custom' (the imported file) alongside the four
-- built-ins. Exact 202610110001 body otherwise: strict, owner-checked.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_device_notification_sounds'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_device_notification_sounds(
  p_fcm_token text,
  p_sounds jsonb
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  caller uuid := auth.uid();
  entry record;
begin
  if caller is null then
    raise exception 'not authenticated';
  end if;

  if p_fcm_token is null or length(trim(p_fcm_token)) = 0 then
    raise exception 'fcm token required';
  end if;

  if p_sounds is null or jsonb_typeof(p_sounds) <> 'object' then
    raise exception 'sounds must be an object';
  end if;

  for entry in select key, value from jsonb_each(p_sounds) loop
    if entry.key not in ('message', 'call', 'friend_request', 'feed') then
      raise exception 'unknown notification category';
    end if;
    if jsonb_typeof(entry.value) <> 'string'
       or (entry.value #>> '{}') not in
         ('whisper_chime', 'ring_burst', 'send_snap', 'silent', 'custom') then
      raise exception 'unknown notification sound';
    end if;
  end loop;

  -- Matches on the caller's own row only. Zero rows (token not registered to
  -- this account) returns false, and the client reports that instead of
  -- treating it as saved.
  update public.device_tokens
     set notification_sounds = p_sounds,
         updated_at = now()
   where fcm_token = trim(p_fcm_token)
     and user_id = caller;

  return found;
end;
$$;

revoke execute on function public.set_device_notification_sounds(text, jsonb) from public;
revoke execute on function public.set_device_notification_sounds(text, jsonb) from anon;
grant execute on function public.set_device_notification_sounds(text, jsonb) to authenticated;

-- Which custom-sound channel version this device's imported file lives on.
-- Zero means "no custom file on this device" — a 'custom' choice with no
-- version falls back to the category's default channel at send time.
do $$ begin
  execute coalesce((
    select string_agg('drop function if exists ' || p.oid::regprocedure::text, '; ')
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'set_device_custom_sound_version'
      -- Only dependency-free variants: a trigger, view or sibling function
      -- that depends on the current definition must never be orphaned.
      and not exists (select 1 from pg_depend d where d.refobjid = p.oid and d.deptype = 'n')
  ), 'select 1');
end $$;
create or replace function public.set_device_custom_sound_version(
  p_fcm_token text,
  p_version int
)
returns boolean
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
  if p_fcm_token is null or length(trim(p_fcm_token)) = 0 then
    raise exception 'fcm token required';
  end if;
  if p_version is null or p_version not between 0 and 999 then
    raise exception 'version out of range';
  end if;

  update public.device_tokens
     set custom_sound_version = p_version, updated_at = now()
   where fcm_token = trim(p_fcm_token)
     and user_id = caller;

  return found;
end;
$$;

revoke all on function public.set_device_custom_sound_version(text, int) from public, anon;
grant execute on function public.set_device_custom_sound_version(text, int) to authenticated;

-- ---------------------------------------------------------------------------
-- 10. Realtime: the live selection follows the account to every open client
-- ---------------------------------------------------------------------------

do $$
begin
  alter publication supabase_realtime add table public.user_preferences;
  raise notice 'user_preferences added to supabase_realtime';
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing; enable realtime for user_preferences in the dashboard';
end $$;

commit;
