import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const badge = read("../components/VerifiedBadge.tsx");

test("the shared native verified mark is a premium rosette, never a check-in-circle", () => {
  assert.match(badge, /VERIFIED_MARK_PATH/);
  assert.match(badge, /fillRule="evenodd"/);
  assert.match(badge, /badgeType === "white" \? VERIFIED_WHITE : VERIFIED_BLUE/);
  assert.doesNotMatch(badge, /LinearGradient|Stop|strokeWidth/);
  assert.match(badge, /Blue badge verified on Whisper/);
  assert.match(badge, /White badge verified on Whisper/);
  // A stale cached `type` must not keep a lapsed badge visible: only the live
  // resolved tier may render for a user id, and no caller can force a tier.
  assert.match(badge, /if \(!badgeType\) return null;/);
  assert.doesNotMatch(badge, /official\?: boolean|official = false/);
  assert.match(badge, /const badgeType = userId \? resolvedType : type/);
  assert.doesNotMatch(badge, /<Circle\b|checkmark-circle|Ionicons/);
});

test("verified user surfaces use the same native seal", () => {
  const surfaces = [
    "../components/feed/FeedCard.tsx",
    "../components/feed/FeedDrawer.tsx",
    "../components/home/HomeHero.tsx",
    "../components/friends/FriendRequestsCard.tsx",
    "../components/friends/OnlineNowRail.tsx",
    "../app/(tabs)/discover.tsx",
    "../screens/InboxScreen.tsx",
    "../app/conversation.tsx",
    "../app/friends.tsx",
    "../app/whisper-detail.tsx",
    "../screens/profile/ProfileScreen.tsx",
  ];

  for (const path of surfaces) {
    assert.match(read(path), /@\/components\/VerifiedBadge/, `${path} should use the shared badge`);
  }
  assert.match(read("../components/profile/CoverBanner.tsx"), /export \{ VerifiedBadge \}/);
  assert.match(read("../components/feed/HomeWindow.tsx"), /<AnonymousLinkHero/);
  assert.doesNotMatch(read("../components/feed/FeedCard.tsx"), /function VerifiedSeal/);
  assert.doesNotMatch(read("../app/(tabs)/discover.tsx"), /function VerifiedSeal/);
});

/* ------------------------------------------------------------------ */
/* The official tier — the same flat rosette, in shared gold           */
/* ------------------------------------------------------------------ */

test("the official tier wears the shared gold rosette, not a separate seal", () => {
  /* One seal geometry for every tier, shared verbatim with the web through
     shared/verifiedMark.ts; the tier alone picks the fill. There is no
     separate official-badge component to drift from it. */
  assert.match(badge, /VERIFIED_GOLD/);
  assert.match(badge, /fill=\{VERIFIED_GOLD\} fillRule="evenodd" clipRule="evenodd"/);
  assert.doesNotMatch(badge, /LinearGradient|OfficialBadge|SEAL_PATH/);
  const shared = read("../../shared/verifiedMark.ts");
  assert.match(shared, /export const VERIFIED_GOLD = "#d97706";/);
  /* The word beside the seal takes the theme ink, never a fixed colour one
     canvas could swallow. */
  assert.match(badge, /officialLabel: \{\s*color: COLORS\.text,/);
  assert.match(badge, />\s*Official\s*<\/Text>/);
  assert.match(badge, /"Official account badge"/);
});

test("the gold official seal comes from badge-tier data alone", () => {
  /* A handle is a string an account can hold and change, and a legacy post
     role is not an identity. The profile asks VerifiedBadge to resolve the
     server tier for the account; gold appears only for `official`. */
  const profileScreen = readFileSync(new URL("../screens/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  assert.match(profileScreen, /<VerifiedBadge size=\{18\} userId=\{resolvedId\} \/>/);
  assert.doesNotMatch(profileScreen, /official=\{|isCreatorPost|officialIdentity/);
  assert.doesNotMatch(profileScreen, /username\?\.toLowerCase\(\) === "whisper"/);
  const feed = readFileSync(new URL("../lib/feed.ts", import.meta.url), "utf8");
  assert.doesNotMatch(feed, /isCreatorPost|whisper_creator|OFFICIAL_IDENTITY/);
  const verification = read("../lib/verification.ts");
  assert.match(verification, /export type PublicBadgeType = BadgeType \| "official";/);
  assert.match(verification, /normalizeBadgeType/);
});
