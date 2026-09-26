import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const badge = read("../components/VerifiedBadge.tsx");

test("the shared native verified mark is a premium rosette, never a check-in-circle", () => {
  assert.match(badge, /const SEAL_PATH\s*=/);
  assert.match(badge, /M7\.6 12\.5 10\.7 15\.6 16\.6 9/);
  assert.match(badge, /#c084fc[\s\S]*#8b5cf6[\s\S]*#6d28d9/);
  assert.match(badge, /Verified on Whisper/);
  assert.doesNotMatch(badge, /<Circle\b|checkmark-circle|Ionicons/);
});

test("verified user surfaces use the same native seal", () => {
  const surfaces = [
    "../components/feed/FeedCard.tsx",
    "../components/feed/FeedDrawer.tsx",
    "../components/home/HomeHero.tsx",
    "../components/friends/FriendRequestsCard.tsx",
    "../components/friends/OnlineNowRail.tsx",
    "../components/SendWhisperCard.tsx",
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
  assert.match(read("../components/feed/HomeWindow.tsx"), /<HomeHero[^>]*verified=\{verified\}/);
  assert.doesNotMatch(read("../components/feed/FeedCard.tsx"), /function VerifiedSeal/);
  assert.doesNotMatch(read("../app/(tabs)/discover.tsx"), /function VerifiedSeal/);
});
