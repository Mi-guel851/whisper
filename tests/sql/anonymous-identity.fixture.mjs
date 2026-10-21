import { readFileSync } from "node:fs";

const original = readFileSync(new URL("../../supabase/migrations/202608210001_unique_identities.sql", import.meta.url), "utf8");
export const nameFunction = original.slice(original.indexOf("create or replace function public.whisper_anon_name_for(n bigint)"), original.indexOf("comment on function public.whisper_anon_name_for(bigint)"));
export const A = "11111111-1111-1111-1111-111111111111";
export const B = "22222222-2222-2222-2222-222222222222";
export const C = "33333333-3333-3333-3333-333333333333";
export const D = "44444444-4444-4444-4444-444444444444";
export const E = "55555555-5555-4555-8555-555555555555";
export const F = "66666666-6666-4666-8666-666666666666";
export const CHAT = "abcdef01-1234-4234-8234-abcdef012345";
export const OTHER_CHAT = "abcdef02-1234-4234-8234-abcdef012345";
export const MSG = "f1111111-1111-4111-8111-111111111111";
export const OLD = "f2222222-2222-4222-8222-222222222222";
export const EMPTY = "f3333333-3333-4333-8333-333333333333";

export const fixtureSql = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant anon, authenticated, service_role to postgres;
  grant usage on schema public to anon, authenticated, service_role;
  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid $$;
  create function auth.role() returns text language sql stable as $$
    select current_setting('request.jwt.claims', true)::jsonb ->> 'role' $$;
  grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;
  create table auth.users(id uuid primary key);
  create table public.profiles (
    id uuid primary key references auth.users(id), username text,
    anon_name text, display_name text, recovery_phrase_hash text,
    phone_number text, dial_code text, country text, country_code text,
    fcm_token text, email text, profile_completed boolean default false,
    avatar_url text, bio text, created_at timestamptz default now()
  );
  alter table public.profiles enable row level security;
  create policy profile_read on public.profiles for select using (true);
  create policy profile_write on public.profiles for insert with check (id = auth.uid());
  create policy profile_edit on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());
  grant select, insert, update on public.profiles to anon, authenticated, service_role;
  -- Reproduce older explicit column grants; REVOKE ON TABLE does not undo them.
  grant select (display_name, phone_number) on public.profiles to anon, authenticated;
  grant update (display_name, anon_name, recovery_phrase_hash),
    insert (display_name, recovery_phrase_hash) on public.profiles to authenticated;
  create unique index profiles_anon_name_unique on public.profiles(anon_name) where anon_name is not null;
  create sequence public.anon_name_serial;

  create table public.conversations(id uuid primary key, user_a uuid, user_b uuid);
  alter table public.conversations enable row level security;
  create policy conversation_read on public.conversations for select using (auth.uid() in (user_a,user_b));
  grant select on public.conversations to authenticated;

  create table public.messages (
    id uuid primary key default gen_random_uuid(), recipient_id uuid not null,
    message text, image_url text, created_at timestamptz default now(), is_read boolean default false,
    sender_country text, sender_state text, sender_city text, sender_device text,
    sender_username text, sender_email_name text, sender_user_id uuid
  );
  alter table public.messages enable row level security;
  create policy recipient_read on public.messages for select using (recipient_id = auth.uid());
  create policy message_write on public.messages for insert with check (true);
  create policy recipient_update on public.messages for update using (recipient_id = auth.uid());
  grant select, insert, update on public.messages to anon, authenticated;
  grant select (sender_country, sender_user_id), update (sender_country)
    on public.messages to anon, authenticated;

  create table public.coins(user_id uuid primary key references auth.users(id), balance integer not null default 0 check(balance >= 0), updated_at timestamptz default now());
  create table public.coin_transactions(id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), transaction_type text, amount integer, description text, metadata jsonb);
  create table public.anonymous_sender_reveals(user_id uuid references auth.users(id), message_id uuid references public.messages(id), primary key(user_id,message_id));
  alter table public.anonymous_sender_reveals enable row level security;
  create policy reveal_read on public.anonymous_sender_reveals for select using(user_id = auth.uid());
  grant select on public.anonymous_sender_reveals to authenticated;
  create function public.ensure_coin_wallet(target_user uuid) returns void language plpgsql security definer as $$
  begin insert into public.coins(user_id) values(target_user) on conflict do nothing; end $$;
  grant execute on function public.ensure_coin_wallet(uuid) to authenticated;
  -- Exercise all three logical-replication projections, including an old
  -- snapshot column that must NOT become legible when the feed grants change.
  create table public.public_feed_posts (
    id uuid primary key, author_display_name text, image_path text, body text
  );
  grant select on public.public_feed_posts to anon, authenticated;
  grant select (author_display_name, image_path) on public.public_feed_posts to anon, authenticated;
  grant select, insert, update on public.public_feed_posts to service_role;
  insert into public.public_feed_posts(id,author_display_name,image_path,body)
    values('baaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','Alice L','private/photo.jpg','hello');
  create publication supabase_realtime for table public.profiles,
    public.messages, public.public_feed_posts;
  insert into auth.users(id) values ('${A}'),('${B}'),('${C}'),('${D}'),('${E}'),('${F}');
  insert into public.profiles(id,username,display_name,anon_name,created_at) values
    ('${A}','alice','Alice L','DarkWolf.4821',now()-interval '4 hours'),
    ('${B}','bob','Bob Q',' darkwolf.4821 ',now()-interval '3 hours'),
    ('${C}','carol','Carol R',null,now()-interval '2 hours'),
    ('${D}','dave','Dave T','bad name',now()-interval '1 hours'),
    ('${F}','stranger','Stranger',null,now());
  update public.profiles set phone_number = '+2345550000001', dial_code = '+234',
    country = 'Nigeria', country_code = 'NG', fcm_token = 'private-token',
    email = 'alice-private@example.test' where id = '${A}';
  insert into public.conversations(id,user_a,user_b) values
    ('${CHAT}','${A}','${B}'),('${OTHER_CHAT}','${C}','${D}');
  insert into public.coins(user_id,balance) values('${A}', 100),('${B}', 100);
`;
