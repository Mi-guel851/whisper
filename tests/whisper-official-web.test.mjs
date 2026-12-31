/**
 * WHISPER OFFICIAL ACCOUNT — WEB GUARD.
 *
 * The official account is an ordinary profile that happens to hold the
 * `official` badge tier. Nothing about its identity may be hardcoded in the
 * web client: no Creator Console, no brand-mark avatar, no fixed display
 * name, no gold seal keyed to anything but the badge tier data. Legacy
 * creator-role posts render with their author's ordinary profile data, and
 * anonymous posts stay anonymous.
 *
 * Admin surfaces are allowlisted: the internal announcements/admin tools are
 * a separate operator system and are not the official account's voice.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const read = (rel) => readFileSync(path.join(root, rel), "utf8");
const exists = (rel) => existsSync(path.join(root, rel));

/** Every shipped web source file (admin allowlisted out). */
const webFiles = [];
const walk = (dir) => {
  for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(rel);
    else if (/\.(tsx|ts|css)$/.test(entry.name)) webFiles.push(rel);
  }
};
for (const dir of ["app", "components", "lib", "shared"]) walk(dir);
const isAdmin = (rel) =>
  rel.startsWith(path.join("app", "admin") + path.sep) ||
  rel.startsWith(path.join("app", "api", "admin") + path.sep) ||
  rel.startsWith(path.join("app", "a-d-m-i-n") + path.sep) ||
  rel.startsWith(path.join("lib", "admin") + path.sep) ||
  rel.startsWith(path.join("components", "admin") + path.sep);
const publicWebFiles = webFiles.filter((rel) => !isAdmin(rel));

test("the Creator Console is gone: no page, no API route, no access hook", () => {
  assert.equal(exists("app/api/creator"), false, "creator API route deleted");
  assert.equal(exists("lib/creator.ts"), false, "creator identity constants deleted");
  assert.equal(exists("lib/useCreatorAccess.ts"), false, "creator access hook deleted");
  assert.equal(exists("components/feed/OfficialBadge.tsx"), false, "hardcoded official seal deleted");
});

test("/creator and /official redirect to the ordinary profile", () => {
  for (const page of ["app/creator/page.tsx", "app/official/page.tsx"]) {
    const source = read(page);
    assert.match(source, /redirect\("\/u\/whisper"\)/, `${page} redirects to /u/whisper`);
    assert.doesNotMatch(source, /use client|fetch\(|supabase/, `${page} is a bare redirect, not a console`);
  }
});

test("no hardcoded official identity anywhere in the public web client", () => {
  const forbidden = [
    [/whisper_creator/, "creator author_role masking/exclusion"],
    [/OFFICIAL_IDENTITY/, "hardcoded official identity"],
    [/isCreatorPost|useCreatorAccess|is_whisper_creator|create_whisper_creator_post/, "creator machinery"],
    [/\/api\/creator/, "creator API call"],
    [/Create official post|Publish an announcement as Whisper/, "console entry point copy"],
    [/["'`]\/creator["'`]|["'`]\/official["'`]/, "console route link"],
    [/feed-post-official|feed-avatar-official|feed-drawer-official|official-badge|official-seal/, "official special-case styling"],
    [/creator-shell|creator-identity|creator-panel|creator-btn/, "console styling"],
    [/Whisper\s*·\s*Official/, "hardcoded official display name"],
  ];
  for (const rel of publicWebFiles) {
    const source = read(rel);
    for (const [pattern, label] of forbidden) {
      assert.doesNotMatch(source, pattern, `${rel}: ${label} must not return`);
    }
  }
});

test("no brand-mark avatar on identity surfaces", () => {
  // The app logo itself (top bar, loader, footer) is not an identity. What
  // must never happen is the mark standing in for a person's avatar.
  const identityFiles = [
    "components/feed/FeedAvatar.tsx",
    "components/feed/FeedPostCard.tsx",
    "components/feed/FeedDrawer.tsx",
    "components/feed/FeedQuoteCard.tsx",
    "components/feed/FeedSearchExplore.tsx",
    "components/dashboard/PublicFeedPreview.tsx",
    "components/profile/ProfileShared.tsx",
    "components/profile/ProfileContent.tsx",
    "components/NotificationActivityList.tsx",
  ];
  for (const rel of identityFiles) {
    assert.doesNotMatch(read(rel), /brand-mark/, `${rel}: avatar must come from the profile row`);
  }
});

test("feed and dashboard render ordinary profile data; anonymous stays anonymous", () => {
  const card = read("components/feed/FeedPostCard.tsx");
  assert.match(card, /node\.is_anonymous === false \? node\.author_display_name/, "display name only for public posts");
  assert.match(card, /node\.is_anonymous === false \? node\.author_avatar_url : null/, "avatar only for public posts");
  assert.match(card, /authorProfileHref\(node\.whisper_link, node\.author_id\)/, "author tap opens the normal profile");
  assert.match(card, /<VerifiedBadge size="compact" userId=\{node\.author_id\} \/>/, "badge from tier data");

  const preview = read("components/dashboard/PublicFeedPreview.tsx");
  assert.match(preview, /post\.author_display_name\?\.trim\(\) \|\| post\.author_username/, "dashboard uses profile name/handle");
  assert.match(preview, /<VerifiedBadge size="compact" userId=\{post\.author_id\} \/>/);

  const avatar = read("components/feed/FeedAvatar.tsx");
  assert.match(avatar, /imageUrl \|\| generatedAvatarUrl\(authorId\)/, "profile picture or generated face, nothing else");
  assert.doesNotMatch(avatar, /official\s*[?:=]/i, "no official avatar branch");
});

test("profile lists and counts do not exclude creator-role posts", () => {
  const shared = read("components/profile/ProfileShared.tsx");
  assert.doesNotMatch(shared, /\.neq\(/, "profile stats count every post");
  const content = read("components/profile/ProfileContent.tsx");
  assert.doesNotMatch(content, /creator/i, "profile timeline has no creator special case");
});

test("the official tier renders gold from badge data alone, mono-safe", () => {
  const mark = read("shared/verifiedMark.ts");
  const gold = /VERIFIED_GOLD = "(#[0-9a-f]{6})"/i.exec(mark)?.[1];
  assert.ok(gold, "VERIFIED_GOLD is defined");

  // WCAG contrast of the seal against black (mono canvas) and white.
  const luminance = (hex) => {
    const channels = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const [r, g, b] = channels.map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const ratio = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  assert.ok(ratio(gold, "#000000") >= 3, `gold on black is ${ratio(gold, "#000000").toFixed(2)}:1`);
  assert.ok(ratio(gold, "#ffffff") >= 3, `gold on white is ${ratio(gold, "#ffffff").toFixed(2)}:1`);

  const badge = read("components/verification/VerifiedBadge.tsx");
  assert.match(badge, /badgeType === "official" \? VERIFIED_GOLD/, "gold keyed to the tier");
  assert.match(badge, /badgeType === "official" \? "Official" : "Verified"/, "official label from the tier");
  assert.match(badge, /VERIFIED_WHITE/, "white tier unchanged");
  assert.match(badge, /VERIFIED_BLUE/, "blue tier unchanged");

  const membership = read("shared/membership.ts");
  assert.match(membership, /export type BadgeType = "blue" \| "white";/, "applyable tiers unchanged");
  assert.match(membership, /export type PublicBadgeType = BadgeType \| "official";/, "official is render-only data");

  const memberVerification = read("shared/member-verification.ts");
  assert.match(memberVerification, /type === "official" \|\| type === "white"/, "official is never collapsed to blue");

  const globals = read("app/globals.css");
  assert.match(globals, /\.verified-badge\.is-official \.verified-label \{\s*color: var\(--theme-text\);/, "official label ink is theme-driven (mono-safe)");
});

test("badge data flows accept the official tier and its infinite expiry", () => {
  const verification = read("lib/verification.ts");
  assert.match(verification, /row\.badge_type === "official"/, "author badge records keep official");
  assert.match(verification, /value === "infinity"/, "infinite expiry is live, not lapsed");
  const hook = read("lib/useVerifiedUsers.ts");
  assert.match(hook, /expiresAt === "infinity"/, "cached badge never expires for official");
  const recipient = read("lib/publicWhisperRecipient.ts");
  assert.match(recipient, /Promise<PublicBadgeType \| null>/, "public-link badge can be official");
});

test("badges render from tier data on search, profile and chat surfaces", () => {
  assert.match(read("components/feed/FeedSearchExplore.tsx"), /<VerifiedBadge size="compact" userId=\{person\.id\} \/>/, "search people");
  assert.match(read("components/profile/ProfileShared.tsx"), /<VerifiedBadge userId=\{userId\}/, "profile identity block");
  assert.match(read("app/chat/[conversationId]/page.tsx"), /<VerifiedBadge size="compact" userId=\{otherUserId\} \/>/, "chat header");
  assert.match(read("components/feed/FeedQuoteCard.tsx"), /<VerifiedBadge size="compact" userId=\{quoted\.author_id\} \/>/, "quoted post");
});

test("like notifications render, route to the post, and count toward the badge", () => {
  const list = read("components/NotificationActivityList.tsx");
  assert.match(list, /like: Heart/, "like icon");
  /* 202612310008 feed events get their own glyphs, not the fallback. */
  assert.match(list, /repost: Repeat2/, "repost icon");
  assert.match(list, /quote: Quote/, "quote icon");
  assert.match(list, /mention: AtSign/, "mention icon");
  for (const type of ["public_feed", "reply", "friend_request", "coin_transfer", "call", "whisper", "message", "verification"]) {
    assert.match(list, new RegExp(`${type}:`), `existing type ${type} still renders`);
  }
  for (const type of ["like", "repost", "quote", "mention"]) {
    assert.match(list, new RegExp(`row\\.type === "${type}"`),
      `${type} rows route to the post even without a stored route`);
  }
  assert.match(list, /\/public-feed\?post=/, "routing lands on the post");

  const provider = read("components/NotificationProvider.tsx");
  assert.doesNotMatch(provider, /\.eq\("type"/, "unread count has no type filter, so likes count");
  assert.match(provider, /\.eq\("is_read", false\)/, "unread count reads the notifications table");
});

test("notification toggles cover every channel, null means on, scope copy is honest", () => {
  /* Row-gating feed activity stays live with push off; core channels
     (messages/whispers/verification) gate the device alert only and the
     copy must say so — the record always lands (202612310008). */
  const rowGated = [
    ["notify_likes", "Likes"],
    ["notify_reposts", "Reposts"],
    ["notify_quotes", "Quotes"],
    ["notify_mentions", "Mentions"],
  ];
  const pushOnly = [
    ["notify_messages", "Messages"],
    ["notify_whispers", "Whispers"],
    ["notify_verification", "Verification"],
  ];
  for (const file of ["components/NotificationSettingsCard.tsx", "components/NotificationBell.tsx"]) {
    const source = read(file);
    for (const [key, label] of [...rowGated, ...pushOnly]) {
      assert.match(source, new RegExp(`"${key}"`), `${file}: ${key} preference key`);
      assert.match(source, new RegExp(`label: "${label}"`), `${file}: ${label} toggle`);
      assert.match(source, new RegExp(`${key}: true,`), `${file}: ${key} defaults on`);
    }
    for (const [key] of rowGated) {
      assert.match(source, new RegExp(`key: "${key}"[^}]*gates: "row"`),
        `${file}: ${key} gates the row, live while push is off`);
    }
    for (const [key] of pushOnly) {
      assert.match(source, new RegExp(`key: "${key}"[^}]*gates: "push"`),
        `${file}: ${key} gates push only`);
    }
    assert.match(source, /category\.gates !== "row"/,
      `${file}: only row-gating switches stay live with push off`);
    assert.match(source, /Device alerts only/, `${file}: core scope copy`);
    assert.match(source, /control the Activity\s+entry itself|control the Activity entry itself/,
      `${file}: feed scope copy`);
    /* Tiered, pre-migration-safe reads: one query per migration tier and
       null/absent reads as on. */
    assert.match(source, /PREF_TIERS/, `${file}: tiered preference select`);
    assert.match(source, /\["notify_likes"\]/, `${file}: 202612310007 tier`);
    assert.match(source, /"notify_reposts", "notify_quotes", "notify_mentions", "notify_messages", "notify_whispers", "notify_verification"/,
      `${file}: 202612310008 tier`);
    assert.match(source, /\[key\] !== false/, `${file}: null reads as on`);
  }
});
