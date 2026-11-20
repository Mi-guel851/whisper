import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const badge = read("../components/VerifiedBadge.tsx");

test("the shared native verified mark is a premium rosette, never a check-in-circle", () => {
  assert.match(badge, /const SEAL_PATH\s*=/);
  assert.match(badge, /M7\.6 12\.5 10\.7 15\.6 16\.6 9/);
  assert.match(badge, /badgeType === "white" \? "#ffffff" : "#38bdf8"/);
  assert.match(badge, /badgeType === "white" \? "#f1f5f9" : "#3b82f6"/);
  assert.match(badge, /badgeType === "white" \? "#cbd5e1" : "#2563eb"/);
  assert.match(badge, /Blue badge verified on Whisper/);
  assert.match(badge, /White badge verified on Whisper/);
  // A stale cached `type` must not keep a lapsed badge visible: only the live
  // resolved record (or the separate official mark) may render for a user id.
  assert.match(badge, /if \(userId && !resolvedType && !official\) return null;/);
  assert.match(badge, /const badgeType = resolvedType \?\? type/);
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
    "../app/(tabs)/dms.tsx",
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
/* The official mark — parity with the web's seal                      */
/* ------------------------------------------------------------------ */

const official = read("../components/OfficialBadge.tsx");
const webBadge = read("../../components/feed/OfficialBadge.tsx");
const webStyles = read("../../app/globals.css");

/** A seal path reduced to pure geometry: quotes, `+` joins and every whitespace
 *  character removed, so the comparison survives a reflow of the literal. */
const sealGeometry = (source, where) => {
  const match = source.match(/SEAL_PATH\s*=\s*"([\s\S]*?)";/);
  assert.ok(match, `${where} still declares a seal path`);
  return match[1].replace(/["+]/g, "").replace(/\s+/g, "");
};

const webSealPath = sealGeometry(webBadge, "the web badge");

test("official posts wear the web's gold seal, not a star", () => {
  /* Identity is one thing in two clients: the same sixteen-scallop geometry,
     the same four stops, the same check, the same amber label. Anything the
     site changes here has to be changed here too — this test says so. */
  assert.equal(sealGeometry(official, "the native badge"), webSealPath);
  assert.ok(webSealPath.length > 250, "the seal path is the real sixteen-scallop outline");

  for (const [offset, stop] of [["0", "#FEF3C7"], ["0.34", "#FCD34D"], ["0.68", "#F59E0B"], ["1", "#B45309"]]) {
    assert.match(
      official,
      new RegExp(`offset="${offset.replace(".", "\\.")}" stopColor="${stop}"`),
      `the seal keeps the web's ${stop} stop at ${offset}`
    );
  }

  assert.match(official, /stroke="#fffdf7"/);
  assert.match(official, /strokeWidth=\{2\.5\}/);
  /* `.official-seal` is 16px, 14px compact, 18px at md; `.official-label` is an
     uppercase 10px/900 amber — the same two readings as `.official-*`. */
  assert.match(official, /SEAL_SIZE: Record<"compact" \| "sm" \| "md", number> = \{ compact: 14, sm: 16, md: 18 \}/);
  assert.match(official, /color: "#f59e0b"/);
  assert.match(official, /fontSize: 10, fontWeight: "900", letterSpacing: 0\.3, textTransform: "uppercase"/);
  assert.match(webStyles, /\.official-label \{\s*color: #f59e0b;/);
  assert.doesNotMatch(official, /★|#FFD700/);
});

test("the official identity routes through that one seal", () => {
  /* `VerifiedBadge` is what every surface already imports, so the official
     reading delegates there rather than being redrawn per screen. */
  assert.match(badge, /return <OfficialBadge size=\{badgeSize >= 18 \? "md" : "sm"\} label=\{label\} \/>;/);
  assert.match(badge, /import OfficialBadge from "@\/components\/OfficialBadge"/);
  assert.doesNotMatch(badge, /rgba\(255,215,0,0\.15\)|#FFD700/);
});

test("the gold official seal is not inferred from a username", () => {
  /* A handle is a string an account can hold and change. The official identity
     is server-decided: `public_feed_posts.author_role` can only be
     `whisper_creator` when the author's confirmed email is on the creator
     allowlist (BEFORE trigger, frozen after insert). The profile reads that
     flag; it must never go back to comparing the username. */
  const profileScreen = readFileSync(new URL("../screens/profile/ProfileScreen.tsx", import.meta.url), "utf8");
  assert.match(profileScreen, /const officialIdentity = useMemo\(\(\) => posts\.some\(isCreatorPost\), \[posts\]\);/);
  assert.match(profileScreen, /<VerifiedBadge size=\{18\} official=\{officialIdentity\} userId=\{resolvedId\} \/>/);
  assert.match(profileScreen, /<VerifiedBadge size=\{22\} official=\{officialIdentity\} userId=\{resolvedId\} \/>/);
  assert.doesNotMatch(profileScreen, /official=\{true\}/, "never a hardcoded seal");
  assert.doesNotMatch(profileScreen, /username\?\.toLowerCase\(\) === "whisper"/);
  const feed = readFileSync(new URL("../lib/feed.ts", import.meta.url), "utf8");
  assert.match(feed, /export function isCreatorPost\(post: Pick<FeedPost, "author_role">\): boolean/);
  assert.match(feed, /post\.author_role === "whisper_creator"/);
});
