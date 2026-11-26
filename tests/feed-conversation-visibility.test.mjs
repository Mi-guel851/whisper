import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { visiblePostsForViewer as webVisible } from "../lib/feedVisibilityCore.ts";
import { visiblePostsForViewer as nativeVisible } from "../whisper-native/lib/feedVisibilityCore.ts";

const rows = [
  { id: "root", author_id: "alice" },
  { id: "reply", author_id: "bob" },
  { id: "reported", author_id: "charlie" },
  { id: "another", author_id: "alice" },
];
for (const filter of [webVisible, nativeVisible]) {
  assert.deepEqual(filter(rows, new Set(), new Set()), rows, "guests can read public posts");
  assert.deepEqual(filter(rows, new Set(["alice"]), new Set(["reported"])).map((p) => p.id), ["reply"],
    "either direction of a block hides every post by that author; a report hides one post");
  assert.deepEqual(filter(rows, new Set(), new Set(["root"])).map((p) => p.id),
    ["reply", "reported", "another"], "reporting one post does not erase unrelated posts by that author");
}
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const web = read("lib/feedApi.ts");
const native = read("whisper-native/lib/feed.ts");
for (const code of [web, native]) {
  const check = code.slice(code.indexOf("async function filterDirectPostVisibility"), code.indexOf("/**", code.indexOf("async function filterDirectPostVisibility")));
  assert.ok(check.includes('from("blocked_users")') && check.includes('from("public_feed_reports")'), "direct read checks both block directions and reports");
  assert.ok(check.includes('if (outgoing.error || incoming.error || reports.error)') && check.includes("return [];"), "a failed visibility check cannot open the permalink");
  assert.ok(code.includes("const next = await filterDirectPostVisibility"), "recursive fallback filters replies too");
  assert.ok(code.includes('visible = await filterDirectPostVisibility'), "a direct id lookup checks viewer access");
  assert.ok(code.includes('.eq("hidden", false)') && code.includes('.gt("expires_at",'), "direct lookup excludes hidden and expired posts");
  assert.ok(code.includes('`${BASE_COLUMNS},parent_post_id`'), "old databases still reveal parent links after a missing optional column");
}
assert.ok(web.includes('supabase.rpc("public_feed_thread"') && native.includes('supabase.rpc("public_feed_thread"'), "the recursive server reader remains preferred");
assert.ok(web.includes('fetchPublicFeedVerifiedAuthors([resolved.author_id])') && native.includes('withDirectFeedVerification([resolved])'), "direct permalinks resolve a guest-readable live badge");
const guestBadgeSql = read("supabase/migrations/202610210006_public_feed_guest_badges.sql");
assert.ok(guestBadgeSql.includes('and not f.hidden') && guestBadgeSql.includes('f.expires_at > now()') &&
  guestBadgeSql.includes('p.verification_expires_at > now()') &&
  guestBadgeSql.includes('to anon, authenticated, service_role'), "guest badge lookup only reveals active public authors");

assert.ok(web.includes('photo_view_once: row.image_preview ? row.is_view_once !== false') && native.includes('photo_view_once: row.image_preview ? row.is_view_once !== false'), "direct reads retain photo mode without media paths");
assert.ok(read("app/public-feed/FeedClient.tsx").includes("unique.map((row) => [row.id, true])"), "shared conversations expand every nested branch");
assert.ok(/quotedPost=\{focalPost\.id === root\.id \? \(quotedPosts\[root\.id\] \?\? null\) :/.test(read("whisper-native/app/whisper-detail.tsx")), "native details show quoted posts for the focal post and root");
const quoteRoute = read("app/api/coins/feed-post/route.ts");
assert.ok(quoteRoute.includes('blocked.error || reported.error') && quoteRoute.includes('That whisper isn\'t available to quote.'), "quotes fail closed for blocked or reported targets before charging");
const viewsRoute = read("app/api/feed/view/route.ts");
const viewRecorder = read("supabase/migrations/202611040003_unique_feed_impressions.sql");
assert.ok(viewsRoute.includes('admin.rpc("record_feed_view_events"') &&
  viewRecorder.includes('and not coalesce(p.hidden, false)') && viewRecorder.includes('p.expires_at > now()') &&
  viewRecorder.includes('from public.blocked_users b') && viewRecorder.includes('from public.public_feed_reports r'),
  "the trusted view recorder rejects hidden, expired, blocked and reported posts");
console.log("web/native conversation visibility, quote authorization and impression guards: ok");
