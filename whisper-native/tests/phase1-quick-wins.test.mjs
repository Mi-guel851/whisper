import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

/* PHASE 1 QUICK WINS (2026-12-31) — the invariants behind each fix, pinned so
   a later refactor cannot quietly reintroduce the slow path. */

test("(a) logout navigates same-frame, cleanup runs behind the welcome page", () => {
  const session = read("lib/session.tsx");
  const signOut = session.slice(session.indexOf("const signOut = useCallback"));
  const navigate = signOut.indexOf('router.replace("/(auth)/onboarding"');
  const dismiss = signOut.indexOf("router.dismissAll()");
  const release = signOut.indexOf("releaseDeviceSession(userId, { revokeToken: true })");
  const auth = signOut.indexOf("supabase.auth.signOut");
  assert.ok(dismiss >= 0 && dismiss < navigate, "stack dismissed before welcome replace: Back cannot re-enter tabs");
  assert.ok(navigate < release && release < auth, "navigation first, then device release, then auth sign-out");
  assert.match(signOut, /void \(async \(\) => \{/, "cleanup is background, not awaited by navigation");
  assert.match(signOut, /generation !== authGeneration\.current/, "a new sign-in supersedes stale cleanup");
  assert.doesNotMatch(signOut, /router\.dismissTo\(/, "dismissTo could leave the tab shell underneath");
});

test("(a) RootShell signed-out gate replaces any shell standing without a session", () => {
  const layout = read("app/_layout.tsx");
  assert.match(layout, /SIGNED_OUT_SEGMENTS = new Set\(\["", "index", "\(auth\)"/);
  const gate = layout.slice(layout.indexOf("THE SIGNED-OUT GATE"));
  assert.match(gate.slice(0, 900), /if \(loading \|\| userId\) return;/);
  assert.match(gate.slice(0, 900), /router\.dismissAll\(\)/);
  assert.match(gate.slice(0, 900), /router\.replace\("\/\(auth\)\/onboarding"/);
});

test("(c) blur is scrim-first, deferred, lower radius, no re-capture remount", () => {
  const host = read("components/PopupBackdropHost.tsx");
  assert.doesNotMatch(host, /setCapture|\[capture,/, "the 180ms re-capture remount is gone");
  assert.match(host, /BLUR_DELAY_MS = 240/);
  assert.match(host, /BLUR_INTENSITY = 10/);
  assert.match(host, /styles\.scrim/, "plain scrim paints first");
  assert.match(host, /blurReady \? \(/, "blur mounts only once seated");
  assert.match(host, /NativeBlurView/, "the native RenderEffect view is wired");
  assert.match(host, /blurTargetTag/, "Android frosts the app-content target");
  assert.match(host, /autoUpdate=\{false\}/, "fallback capture stays one-shot");
});

test("(d) LocalFirstRuntime only reacts to the restore record", () => {
  const runtime = read("components/LocalFirstRuntime.tsx");
  assert.match(runtime, /change\.kind === "kv" && change\.key === "restore"/);
  assert.doesNotMatch(runtime, /subscribeLocal\(userId, refresh\)/, "no unfiltered listener");
  assert.match(runtime, /if \(reading\) \{ queued = true; return; \}/, "bursts coalesce to one trailing read");
});

test("(e) badge refresh has a TTL; realtime and mutations force", () => {
  const badges = read("lib/badges.ts");
  assert.match(badges, /BADGE_REFRESH_TTL_MS = 15_000/);
  assert.match(badges, /!options\?\.force && lastRefreshFor === userId/);
  assert.match(badges, /scheduleBadgeRefresh[\s\S]*?refreshBadges\(userId, \{ force: true \}\)/);
  const home = read("app/(tabs)/feed.tsx");
  assert.doesNotMatch(home, /fetchUnreadCount/, "home no longer duplicates the unread fetch");
  assert.match(home, /useBadges\(\)\.unreadAlerts/);
  const notifications = read("app/(tabs)/notifications.tsx");
  assert.match(notifications, /refreshBadges\(userId, \{ force: true \}\)/, "mark-read/delete force a recount");
});

test("(f) notifications cache peek+parse is out of the render body", () => {
  const screen = read("app/(tabs)/notifications.tsx");
  assert.match(screen, /const \[seededActivity\] = useState<ActivityCache \| null>\(\(\) =>/);
  assert.doesNotMatch(screen, /const seededActivity = activityKey \? peekCacheSync/);
});

test("(h) feed engagement return and home header/footer are memoized", () => {
  const engagement = read("lib/useFeedEngagement.ts");
  assert.match(engagement, /return useMemo\(\(\) => \(\{/);
  assert.match(engagement, /store\.get\(post\.id\)/, "toggleLike identity survives count changes");
  const home = read("app/(tabs)/feed.tsx");
  for (const name of ["chrome", "homeSections", "footer"]) {
    assert.match(home, new RegExp(`const ${name} = useMemo\\(\\(\\) => \\(`), `${name} memoized`);
  }
});
