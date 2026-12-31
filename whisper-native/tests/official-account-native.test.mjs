/**
 * THE OFFICIAL ACCOUNT IS A PLAIN REGULAR ACCOUNT (migration 202612310007).
 *
 * Native contract pinned here:
 *   - no Creator Console surface, drawer entry or publish path;
 *   - no identity masking keyed to a legacy post role or a hardcoded
 *     name/handle/picture — ordinary profile data only, anonymous stays
 *     anonymous, author taps open the normal profile;
 *   - the gold seal comes from the server-returned `official` badge tier
 *     alone, on every surface that renders a badge, legible in both themes;
 *   - profile lists and metrics include every post the author wrote;
 *   - like notifications: heart visual, tap opens the liked whisper, the
 *     unread badge counts them, Android View / Mark as read pills ride the
 *     generic category the `feed` metadata type already stamps, the
 *     `notify_likes` toggle exists (null = on), and push taps route by the
 *     post id the payload carries;
 *   - the 202612310008 channels: repost/quote/mention render their own
 *     visual and open the post, verification has a visual, and every new
 *     preference has a settings toggle whose copy matches its scope
 *     (feed activity gates the row; messages/whispers/verification gate
 *     the device alert only).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

import { loadStripped } from "./helpers/load-stripped.mjs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const root = new URL("../", import.meta.url);

function sourceFiles(dir) {
  return readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) => {
    const rel = `${dir}/${entry.name}`;
    if (entry.isDirectory()) return sourceFiles(rel);
    return /\.(ts|tsx)$/.test(entry.name) ? [rel] : [];
  });
}

const SOURCE_DIRS = ["app", "components", "lib", "screens", "constants"];
const sources = SOURCE_DIRS.flatMap(sourceFiles).map((rel) => [rel, read(`../${rel}`)]);

test("no hardcoded official identity or creator-role masking anywhere in native source", () => {
  const banned = [
    /whisper_creator/,
    /isCreatorPost/,
    /OFFICIAL_IDENTITY/,
    /checkCreatorAccess/,
    /publishOfficialPost/,
    /CreatorConsole/,
    /Create official post/,
    /lib\/creator/,
    /Whisper · Official/,
    /official=\{/,
    /\?\s*"Whisper"\s*:/,
    /"@Whisper"/,
  ];
  for (const [rel, text] of sources) {
    for (const pattern of banned) {
      assert.doesNotMatch(text, pattern, `${rel} must not match ${pattern}`);
    }
  }
  assert.equal(existsSync(new URL("../lib/creator.ts", import.meta.url)), false, "lib/creator.ts is gone");
});

test("creator and official deep links land on the normal @whisper profile", () => {
  for (const route of ["../app/creator.tsx", "../app/official.tsx"]) {
    const text = read(route);
    assert.match(text, /<Redirect href=\{\{ pathname: "\/u", params: \{ username: "whisper" \} \}\} \/>/, route);
    assert.doesNotMatch(text, /publish|checkCreator|useState|Pressable/, `${route} is a redirect, not a console`);
  }
  const intent = read("../app/+native-intent.ts");
  assert.match(intent, /nativeRouteForWhisperUrl/);
  const routing = read("../../shared/appLinkRouting.ts");
  assert.match(routing, /creator/);
  assert.match(routing, /official/);
  assert.match(routing, /username=whisper|username: "whisper"|\/u\?username=/);
  const drawer = read("../components/feed/FeedDrawer.tsx");
  assert.doesNotMatch(drawer, /creator|official post/i, "drawer has no console entry or creator badge");
});

test("avatars and author rows use ordinary profile data; anonymous stays anonymous", () => {
  const avatar = read("../components/Avatar.tsx");
  assert.doesNotMatch(avatar, /brand-mark|official\?:|official =/);
  assert.match(avatar, /<VerifiedBadge size=\{14\} userId=\{authorId\} \/>/);

  const card = read("../components/feed/FeedCard.tsx");
  /* Real picture/name only for a post the author published non-anonymously. */
  assert.match(card, /imageUrl=\{post\.is_anonymous === false \? post\.author_avatar_url : null\}/);
  assert.match(card, /post\.is_anonymous === false\s*\n?\s*\? publicDisplayName/);
  assert.match(card, /<VerifiedBadge size=\{15\} userId=\{post\.author_id\} \/>/);
  assert.match(card, /<VerifiedBadge size=\{14\} userId=\{quotedPost\.author_id\} \/>/);

  const home = read("../components/home/AppHomePostCard.tsx");
  assert.match(home, /post\.is_anonymous === false/);
  assert.match(home, /<VerifiedBadge size=\{14\} userId=\{post\.author_id\} \/>/);
});

test("the gold seal is tier data alone, on feed, profile, search, notifications-adjacent and chat surfaces", () => {
  const badge = read("../components/VerifiedBadge.tsx");
  assert.match(badge, /if \(badgeType === "official"\) \{/);
  assert.doesNotMatch(badge, /official\?: boolean/);

  const surfaces = [
    "../components/feed/FeedCard.tsx", // feed
    "../screens/profile/ProfileScreen.tsx", // profile
    "../app/(tabs)/discover.tsx", // search / discover
    "../components/home/HomePostCell.tsx", // search post results (shared card)
    "../app/conversation.tsx", // chat header
    "../components/chat/ChatProfilePage.tsx", // chat profile
  ];
  for (const path of surfaces) {
    assert.match(read(path), /VerifiedBadge|AppHomePostCard/, `${path} renders the shared badge`);
  }

  const verification = loadStripped(
    new URL("../lib/verification.ts", import.meta.url),
    {
      "@/lib/supabase": { supabase: {} },
      "../../shared/membership": { newRequestKey: () => "k" },
      "../../shared/member-verification": {},
    },
    ["normalizeBadgeType", "normalizeBadgeExpiry", "isLiveExpiry", "formatVerifiedUntil", "BADGE_NEVER_EXPIRES"]
  );
  assert.equal(verification.normalizeBadgeType("official"), "official");
  assert.equal(verification.normalizeBadgeType("white"), "white");
  assert.equal(verification.normalizeBadgeType("legacy_blue"), "blue");
  assert.equal(verification.normalizeBadgeType("gold"), null, "unknown tiers render nothing");
  assert.equal(verification.normalizeBadgeType(null), null);
  /* The official badge's infinite expiry must survive client date logic. */
  assert.equal(verification.normalizeBadgeExpiry("infinity"), verification.BADGE_NEVER_EXPIRES);
  assert.ok(Date.parse(verification.BADGE_NEVER_EXPIRES) > Date.now());
  assert.equal(verification.isLiveExpiry("infinity"), true);
  assert.equal(verification.formatVerifiedUntil("infinity"), "further notice");

  const snapshot = read("../lib/verifiedSnapshot.ts");
  assert.match(snapshot, /row\[1\]\?\.type === "official"/, "cached official tier survives relaunch");
});

test("gold badge ink is legible on both black canvases (dark and mono)", () => {
  const luminance = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  /* The shared gold seal clears the 3:1 graphic threshold on black, the mono
     card and white alike — no theme-specific override to go invisible. */
  const shared = read("../../shared/verifiedMark.ts");
  const gold = shared.match(/VERIFIED_GOLD = "(#[0-9a-f]{6})"/)[1];
  for (const ground of ["#000000", "#16181C", "#202327", "#ffffff"]) {
    assert.ok(contrast(gold, ground) >= 3, `${gold} seal on ${ground}`);
  }
  /* The "Official" word takes theme text ink: white (dark) / #E7E9EA (mono),
     both far above 4.5:1 on either canvas. */
  const theme = read("../lib/theme.ts");
  assert.match(theme, /text: "#FFFFFF"/);
  assert.match(theme, /text: "#E7E9EA"/);
  for (const ink of ["#FFFFFF", "#E7E9EA"]) {
    for (const ground of ["#000000", "#16181C"]) {
      assert.ok(contrast(ink, ground) >= 4.5, `${ink} label on ${ground}`);
    }
  }
  assert.match(read("../components/VerifiedBadge.tsx"), /officialLabel: \{\s*color: COLORS\.text,/);
});

test("profile lists and metrics include every post, whatever its legacy role", () => {
  for (const path of ["../lib/feed.ts", "../lib/profileMetricsCore.ts", "../lib/profileMetrics.ts"]) {
    assert.doesNotMatch(read(path), /neq\("author_role"|excludeOfficial/, path);
  }
});

test("like notifications render a heart and open the liked whisper", () => {
  const notifications = loadStripped(
    new URL("../lib/notifications.ts", import.meta.url),
    {
      "./supabase": { supabase: {} },
      "@/lib/theme": { COLORS: { cyan: "#22D3EE", purple: "#8B5CF6", rose: "#EC4899", warning: "#F59E0B", success: "#22C55E", info: "#38BDF8", violet: "#8B5CF6", magenta: "#D946EF" } },
    },
    ["notificationTarget", "notificationVisual"]
  );
  const postId = "123e4567-e89b-12d3-a456-426614174000";
  /* As the migration writes it: route metadata names the post. */
  const target = (metadata) => notifications.notificationTarget({ type: "like", metadata });
  for (const metadata of [
    { type: "feed", post_id: postId, postId, route: `/public-feed?post=${postId}` },
    { post_id: postId }, // no route: the type alone still routes to the post
    { postId },
  ]) {
    const resolved = target(metadata);
    assert.equal(resolved.kind, "feed");
    assert.equal(resolved.postId, postId);
  }
  const visual = notifications.notificationVisual("like");
  assert.equal(visual.icon, "heart");
  assert.equal(visual.accent, "#EC4899");

  /* 202612310008 feed events: own visual, tap opens the post even with
     no stored route. Verification gets a visual too (it used to fall
     through to the generic bell). */
  const expectedVisuals = {
    repost: ["repeat-outline", "#38BDF8"],
    quote: ["create-outline", "#8B5CF6"],
    mention: ["at-outline", "#D946EF"],
    verification: ["shield-checkmark-outline", "#F59E0B"],
  };
  for (const [type, [icon, accent]] of Object.entries(expectedVisuals)) {
    const visualForType = notifications.notificationVisual(type);
    assert.equal(visualForType.icon, icon, `${type} icon`);
    assert.equal(visualForType.accent, accent, `${type} accent`);
  }
  for (const type of ["repost", "quote", "mention"]) {
    for (const metadata of [
      { type: "feed", post_id: postId, route: `/public-feed?post=${postId}` },
      { post_id: postId },
      { postId },
    ]) {
      const resolved = notifications.notificationTarget({ type, metadata });
      assert.equal(resolved.kind, "feed", `${type} opens the feed post`);
      assert.equal(resolved.postId, postId, `${type} carries the post id`);
    }
  }
  assert.equal(
    notifications.notificationTarget({ type: "verification", metadata: null }).kind,
    "verification",
    "verification opens the verification centre"
  );

  const screen = read("../app/(tabs)/notifications.tsx");
  assert.match(screen, /notificationVisual\(row\.type\)/, "alert rows paint the per-type visual");
  assert.match(screen, /case "feed":\s*\n\s*if \(target\.postId\) router\.push\(\{ pathname: "\/whisper-detail"/);
});

test("the unread badge counts like alerts and realtime refreshes on them", () => {
  const notifications = read("../lib/notifications.ts");
  const count = notifications.slice(notifications.indexOf("fetchUnreadCount"));
  assert.doesNotMatch(count.slice(0, 400), /\.eq\("type"/, "unread count has no type filter to exclude likes");
  const badges = read("../lib/badges.ts");
  assert.match(badges, /table: "notifications", filter: `user_id=eq\.\$\{userId\}`/);
  assert.doesNotMatch(badges, /type.*like|like.*type/, "badge realtime is type-agnostic");
});

test("Android like pills are View / Mark as read via the generic category", async () => {
  /* The migration stamps metadata.type='feed'; the push layer maps that
     route to the generic whisper-view category (View / Mark as read). */
  const { categoryForRoute, androidPushData } = await import(
    "../../supabase/functions/_shared/pushPayload.ts"
  );
  assert.equal(categoryForRoute("feed"), "whisper-view");
  /* Repost/quote/mention rows stamp metadata.type='feed' exactly like
     likes, so they inherit the same View / Mark as read pills; the raw
     type names map there too if a row ever arrives unstamped. */
  for (const route of ["repost", "quote", "mention"]) {
    assert.equal(categoryForRoute(route), "whisper-view", `${route} pills`);
  }
  const data = androidPushData({
    route: "feed",
    title: "Someone liked your whisper",
    body: "excerpt",
    extra: { postId: "p1", notificationId: "n1", route: "/public-feed?post=p1" },
  });
  assert.equal(data.categoryId, "whisper-view");
  assert.equal(data.type, "feed");

  const push = read("../lib/push.ts");
  assert.match(push, /export const VIEW_CATEGORY_ID = "whisper-view";/);
  assert.match(push, /identifier: VIEW_ACTIONS\.view,\s*\n\s*buttonTitle: "View"/);
  assert.match(push, /identifier: VIEW_ACTIONS\.read,\s*\n\s*buttonTitle: "Mark as read"/);
  assert.match(push, /genericAction === "read"/, "Mark as read resolves through the action router");
});

test("push taps for a like route to the post by payload id", () => {
  const push = read("../lib/push.ts");
  assert.match(push, /postId: typeof data\.postId === "string"/);
  assert.match(push, /typeof data\.post_id === "string"/);
  assert.match(push, /routePostId/, "the /public-feed?post= route is a fallback id source");
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /if \(hint\.postId\) \{\s*\n\s*if \(isRouteId\(hint\.postId\)\) \{\s*\n\s*router\.push\(\{ pathname: "\/whisper-detail", params: \{ postId: hint\.postId \} \}\);/);
});

test("one master notification toggle covers every channel, null = on", () => {
  /* The category toggles collapsed into a single "Push notifications"
     switch (shared/notificationMaster.ts): on writes every preference
     on, off writes every one off — feed columns still gate the Activity
     row, core channels still gate the device alert only, and the shared
     copy line states both. Mixed legacy displays on; first tap all-off. */
  const settings = read("../app/settings.tsx");
  const section = settings.slice(
    settings.indexOf('<Section title="Notifications">'),
    settings.indexOf('<Section title="Message previews">')
  );
  assert.equal((section.match(/<SettingRow/g) ?? []).length, 1, "one row only");
  assert.match(section, /label=\{NOTIFICATION_MASTER_COPY\.label\}/);
  assert.match(section, /detail=\{NOTIFICATION_MASTER_COPY\.detail\}/);
  assert.match(section, /value=\{prefsLoaded && notificationMasterOn\(prefs\)\}/);
  assert.doesNotMatch(settings, /gates: "(row|push)"/, "no category rows");
  assert.match(settings, /saveAllNotificationPrefs\(userId, next, previous\)/);
  const shared = read("../../shared/notificationMaster.ts");
  for (const key of [
    "notify_feed_posts", "notify_replies", "notify_likes", "notify_reposts",
    "notify_quotes", "notify_mentions", "notify_messages", "notify_whispers",
    "notify_verification", "notify_friend_requests", "notify_coin_transfers",
    "notify_calls",
  ]) {
    assert.match(shared, new RegExp(`"${key}"`), `${key} owned by the master`);
  }
  assert.match(shared, /feed Activity entries/, "feed scope copy");
  assert.match(shared, /still land in your inbox/, "core-channel scope copy");

  const profile = read("../lib/profile.ts");
  const newKeys = [
    "notify_reposts", "notify_quotes", "notify_mentions",
    "notify_messages", "notify_whispers", "notify_verification",
  ];
  for (const key of ["notify_likes", ...newKeys]) {
    assert.match(profile, new RegExp(`${key}: boolean;`), `${key} in prefs type`);
    assert.match(profile, new RegExp(`${key}: true,`), `${key} defaults on`);
    assert.match(read("../lib/types.ts"), new RegExp(`${key}\\?: boolean \\| null;`),
      `${key} on the Profile type`);
  }
  assert.match(profile, /notify_replies,notify_likes,notify_friend_requests/);
  /* Tiered, pre-migration-safe select: full set, then without the
     202612310008 columns, then without notify_likes. */
  assert.match(profile, /const ringing = "notify_reposts,notify_quotes,notify_mentions,notify_messages,notify_whispers,notify_verification,";/);
  assert.match(profile, /columns\.replace\(ringing, ""\)/);
  assert.match(profile, /replace\("notify_likes,", ""\)/);
  /* Null (or a missing tier's column) reads as on: every pref is `!== false`. */
  assert.match(profile, /next\[key\] = \(data as Record<string, boolean \| null>\)\[key\] !== false;/);
});
