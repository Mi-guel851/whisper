import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const m007 = read("supabase/migrations/202612310007_whisper_official_account.sql");
const m008 = read("supabase/migrations/202612310008_notification_ringing.sql");
const docs = read("docs/whisper-official-account.md");
const onNotification = read("supabase/functions/notify-on-notification/index.ts");
const feedPost = read("supabase/functions/notify-new-feed-post/index.ts");
const stripComments = (sql) => sql.replace(/^\s*--.*$/gm, "");
const fnBody = (sql, name, next) => {
  const start = sql.indexOf(`create or replace function public.${name}`);
  assert.ok(start >= 0, `${name} present`);
  const end = next ? sql.indexOf(next, start) : sql.length;
  return stripComments(sql.slice(start, end > start ? end : sql.length));
};

// --- 007: friend-accept type survives, liker identity does not -------------
for (const [name, sql] of [["007", m007], ["008", m008]]) {
  assert.match(sql, /'friend_request', 'friend_request_accepted'/,
    `${name}: CHECK includes friend_request_accepted (202612020001 writes it)`);
  assert.match(sql, /'like', 'repost', 'quote',\s*'mention'\)/,
    `${name}: CHECK includes like/repost/quote/mention`);
}
const like = fnBody(m007, "notify_feed_like", "create or replace function public.purge_feed_like_notification");
assert.ok(!/'author_id'/.test(like), "like metadata carries no liker id");

// --- 008 preference columns + documented semantics --------------------------
for (const col of ["notify_reposts", "notify_quotes", "notify_mentions",
                   "notify_messages", "notify_whispers", "notify_verification"]) {
  assert.match(m008, new RegExp(`add column if not exists ${col} boolean`), `${col} added`);
  assert.match(m008, new RegExp(`grant update \\([^)]*${col}`), `${col} client-writable`);
}
assert.match(m008, /PREFERENCE SEMANTICS/, "semantics decision documented in migration");
assert.match(m008, /Social channels[\s\S]*?gates the notification ROW/);
assert.match(m008, /Core channels[\s\S]*?gates PUSH only/);

// --- New social writers -------------------------------------------------------
const repost = fnBody(m008, "notify_feed_repost", "create or replace function public.purge_feed_repost_notification");
assert.match(repost, /'repost',\s*\n\s*'Someone reposted your whisper'/);
assert.match(repost, /notify_reposts is not distinct from false/);
assert.match(repost, /md5\('repost:'/, "deterministic dedupe source");
assert.match(repost, /interval '1 hour'/, "re-repost cooldown");
assert.match(repost, /exception when others then\s*\n\s*null;/, "never blocks the repost");
assert.ok(!/'author_id'/.test(repost), "reposter id never in metadata");
assert.match(m008, /after insert on public\.public_feed_reposts/);
assert.match(m008, /after delete on public\.public_feed_reposts/);
const repostPurge = fnBody(m008, "purge_feed_repost_notification", "-- ---------------------------------------------------------------------------\n-- 4.");
assert.match(repostPurge, /and not n\.is_read/, "un-repost purges only unread");

const quote = fnBody(m008, "notify_feed_quote", "create or replace function public.notify_feed_mention");
assert.match(quote, /new\.quote_post_id is null/);
assert.match(quote, /'Someone quoted your whisper'/);
assert.match(quote, /notify_quotes is not distinct from false/);
assert.match(quote, /'quoted_post_id', new\.quote_post_id/);
assert.ok(!/'author_id'/.test(quote), "quoter id never in metadata");

const mention = fnBody(m008, "notify_feed_mention", "create or replace function public.notify_feed_reply");
assert.match(mention, /regexp_matches\(new\.body, '@\(\[a-zA-Z0-9_\.\]\{3,24\}\)'/);
assert.match(mention, /lower\(p\.username\) = handles\.handle/,
  "only exact public usernames resolve");
assert.match(mention, /limit 5/, "mention fan-out capped");
assert.match(mention, /notify_mentions is distinct from false/);
assert.match(mention, /p\.id <> new\.author_id/, "self-mention silent");
assert.ok(!/'author_id'/.test(mention), "mention author never identified");

for (const body of [repost, quote, mention]) {
  assert.match(body, /'type', 'feed'/, "feed push routing");
  assert.match(body, /'route', '\/public-feed\?post='/, "tap opens the post");
  assert.match(body, /from public\.blocked_users/, "blocks honoured");
  assert.match(body, /user_is_banned/, "bans honoured");
  assert.match(body, /on conflict do nothing/, "dedupe honoured");
}

// --- Reply / friend-post hardening ---------------------------------------------
const reply = fnBody(m008, "notify_feed_reply", "create or replace function public.notify_new_public_feed_post");
assert.ok(!/'author_id'/.test(reply), "replier id stripped from metadata");
assert.match(reply, /notify_replies is not distinct from false/);
assert.ok(!/push_notifications/.test(reply),
  "reply row not gated on push_notifications");
assert.match(reply, /exception when others then\s*\n\s*null;/);

const friendPost = fnBody(m008, "notify_new_public_feed_post", "create or replace function public.notify_new_whisper_record");
assert.ok(!/'author_id'/.test(friendPost), "friend-post metadata/payload carry no author id");
assert.match(friendPost, /notify_feed_posts is distinct from false/,
  "row gated on category preference");
assert.match(friendPost, /p\.push_notifications is distinct from false/,
  "push subset additionally honours the global switch");
assert.match(friendPost, /'notifications', v_chunk/,
  "batched payload carries per-recipient notification ids");
assert.match(friendPost, /'notification_id', i\.id/);
assert.match(friendPost, /'post_id', new\.id/);
assert.match(friendPost, /exception when others then\s*\n\s*null;/);
assert.match(m008, /create trigger public_feed_notification_trigger/,
  "canonical trigger name reused (no duplicate fan-out)");

// --- Whisper / missed call / coins ------------------------------------------------
const whisper = fnBody(m008, "notify_new_whisper_record", "create or replace function public.notify_missed_call");
assert.match(whisper, /on conflict do nothing/);
assert.match(whisper, /exception when others then\s*\n\s*null;/);
assert.match(whisper, /'whisper_id', new\.id/);
assert.match(whisper, /'route', '\/notifications\?whisperId=' \|\| new\.id::text/);

const missed = fnBody(m008, "notify_missed_call", "create or replace function public.notify_coin_credit");
assert.match(missed, /p\.push_notifications is distinct from false\s*\n\s*and p\.notify_calls is distinct from false/,
  "missed-call row gate matches end_call_log");
assert.match(missed, /'type', 'missed_call'/);
assert.match(missed, /exception when others then\s*\n\s*null;/);

const coins = fnBody(m008, "notify_coin_credit", "-- ---------------------------------------------------------------------------\n-- 11.");
assert.match(coins, /transaction_type not in \('grant', 'purchase', 'reward'\)/,
  "ledger choke point covers grant/purchase/daily reward only");
assert.match(coins, /'type', 'coins'/);
assert.ok(!/reference|balance/.test(coins.replace(/--.*$/gm, "")),
  "coin copy carries amount only");
assert.match(m008, /after insert on public\.coin_transactions/);

// --- Legacy Creator Console removal --------------------------------------------------
assert.match(m008, /drop function if exists public\.create_whisper_creator_post\(text, text, text\)/);
assert.match(m008, /drop function if exists public\.is_whisper_creator\(uuid\)/);
assert.match(m008, /drop table if exists public\.whisper_creator_emails/);
assert.match(m008, /drop trigger if exists guard_public_feed_author_role_trigger/);
assert.match(m008, /is_anonymous = true/, "legacy rows anonymised");
assert.match(m008, /whisper_link = null/, "operator link stripped");
assert.match(m008, /author_role = ''user''/, "legacy rows converted to user");
const profileFeed = fnBody(m008, "profile_feed_page", "create or replace function public.profile_posts_for");
const profilePosts = fnBody(m008, "profile_posts_for", "notify pgrst");
assert.ok(!/whisper_creator/.test(profileFeed), "profile_feed_page exclusion removed");
assert.ok(!/whisper_creator/.test(profilePosts), "profile_posts_for exclusion removed");
assert.ok(!/drop column[^;]*author_role/.test(m008),
  "author_role column kept for back-compat readers");

// --- Edge: push payload contract -------------------------------------------------------
const push = await import("../supabase/functions/_shared/pushPayload.ts");
assert.equal(push.CHANNELS.verification, "feed_chime_v3",
  "verification maps to a real channel, not general");
for (const route of ["like", "repost", "quote", "mention", "reply", "public_feed"]) {
  assert.equal(push.CHANNELS[route], "feed_chime_v3", `${route} on feed channel`);
  assert.equal(push.isFeedEventRoute(route), true, `${route} is a feed event`);
  assert.equal(
    push.actorIdForRoute(route, { author_id: "actor-1" }, "recipient-1"), null,
    `${route} never resolves an actor avatar`);
  assert.equal(push.categoryForRoute(route), push.VIEW_CATEGORY_ID,
    `${route} gets View / Mark as read pills`);
}
assert.equal(push.actorIdForRoute("feed", { author_id: "actor-1" }, "r"), null);
/* Android pills: the writers stamp metadata.type='feed', which routes as
   "feed" and must land on the generic View / Mark as read category —
   that is what repost/quote/mention alerts ride, like likes before them. */
assert.equal(push.categoryForRoute("feed"), push.VIEW_CATEGORY_ID,
  "metadata.type='feed' gets View / Mark as read pills");
const feedData = push.androidPushData({
  route: "feed",
  title: "Someone reposted your whisper",
  body: "excerpt",
  extra: { postId: "p1", notificationId: "n1", route: "/public-feed?post=p1" },
});
assert.equal(feedData.categoryId, push.VIEW_CATEGORY_ID,
  "feed push data carries the View / Mark as read category");
assert.equal(feedData.type, "feed");
assert.equal(push.actorIdForRoute("message", { sender_id: "actor-1" }, "r"), "actor-1",
  "DMs keep their counterpart face");
assert.equal(push.actorIdForRoute("friend_request", { sender_id: "actor-1" }, "r"), "actor-1");

const preview = await import("../supabase/functions/_shared/messagePreview.ts");
assert.deepEqual(
  preview.whisperAlertFor("full", { title: "New Anonymous Whisper 👻", body: "secret" }),
  { title: "New Anonymous Whisper 👻", body: "secret", image: null });
for (const mode of ["sender", "hidden", undefined, "bogus"]) {
  assert.equal(
    preview.whisperAlertFor(mode, { title: "t", body: "secret" }).body,
    preview.GENERIC_WHISPER_BODY,
    `whisper body redacted for mode ${String(mode)}`);
}

// --- Edge: notify-on-notification wiring ------------------------------------------------
assert.match(onNotification, /actorIdForRoute\(route,/,
  "actor avatar resolved route-aware");
assert.ok(!/actorIdFrom\(meta/.test(onNotification),
  "no unguarded actor derivation left");
assert.match(onNotification, /isFeedEventRoute\(route\)[\s\S]*?delete enrichedMeta\[field\]/,
  "legacy author_id stripped from feed payloads");
assert.match(onNotification, /whisperAlertFor\(previewModes\.get\(t\.fcm_token\)/,
  "whisper lock-screen body is preview-mode aware");
assert.match(onNotification, /route === "whisper"[\s\S]*?previewModesByToken|previewModesByToken[\s\S]*?route === "whisper"/);
assert.match(onNotification, /notify_whispers/, "whisper push preference honoured");
assert.match(onNotification, /notify_messages/, "DM push preference honoured");
assert.match(onNotification, /notify_verification/, "verification push preference honoured");
assert.match(onNotification, /metaType === "whisper"[\s\S]*?"notify_whispers"/,
  "whisper rows (type=message) gate on notify_whispers, not notify_messages");
assert.match(onNotification, /metaType === "missed_call"[\s\S]*?"notify_calls"/);
assert.match(onNotification, /\["public_feed", "reply", "like", "repost", "quote", "mention"\]/,
  "metadata-less feed rows still route as feed");

// --- Edge: friend-post batch --------------------------------------------------------------
assert.ok(!/generatedAvatarUrl/.test(feedPost), "no author avatar in friend-post push");
assert.ok(!/authorId/.test(feedPost), "author identity not read or forwarded");
assert.match(feedPost, /notificationIdByUser/, "per-recipient notification id read");
assert.match(feedPost, /post_id: postId/);
assert.match(feedPost, /route: `\/public-feed\?post=\$\{postId\}`/,
  "tap opens the post");
assert.match(feedPost, /image: null/);

// --- Docs -----------------------------------------------------------------------------------
assert.match(docs, /202612310007[\s\S]*?202612310008/, "migration order documented");
assert.match(docs, /Creator Console[\s\S]*?removed/i, "console removal documented");
assert.match(docs, /notify_reposts/, "preference semantics documented");

console.log("notification ringing: writers, pref semantics, identity rules, edge payload, legacy creator removal");
