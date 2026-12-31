import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const migration = read("supabase/migrations/202612310007_whisper_official_account.sql");
const docs = read("docs/whisper-official-account.md");

// --- No hardcoded identity anywhere in the claim path ---------------------
// The official account is a plain regular account: the migration must not
// write a display name, picture or bio, and neither file may carry a
// baked-in brand image reference. The handle 'whisper' is the one literal
// allowed, and it is a username, not an identity.
for (const [name, text] of [["migration", migration], ["docs", docs]]) {
  assert.ok(!/ghost/i.test(text), `${name}: no ghost branding`);
  assert.ok(!/logo/i.test(text), `${name}: no baked-in brand image`);
  assert.ok(!/https?:\/\/\S+\.(png|jpe?g|webp|svg|gif)/i.test(text),
    `${name}: no hardcoded image URL`);
}
assert.ok(!/display_name|avatar_url/.test(migration),
  "migration never references display-name/picture columns");
const claim = migration.slice(
  migration.indexOf("create or replace function public.claim_whisper_official"),
  migration.indexOf("create or replace function public.revoke_whisper_official"),
);
assert.ok(claim.length > 0, "claim function present");
const claimCode = claim.replace(/^\s*--.*$/gm, "");
assert.ok(!/\bbio\b/.test(claimCode), "claim never writes bio");
assert.match(claim, /update public\.profiles set username = 'whisper'/,
  "claim writes the handle and only the handle");
assert.equal((claim.match(/update public\.profiles/g) ?? []).length, 1,
  "claim updates profiles exactly once (the username)");

// --- Claim registry --------------------------------------------------------
assert.match(migration, /create table if not exists public\.official_accounts/);
assert.match(migration, /user_id uuid primary key references auth\.users\(id\) on delete cascade/);
assert.match(migration, /official_accounts_singleton[\s\S]*?\(\(true\)\)/,
  "singleton enforced by schema");
assert.match(migration, /alter table public\.official_accounts enable row level security/);
assert.match(migration, /revoke all on table public\.official_accounts from public, anon, authenticated/);
assert.ok(!/create policy[^;]*official_accounts/i.test(migration),
  "no client policies on the claim registry");

// --- Official badge tier ---------------------------------------------------
assert.match(migration, /pg_get_constraintdef\(con\.oid\) ilike '%badge_type%'/,
  "badge CHECK discovered by definition, not assumed name");
assert.match(migration, /check \(badge_type in \('blue', 'white', 'legacy_blue', 'official'\)\)/);
const badgeValid = migration.slice(
  migration.indexOf("create or replace function public.verification_badge_valid"),
  migration.indexOf("create or replace function public.membership_badge_type"),
);
assert.match(badgeValid, /p_type = 'official'[\s\S]*?exists \(select 1 from public\.official_accounts/,
  "official validity requires the claim row");
assert.match(badgeValid, /not public\.user_is_banned\(p_user\)/,
  "official validity requires not banned");
assert.ok(!/membership_tier\(p_user\)[^\n]*official|official[^\n]*membership_tier/.test(badgeValid),
  "official validity does not consult membership tier");
// Blue/white/legacy predicates survive verbatim from 202611050001.
assert.match(badgeValid, /blue_badge_subscription\(p_user\) is not null/);
assert.match(badgeValid, /p_type = 'white' and b\.expires_at > now\(\)/);

const badgeType = migration.slice(
  migration.indexOf("create or replace function public.membership_badge_type"),
  migration.indexOf("create or replace function public.profile_badge_by_username"),
);
assert.ok(
  badgeType.indexOf("'official'") < badgeType.indexOf("'white'"),
  "official outranks white in membership_badge_type",
);
assert.match(migration,
  /membership_badge_type\(p\.id\) in \('official', 'white'\)/,
  "profile/author badge readers return official verbatim, never collapsed to blue");

// --- Reserved-name exemption is claim-keyed and narrow ---------------------
const validator = migration.slice(
  migration.indexOf("create or replace function public.whisper_validate_profile_username"),
  migration.indexOf("create or replace function public.claim_whisper_official"),
);
assert.match(validator, /lower\(btrim\(new\.username\)\) = 'whisper'\s*\n\s*and exists \(select 1 from public\.official_accounts o where o\.user_id = new\.id\)/,
  "exemption requires the claim row, not the username string");
assert.match(validator, /whisper_username_is_reserved\(new\.username\) and not v_official_whisper/,
  "reserved list still enforced for everyone else");
assert.match(validator, /from public\.username_reserved/,
  "tombstone check preserved");
assert.match(validator, /\^\[a-z0-9_\.\]\{3,24\}\$/,
  "format rule preserved");
assert.match(validator, /security definer/,
  "validator can read the no-client-access tables it checks");

// --- Claim / revoke / probe ------------------------------------------------
assert.match(claim, /already claimed by a different account/,
  "claim refuses a second official account");
assert.match(claim, /held by another profile/,
  "claim refuses to steal the handle");
assert.match(claim, /has no profile yet/, "claim validates the profile exists");
assert.match(claim, /No auth user with id/, "claim validates the auth user exists");
assert.match(claim, /'infinity'::timestamptz/, "official badge expiry is infinity");
assert.match(claim, /official_granted/, "claim records a badge event");
assert.match(claim, /membership_sync_badge\(p_user\)/, "claim syncs is_verified");
assert.match(migration,
  /revoke all on function public\.claim_whisper_official\(uuid\)\s*\n\s*from public, anon, authenticated/);
assert.match(migration, /grant execute on function public\.claim_whisper_official\(uuid\) to service_role/);
assert.match(migration, /create or replace function public\.revoke_whisper_official/);
assert.match(migration, /official_revoked/, "revoke records a badge event");
assert.match(migration, /create or replace function public\.official_account\(\)/);
assert.match(migration,
  /grant execute on function public\.official_account\(\)\s*\n\s*to anon, authenticated, service_role/);

// --- Creator Console and announcements are untouched -----------------------
assert.ok(!/alter table public\.public_feed_posts/.test(migration),
  "author_role machinery untouched");
assert.ok(!/alter table public\.announcements|insert into public\.announcements/.test(migration),
  "admin announcements untouched");
assert.ok(!/whisper_creator_emails/.test(migration.replace(/^--.*$/gm, "")),
  "creator allowlist untouched outside comments");

// --- Like notifications ----------------------------------------------------
assert.match(migration, /alter table public\.profiles add column if not exists notify_likes boolean/);
assert.match(migration, /grant select \(notify_likes\) on table public\.profiles to authenticated/);
assert.match(migration, /grant update \(notify_likes\) on table public\.profiles to authenticated/);
assert.match(migration, /pg_get_constraintdef\(con\.oid\) ilike '%friend_request%'/,
  "notification type CHECK discovered by definition, not assumed name");
assert.match(migration,
  /'friend_request', 'friend_request_accepted'/,
  "friend-accept type preserved in the CHECK (202612020001 writes it)");
assert.match(migration,
  /'call', 'verification', 'like', 'repost', 'quote',\s*'mention'\)/,
  "notification types widened with 'like' + ringing types, existing set preserved");

const likeTrigger = migration.slice(
  migration.indexOf("create or replace function public.notify_feed_like"),
  migration.indexOf("create or replace function public.purge_feed_like_notification"),
).replace(/^\s*--.*$/gm, "");
assert.match(likeTrigger, /v_author = new\.user_id/, "self-likes never notify");
assert.match(likeTrigger, /from public\.blocked_users/, "blocks in either direction skip");
assert.match(likeTrigger, /user_is_banned\(new\.user_id\)/, "banned liker skips");
assert.match(likeTrigger, /user_is_banned\(v_author\)/, "banned author skips");
assert.match(likeTrigger, /notify_likes is not distinct from false/,
  "notify_likes opt-out respected (null = opted in)");
assert.ok(!/push_notifications/.test(likeTrigger),
  "row is not gated on push_notifications; push layer decides delivery");
assert.match(likeTrigger, /md5\(new\.post_id::text \|\| ':' \|\| new\.user_id::text\)::uuid/,
  "deterministic per-liker source id");
assert.match(likeTrigger, /'Someone liked your whisper'/, "anonymous-style copy");
assert.ok(!/'author_id'/.test(likeTrigger),
  "liker id never in recipient metadata");
assert.match(likeTrigger, /'type', 'feed'/, "metadata routes through feed push path");
assert.match(likeTrigger, /'route', '\/public-feed\?post=' \|\| new\.post_id::text/);
assert.match(likeTrigger, /'postId', new\.post_id::text/);
assert.match(likeTrigger, /on conflict do nothing/, "dedupe index honoured");
assert.match(likeTrigger, /exception when others then\s*\n\s*null;/,
  "notification failure can never roll back the like");
assert.match(likeTrigger, /interval '1 hour'/, "relike cooldown enforced");
assert.match(migration, /after insert on public\.public_feed_likes/);
assert.match(migration, /after delete on public\.public_feed_likes/);
const purge = migration.slice(
  migration.indexOf("create or replace function public.purge_feed_like_notification"),
);
assert.match(purge, /delete from public\.notifications[\s\S]*?and not n\.is_read/,
  "unlike purges only the unread notification");
assert.match(migration, /create table if not exists public\.feed_like_notification_cooldowns/);
assert.match(migration,
  /revoke all on table public\.feed_like_notification_cooldowns\s*\n\s*from public, anon, authenticated/);

// --- Docs runbook ----------------------------------------------------------
assert.match(docs, /claim_whisper_official\('<user uuid>'\)/);
assert.match(docs, /revoke_whisper_official\('<user uuid>'\)/);
assert.match(docs, /202612310006/, "apply order documented");
assert.match(docs, /normal profile editing/, "identity set via normal editing");
assert.match(docs, /sign up/i, "account created through normal signup");

console.log("whisper official account: claim registry, official badge tier, narrow reserved exemption, like notifications, no hardcoded identity");
