import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * INSTANT OPEN — 2026-12-31.
 *
 * Owner instruction: "super speed fast performance like WhatsApp; remove the
 * loading splash screen, app opens immediately" — superseding the deliberate
 * five-second splash floor. These pins keep the launch path free of
 * artificial delay and keep non-first-frame work off it, so a later refactor
 * cannot quietly reintroduce either.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("session restore is parallel and logged-out never waits on the network", () => {
  const session = read("../lib/session.tsx");
  const restore = read("../lib/sessionRestore.ts");
  const secure = read("../lib/localFirst/secureSession.ts");
  /* Primary + mirror + logout marker read together, chunks in parallel:
     no serialized bridge-trip chain on the cold-start path. */
  assert.match(restore, /Promise\.all\(\[/);
  assert.match(secure, /const chunks = await Promise\.all\(/);
  assert.match(session, /const \[explicitLogout, storedResult\] = await Promise\.all\(/);
  /* No stored session → loading releases immediately; the network answer
     still lands late through settle()/onAuthStateChange. */
  assert.match(session, /LOGGED OUT OPENS IMMEDIATELY/);
  assert.match(session, /\} else \{\s*\/\* LOGGED OUT OPENS IMMEDIATELY\.[\s\S]*?setLoading\(false\);/);
  /* Device-session entry is idle-deferred; release stays immediate. */
  assert.match(session, /const idle = scheduleIdleTask\(\(\) => \{\s*void enterDeviceSession\(userId\)/);
  assert.match(session, /void releaseDeviceSession\(previous, \{ revokeToken: false \}\)/);
});

test("theme settles synchronously from MMKV; account reconcile is background", () => {
  const provider = read("../lib/ThemeProvider.tsx");
  assert.match(provider, /normalizePreference\(kvGet\(STORAGE_KEY\)\) \?\? "dark"/);
  assert.match(provider, /ready: true/);
  assert.doesNotMatch(provider, /LOCAL_THEME_BUDGET|THEME_FAIL_OPEN|isThemeHydrated/);
  /* getSession is only reached inside the background reconciliation. */
  assert.match(provider, /reconcileAccountTheme\(userId, storedPreference\)/);
});

test("launch effects are idle-deferred; senders and listeners register immediately", () => {
  const layout = read("../app/_layout.tsx");
  /* Google config, login-activity insert, prefs/intents hydration. */
  assert.match(layout, /scheduleIdleTask\(\(\) => \(require\("@\/lib\/googleAuth"\)[\s\S]{0,80}?\.configureGoogleSignIn\(\)\)/);
  assert.match(layout, /scheduleIdleTask\(\(\) => \(require\("@\/lib\/loginActivity"\)[\s\S]{0,80}?\.recordLoginLaunch\(userId\)\)/);
  assert.match(layout, /const idle = scheduleIdleTask\(\(\) => \{\s*void loadIntents\(\);\s*void loadHapticsPreference\(\);\s*void loadAnimatedEmojiPreference\(\);/);
  /* Outbox sender registers now; load/flush rides idle. */
  const senderAt = layout.indexOf("registerOutboxSender");
  const startAt = layout.indexOf("stop = startOutbox()");
  assert.ok(senderAt >= 0 && startAt > senderAt, "sender first, flush deferred");
  assert.match(layout, /const idle = scheduleIdleTask\(\(\) => \{\s*void loadOutbox\(\);/);
  /* Notification-response listener stays immediate; CallKeep registers
     the moment a user id is known (phase 4 lazy call graph). */
  assert.match(read("../components/LazyRootOverlays.tsx"), /setupCallKeep\(\);/);
  assert.match(layout, /return handleNotificationResponse\(/);
  /* No unused heavy imports on the launch graph. */
  assert.doesNotMatch(layout, /from "@\/lib\/dms"|import \* as Clipboard/);
  assert.match(layout, /require\("expo-clipboard"\)/);
});

test("private sync and DB prewarm start after the first frame", () => {
  const runtime = read("../components/LocalFirstRuntime.tsx");
  const idleAt = runtime.indexOf("const startIdle = scheduleIdleTask");
  assert.ok(idleAt >= 0);
  for (const call of ["prewarmLocalDatabase(userId)", "startPrivateSync(userId)", "registerBackgroundSync()"]) {
    assert.ok(runtime.indexOf(call) > idleAt, `${call} is inside the idle start`);
  }
  /* Restore prompt state still subscribes immediately. */
  assert.ok(runtime.indexOf("subscribeLocal(userId, refresh)") < idleAt);
});

test("mustChangePassword is MMKV-cached with background revalidate", () => {
  const flag = read("../lib/passwordFlag.ts");
  assert.match(flag, /must-change-password:\$\{userId\}/, "keyed by userId — no account-switch leak");
  assert.match(flag, /REVALIDATE_AFTER_MS/);
  assert.match(flag, /void fetchFlag\(userId\);/, "stale cache revalidates in background");
  assert.match(flag, /options\.force/);
  /* After-auth routing forces a fresh answer; the route-change gate uses
     the cache. Clearing the flag on-device updates the cache first. */
  assert.match(read("../lib/profile.ts"), /mustChangePassword\(userId, \{ force: true \}\)/);
  assert.match(read("../app/change-password.tsx"), /noteMustChangePassword\(user\.id, false\)/);
});

test("feed preview and account sync-seed from MMKV, keyed by userId", () => {
  const cache = read("../lib/offlineCache.ts");
  /* Sync seed, now TTL-aware: freshSeed is the same MMKV peek plus the
     caller's max-age gate (phase 3 home-preview TTL). */
  assert.match(cache, /const \[seed\] = useState\(\(\) => freshSeed\(activeKey\)\);/);
  assert.match(cache, /const entry = seedKey \? peekCacheSync<T>\(seedKey\) : null;/);
  assert.match(cache, /useState<T \| null>\(seed\?\.data \?\? null\)/);
  /* Key switch reseeds from the new key only — never the old account's rows. */
  assert.match(cache, /const nextSeed = freshSeed\(activeKey\);/);
  const feed = read("../app/(tabs)/feed.tsx");
  assert.match(feed, /peekCacheSync<FeedPost\[\]>\(homePreviewKey\(userId, previewSort\)\)/);
  const account = read("../lib/account.ts");
  assert.match(account, /peekCacheSync<CachedAccount>\(accountCacheKey\(userId\)\)/);
});

test("consent waits for the painted destination, outro retained", () => {
  const gate = read("../components/TermsGate.tsx");
  assert.match(gate, /useFirstFramePainted/);
  assert.match(gate, /firstFramePainted && onDestination/);
  assert.match(gate, /<MotionPresence>\{show && login \? <TermsModal/);
  assert.doesNotMatch(gate, /useSplashPhase|splashPhase|lib\/startup/);
  const firstFrame = read("../lib/firstFrame.ts");
  assert.match(firstFrame, /export function markFirstFramePainted/);
  assert.match(firstFrame, /export function useFirstFramePainted/);
});
