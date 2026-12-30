import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (p) => readFileSync(new URL(p, import.meta.url), "utf8");

/* Item 4 — lazy root graphs. */
test("root layout does not statically import call/prompt/AI/drawer graphs", () => {
  const layout = read("../app/_layout.tsx");
  for (const banned of [
    'from "@/components/calls/CallSessionProvider"',
    'from "@/components/BackgroundPresencePrompt"',
    'from "@/components/BanGate"',
    'from "@/components/AnnouncementPrompt"',
    'from "@/components/membership/PremiumExpirationReminder"',
    'from "@/components/TermsGate"',
    'from "@/components/SocialFollowPrompt"',
    'from "@/components/TypingSparks"',
    'from "@/components/feed/FeedDrawer"',
    'from "@/components/UpdateReadyPrompt"',
    'from "@/lib/calls/callKeep"',
    "webrtcStub",
  ]) {
    assert.ok(!layout.includes(banned), `root must not import ${banned}`);
  }
  const imports = layout.split("\n").filter((line) => line.startsWith("import ")).length;
  assert.ok(imports <= 64, `root static imports reduced (now ${imports}, was 74)`);
  assert.match(layout, /LazySignedInOverlays/);
});

test("call graph loads behind sign-in, prompts on idle, logged-out evaluates none", () => {
  const lazy = read("../components/LazyRootOverlays.tsx");
  assert.match(lazy, /if \(!userId\) \{\s*\n\s*setGraphs\(null\);/);
  assert.match(lazy, /require\("@\/components\/calls\/CallSessionProvider"\)/);
  assert.match(lazy, /setupCallKeep\(\)/);
  assert.match(lazy, /scheduleIdleTask\(\(\) => \{\s*\n\s*setPrompts/);
  const ai = read("../components/GlobalWhispersAi.tsx");
  assert.doesNotMatch(ai, /^import \{ WhispersAi \}/m);
  assert.match(ai, /scheduleIdleTask\(\(\) => \{ loadWhispersAi\(\); \}\)/, "idle prefetch after sign-in");
});

/* Item 9 — session split, blur gate, drawDistance. */
test("identity consumers do not subscribe to token refreshes", () => {
  const session = read("../lib/session.tsx");
  assert.match(session, /SessionIdentityContext/);
  assert.match(session, /export function useUserId/);
  assert.match(session, /stableUserRef/, "user object stabilized across refresh");
  const layout = read("../app/_layout.tsx");
  assert.doesNotMatch(layout, /const \{ userId \} = useSession\(\)/);
});

test("BlurView subscribes to a boolean, not the router", () => {
  const blur = read("../lib/safeBlur.tsx");
  assert.doesNotMatch(blur, /usePathname\(\)/);
  assert.match(blur, /export function noteGlassPathname/);
  assert.match(blur, /useSyncExternalStore/);
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /noteGlassPathname\(pathname\)/);
});

test("home and notifications lists declare drawDistance", () => {
  assert.match(read("../app/(tabs)/feed.tsx"), /drawDistance=\{FEED_BUDGET\.drawDistance\}/);
  const notifications = read("../app/(tabs)/notifications.tsx");
  assert.equal((notifications.match(/drawDistance=\{600\}/g) || []).length, 2);
});
