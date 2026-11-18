import { readFileSync } from "node:fs";

export const MEMBERSHIP_MIGRATIONS = [
  "202611020001_membership_entitlements.sql",
  "202611020002_membership_feature_gates.sql",
  "202611020003_membership_verification.sql",
  "202611020004_membership_admin.sql",
  "202611030001_hint_cost_and_verification_guard.sql",
  "202611050001_blue_premium_verification.sql",
  /* The 2026-11-18 contract: daily new-chat allowance, membership-sized feed
     limits, calls as a membership benefit, and verified-only inboxes. */
  "202611180002_daily_chat_allowance_feed_limits_and_calls.sql",
  "202611180003_verified_only_dms.sql",
];
export const migrationSql = () => MEMBERSHIP_MIGRATIONS.map(name => readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8")).join("\n");
export const ids = {
  alice: "11111111-1111-4111-8111-111111111111",
  bob: "22222222-2222-4222-8222-222222222222",
  carol: "33333333-3333-4333-8333-333333333333",
  admin: "44444444-4444-4444-8444-444444444444",
  chat: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
  whisper: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
};

/** Minimal contract fixture for the real PostgreSQL tests. It models the
 * deployed objects these migrations extend, not a replacement production schema.
 * All money, access and approval decisions still execute the actual migrations. */
export const fixtureSql = `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
grant anon,authenticated,service_role to postgres;
create schema auth;
grant usage on schema public,auth to anon,authenticated,service_role;
create function auth.uid() returns uuid language sql stable as $$
 select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid $$;
create function auth.role() returns text language sql stable as $$
 select coalesce(current_setting('request.jwt.claims',true)::jsonb->>'role','postgres') $$;
grant execute on function auth.uid(),auth.role() to anon,authenticated,service_role;
create table auth.users(id uuid primary key,created_at timestamptz not null default now()-interval '1 year');
grant all on auth.users to service_role;
create table public.profiles(id uuid primary key references auth.users(id),username text,display_name text,avatar_url text,
 created_at timestamptz default now(),is_verified boolean not null default false,verification_expires_at timestamptz,
 verification_auto_renew boolean not null default false,notify_calls boolean default true,push_notifications boolean default true);
alter table public.profiles enable row level security;
create policy profile_read on public.profiles for select using(true);
create policy profile_edit on public.profiles for update using(id=auth.uid());
grant select on public.profiles to anon,authenticated;
grant update(display_name) on public.profiles to authenticated;
grant all on public.profiles to service_role;
create table public.coins(user_id uuid primary key references auth.users(id),balance integer not null default 0 check(balance>=0),updated_at timestamptz default now());
create table public.coin_transactions(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id),transaction_type text not null,
 amount integer not null,description text not null,metadata jsonb default '{}',reference text,created_at timestamptz default now());
create table public.conversations(id uuid primary key default gen_random_uuid(),user_a uuid references auth.users(id),user_b uuid references auth.users(id),
 last_message_at timestamptz,last_message_sender_id uuid,unique(user_a,user_b));
create table public.chat_unlocks(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id),conversation_id uuid references public.conversations(id),
 created_at timestamptz default now(),unique(user_id,conversation_id));
create table public.direct_messages(id uuid primary key default gen_random_uuid(),conversation_id uuid references public.conversations(id),sender_id uuid references auth.users(id),
 content text,media_url text,media_kind text,image_path text,audio_path text,audio_duration_ms integer,audio_waveform jsonb,audio_mime text,
 is_view_once boolean default false,reply_to_id uuid,client_id text,created_at timestamptz default now());
create unique index direct_messages_client_id on public.direct_messages(conversation_id,client_id) where client_id is not null;
alter table public.direct_messages enable row level security;
create policy dm_read on public.direct_messages for select using(sender_id=auth.uid() or exists(select 1 from public.conversations c where c.id=conversation_id and auth.uid() in(c.user_a,c.user_b)));
grant select,insert on public.direct_messages to authenticated;
grant all on public.direct_messages to service_role;
create table public.messages(id uuid primary key default gen_random_uuid(),recipient_id uuid references auth.users(id),message text,created_at timestamptz default now());
create table public.anonymous_sender_reveals(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id),message_id uuid references public.messages(id),
 created_at timestamptz default now(),unique(user_id,message_id));
create table public.anonymous_hint_metadata(message_id uuid primary key references public.messages(id),country text,region text,device text,browser text,location_source text,device_source text);
create table public.blocked_users(user_id uuid,blocked_user_id uuid,primary key(user_id,blocked_user_id));
create table public.friends(user_id uuid,friend_id uuid,primary key(user_id,friend_id));
create table public.friend_requests(id uuid primary key default gen_random_uuid(),sender_id uuid references auth.users(id),receiver_id uuid references auth.users(id),status text default 'pending');
create table public.user_bans(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id),active boolean default true,duration text default 'permanent',expires_at timestamptz,created_at timestamptz default now());
create table public.public_moderation_strikes(user_id uuid primary key,strikes integer default 0);
create table public.moderation_events(id uuid primary key default gen_random_uuid(),content_id uuid,content_type text not null,
 user_id uuid references auth.users(id),action text not null,category text,confidence real,reason text,created_at timestamptz not null default now());
create table public.public_moderation_attempts(user_id uuid not null references auth.users(id),attempt_hash text not null,
 created_at timestamptz not null default now(),primary key(user_id,attempt_hash));
alter table public.moderation_events enable row level security;
alter table public.public_moderation_attempts enable row level security;
create table public.public_feed_posts(id uuid primary key default gen_random_uuid(),author_id uuid references auth.users(id),body text not null,
 image_path text,image_preview text,hidden boolean default false,featured boolean default false,parent_post_id uuid,created_at timestamptz default now(),expires_at timestamptz default now()+interval '7 days');
create table public.public_feed_post_photos(post_id uuid references public.public_feed_posts(id) on delete cascade,image_index smallint not null check(image_index between 1 and 3),
 image_path text not null,image_preview text not null,created_at timestamptz default now(),primary key(post_id,image_index));
create table public.public_feed_reports(post_id uuid references public.public_feed_posts(id),reporter_id uuid,primary key(post_id,reporter_id));
create table public.call_logs(id uuid primary key default gen_random_uuid(),call_id uuid unique,conversation_id uuid references public.conversations(id),
 caller_id uuid references auth.users(id),callee_id uuid references auth.users(id),status text default 'ringing',started_at timestamptz default now(),answered_at timestamptz,ended_at timestamptz,missed boolean default false);
create table public.conversation_chat_days(conversation_id uuid references public.conversations(id),chat_day date not null,user_a_messaged boolean default false,user_b_messaged boolean default false,mutual boolean default false,primary key(conversation_id,chat_day));
create table public.conversation_call_unlocks(conversation_id uuid primary key references public.conversations(id),unlocked_at timestamptz default now());
create function public.conversation_active_mutual_run(c uuid) returns integer language sql stable as $$ select 0 $$;
create table public.notifications(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id),type text,title text,body text,source_id uuid,metadata jsonb default '{}',is_read boolean default false,created_at timestamptz default now());
create unique index notifications_user_type_source_uniq on public.notifications(user_id,type,source_id) where source_id is not null;
create table public.admin_audit_logs(id bigint generated always as identity primary key,admin_user_id uuid,action text,target_user_id uuid,metadata jsonb default '{}',created_at timestamptz default now());
create table public.verification_applications(id uuid primary key default gen_random_uuid(),user_id uuid references auth.users(id),status text default 'pending',amount_paid integer not null,
 auto_renew boolean default false,submitted_at timestamptz default now(),reviewed_at timestamptz,reviewed_by uuid,rejection_reason text,activated_at timestamptz,expires_at timestamptz,created_at timestamptz default now(),updated_at timestamptz default now());
create unique index verification_one_pending on public.verification_applications(user_id) where status='pending';
alter table public.verification_applications enable row level security;
create policy own_applications on public.verification_applications for select using(user_id=auth.uid());
grant select on public.verification_applications to authenticated;
grant all on public.verification_applications to service_role;
alter table public.coins enable row level security;
alter table public.coin_transactions enable row level security;
alter table public.chat_unlocks enable row level security;
alter table public.anonymous_sender_reveals enable row level security;
create policy own_coins on public.coins for select using(user_id=auth.uid());
create policy own_ledger on public.coin_transactions for select using(user_id=auth.uid());
create policy own_unlocks on public.chat_unlocks for select using(user_id=auth.uid());
create policy own_reveals on public.anonymous_sender_reveals for select using(user_id=auth.uid());
grant select on public.coins,public.coin_transactions,public.chat_unlocks,public.anonymous_sender_reveals to authenticated;
grant insert on public.messages to authenticated;
grant all on public.coins,public.coin_transactions,public.chat_unlocks,public.anonymous_sender_reveals,public.conversations,public.messages,public.anonymous_hint_metadata,public.call_logs,public.notifications,public.admin_audit_logs,public.public_feed_posts,public.public_feed_post_photos,public.user_bans,public.public_moderation_strikes to service_role;
create function public.ensure_coin_wallet(target_user uuid) returns void language plpgsql security definer set search_path='' as $$
begin insert into public.coins(user_id) values(target_user) on conflict do nothing; end $$;
create function public.user_is_banned(target uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.user_bans where user_id=target and active and (duration='permanent' or expires_at>now())) $$;
create function public.is_conversation_participant(c uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.conversations where id=c and auth.uid() in(user_a,user_b)) $$;
create function public.can_send_direct_message(c uuid,u uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.conversations x where x.id=c and u in(x.user_a,x.user_b)
 and exists(select 1 from public.chat_unlocks q where q.user_id=u and q.conversation_id=c) and not public.user_is_banned(u)
 and not exists(select 1 from public.blocked_users b where (b.user_id=x.user_a and b.blocked_user_id=x.user_b) or (b.user_id=x.user_b and b.blocked_user_id=x.user_a))) $$;
create function public.cloudinary_asset_owned_by(url text,owner uuid) returns boolean language sql immutable as $$
 select url is null or position('/'||owner::text||'/' in url)>0 $$;
/* Parameter name matches the deployed definition, so the 2026-11-18
   migration can retire it with CREATE OR REPLACE (Postgres refuses a rename). */
create function public.conversation_calls_unlocked(p_conversation_id uuid) returns boolean language sql stable as $$ select exists(select 1 from public.conversation_call_unlocks u where u.conversation_id=p_conversation_id) $$;
create function public.post_to_edge_function(name text,payload jsonb) returns void language sql as $$ select $$;
grant execute on function public.ensure_coin_wallet(uuid),public.user_is_banned(uuid),public.is_conversation_participant(uuid),public.can_send_direct_message(uuid,uuid),public.cloudinary_asset_owned_by(text,uuid),public.conversation_calls_unlocked(uuid),public.conversation_active_mutual_run(uuid) to authenticated,service_role;
alter table public.conversations enable row level security;
create policy own_conversations on public.conversations for select using(auth.uid() in (user_a,user_b));
grant select on public.conversations to authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant insert,update on public.public_feed_posts,public.public_feed_post_photos,public.friends,public.friend_requests,public.profiles to authenticated;
grant select on public.friends,public.friend_requests,public.public_feed_reports to authenticated;
insert into auth.users(id) values ('${ids.alice}'),('${ids.bob}'),('${ids.carol}'),('${ids.admin}');
insert into public.profiles(id,username,display_name) values ('${ids.alice}','alice','Alice'),('${ids.bob}','bob','Bob'),('${ids.carol}','carol','Carol'),('${ids.admin}','admin','Admin');
insert into public.coins(user_id,balance) values ('${ids.alice}',10000),('${ids.bob}',1000),('${ids.carol}',0);
insert into public.conversations(id,user_a,user_b) values ('${ids.chat}','${ids.alice}','${ids.bob}');
insert into public.messages(id,recipient_id,message) values ('${ids.whisper}','${ids.alice}','A genuine anonymous whisper');
insert into public.anonymous_hint_metadata(message_id,country,device) values ('${ids.whisper}','Nigeria','Android');
`;

export async function asUser(client, id, fn, role = "authenticated") {
  await client.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ sub: id, role })]);
  await client.query(`set role ${role}`);
  try { return await fn(); } finally { await client.query("reset role"); }
}
export async function rpc(client, id, name, args = [], role = "authenticated") {
  return asUser(client, id, async () => {
    const placeholders = args.map((_, i) => `$${i + 1}`);
    const result = await client.query(`select public.${name}(${placeholders.join(",")}) as value`, args);
    return result.rows[0].value;
  }, role);
}
