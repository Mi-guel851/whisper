import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  APP_LOCK_OFF,
  APP_LOCK_TIMEOUTS,
  appLockAppliesTo,
  appLockInitialRuntime,
  appLockOnBackground,
  appLockOnForeground,
  appLockOnPromptResult,
  appLockOnPromptStart,
  appLockPromptMessage,
  appLockPromptOutcome,
  appLockReset,
  appLockSettingIsStale,
  appLockShieldVisible,
  biometricLabel,
  biometricUnavailableReason,
  canEnableAppLock,
  parseAppLockSetting,
  serializeAppLockSetting,
} from "../lib/appLockCore.ts";

/**
 * BIOMETRIC APP LOCK.
 *
 * The lock decides whether a person sees their chats, so the transitions
 * are pinned here: timing windows, cold start, cancel-stays-locked,
 * credential fallback, logout/account-switch clearing, and the
 * no-biometrics states that must disable the toggle instead of trapping
 * anyone. Wiring checks pin the root overlay, the guarded native module,
 * and the settings gate.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

const OWNER = "user-owner";
const OTHER = "user-other";
const on = (timeout = "immediately") => ({ enabled: true, timeout, ownerId: OWNER });

test("setting round-trips; malformed records read as OFF, never as a trap", () => {
  assert.deepEqual(parseAppLockSetting(serializeAppLockSetting(on("15m"))), on("15m"));
  assert.deepEqual(parseAppLockSetting(null), APP_LOCK_OFF);
  assert.deepEqual(parseAppLockSetting("not json"), APP_LOCK_OFF);
  assert.deepEqual(parseAppLockSetting("{}"), APP_LOCK_OFF);
  /* Enabled with no owner cannot be attributed — corrupt, stay off. */
  assert.deepEqual(
    parseAppLockSetting(JSON.stringify({ enabled: true, timeout: "1m", ownerId: null })),
    APP_LOCK_OFF,
  );
  /* Unknown timeout falls back to the WhatsApp default: immediately. */
  assert.equal(
    parseAppLockSetting(JSON.stringify({ enabled: true, timeout: "weekly", ownerId: OWNER })).timeout,
    "immediately",
  );
  assert.deepEqual(APP_LOCK_TIMEOUTS.map((o) => o.id), ["immediately", "1m", "15m", "1h"]);
});

test("the lock only ever gates its owner — signed-out and other accounts are free", () => {
  assert.equal(appLockAppliesTo(on(), OWNER), true);
  assert.equal(appLockAppliesTo(on(), OTHER), false);
  assert.equal(appLockAppliesTo(on(), null), false);
  assert.equal(appLockAppliesTo(APP_LOCK_OFF, OWNER), false);
});

test("logout / account switch makes the setting stale so it is cleared", () => {
  assert.equal(appLockSettingIsStale(on(), null, false), true);
  assert.equal(appLockSettingIsStale(on(), OTHER, false), true);
  assert.equal(appLockSettingIsStale(on(), OWNER, false), false);
  /* Cold-start session read still loading: the owner is not known yet. */
  assert.equal(appLockSettingIsStale(on(), null, true), false);
  assert.equal(appLockSettingIsStale(APP_LOCK_OFF, null, false), false);
  assert.deepEqual(appLockReset(), { locked: false, backgroundedAt: null, prompting: false });
});

test("cold start starts locked when the lock applies, whatever the timeout", () => {
  assert.equal(appLockInitialRuntime(true).locked, true);
  assert.equal(appLockInitialRuntime(false).locked, false);
});

test("lock timing: background stay must reach the chosen window", () => {
  const t0 = 1_000_000;
  for (const [timeout, away, expected] of [
    ["immediately", 0, true],
    ["immediately", 1, true],
    ["1m", 59_999, false],
    ["1m", 60_000, true],
    ["15m", 14 * 60_000, false],
    ["15m", 15 * 60_000, true],
    ["1h", 59 * 60_000, false],
    ["1h", 60 * 60_000, true],
  ]) {
    const backgrounded = appLockOnBackground(appLockReset(), t0);
    const returned = appLockOnForeground(backgrounded, on(timeout), true, t0 + away);
    assert.equal(returned.locked, expected, `${timeout} after ${away}ms`);
    assert.equal(returned.backgroundedAt, null);
  }
  /* A clock that went backwards is not evidence of a short stay. */
  const backgrounded = appLockOnBackground(appLockReset(), t0);
  assert.equal(appLockOnForeground(backgrounded, on("1h"), true, t0 - 5_000).locked, true);
  /* Not applicable (signed out / other account): never locks. */
  assert.equal(appLockOnForeground(backgrounded, on(), false, t0 + 999_999).locked, false);
});

test("prompting flaps do not re-arm; cancel stays locked; success unlocks", () => {
  const prompting = appLockOnPromptStart({ locked: true, backgroundedAt: null, prompting: false });
  /* The OS prompt backgrounds the app on some devices — that flap must not
     stamp a background time that re-locks after a successful unlock. */
  assert.equal(appLockOnBackground(prompting, 123).backgroundedAt, null);
  assert.deepEqual(appLockOnPromptResult(prompting, false), {
    locked: true,
    backgroundedAt: null,
    prompting: false,
  });
  assert.deepEqual(appLockOnPromptResult(prompting, true), appLockReset());
});

test("prompt outcomes: cancel is silent, everything else points at the credential", () => {
  assert.equal(appLockPromptOutcome({ success: true }), "unlocked");
  assert.equal(appLockPromptOutcome({ success: false, error: "user_cancel" }), "cancelled");
  assert.equal(appLockPromptOutcome({ success: false, error: "system_cancel" }), "cancelled");
  assert.equal(appLockPromptOutcome({ success: false, error: "not_enrolled" }), "unavailable");
  assert.equal(appLockPromptOutcome({ success: false, error: "passcode_not_set" }), "unavailable");
  assert.equal(appLockPromptOutcome({ success: false, error: "lockout" }), "lockout");
  assert.equal(appLockPromptOutcome({ success: false, error: "authentication_failed" }), "failed");
  assert.equal(appLockPromptMessage("cancelled"), null);
  for (const outcome of ["lockout", "unavailable", "failed"]) {
    assert.match(appLockPromptMessage(outcome), /PIN, pattern or password/);
  }
});

test("privacy shield covers background and locked, never the unlocked foreground", () => {
  assert.equal(appLockShieldVisible({ applies: true, locked: false, appState: "background" }), true);
  assert.equal(appLockShieldVisible({ applies: true, locked: false, appState: "inactive" }), true);
  assert.equal(appLockShieldVisible({ applies: true, locked: true, appState: "active" }), true);
  assert.equal(appLockShieldVisible({ applies: true, locked: false, appState: "active" }), false);
  assert.equal(appLockShieldVisible({ applies: false, locked: true, appState: "background" }), false);
});

test("no-biometrics states disable enabling and explain themselves", () => {
  const ready = { moduleAvailable: true, hasHardware: true, enrolled: true, kinds: ["face"] };
  assert.equal(canEnableAppLock(ready), true);
  assert.equal(biometricUnavailableReason(ready, "ios"), null);
  assert.equal(biometricLabel(ready, "ios"), "Face ID");
  assert.equal(biometricLabel(ready, "android"), "Face unlock");
  assert.equal(
    biometricLabel({ ...ready, kinds: ["fingerprint"] }, "ios"),
    "Touch ID",
  );
  assert.equal(
    biometricLabel({ ...ready, kinds: ["fingerprint"] }, "android"),
    "Fingerprint",
  );

  const noModule = { moduleAvailable: false, hasHardware: false, enrolled: false, kinds: [] };
  assert.equal(canEnableAppLock(noModule), false);
  assert.match(biometricUnavailableReason(noModule, "android"), /app update/);

  const noHardware = { moduleAvailable: true, hasHardware: false, enrolled: false, kinds: [] };
  assert.equal(canEnableAppLock(noHardware), false);
  assert.match(biometricUnavailableReason(noHardware, "android"), /doesn't have biometric hardware/);

  const notEnrolled = { moduleAvailable: true, hasHardware: true, enrolled: false, kinds: ["fingerprint"] };
  assert.equal(canEnableAppLock(notEnrolled), false);
  assert.match(biometricUnavailableReason(notEnrolled, "android"), /Settings first/);
  assert.match(biometricUnavailableReason(notEnrolled, "ios"), /iOS Settings first/);
});

test("wiring: guarded native module, credential fallback, no-trap on old binaries", () => {
  const runtime = read("../lib/appLock.ts");
  /* Guarded require: an older binary without the module degrades, not crashes. */
  assert.match(runtime, /require\("expo-local-authentication"\)/);
  assert.match(runtime, /biometricModuleAvailable\(\)/);
  /* Device credential fallback stays enabled — the owner can never be locked out. */
  assert.match(runtime, /disableDeviceFallback: false/);
  assert.doesNotMatch(runtime, /disableDeviceFallback: true/);
  /* Single-flight prompt. */
  assert.match(runtime, /if \(promptInFlight\) return promptInFlight;/);
  /* Stale setting cleared on logout/account switch. */
  assert.match(runtime, /appLockSettingIsStale\(setting, userId, false\)/);
});

test("wiring: root overlay above content, call surface exempt, zero cost when off", () => {
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /<AppLockOverlay \/>/);
  assert.match(layout, /syncAppLockSession\(userId, loading\)/);
  assert.match(layout, /syncAppLockAppState\(state\)/);

  const overlay = read("../components/AppLockOverlay.tsx");
  assert.match(overlay, /if \(!shieldVisible\) return null;/);
  assert.match(overlay, /pathname\.startsWith\("\/call\/"\)/);
  assert.match(overlay, /preventScreenCaptureAsync\(CAPTURE_KEY\)/);
  assert.match(overlay, /brand-mark\.png/);
  assert.match(overlay, /accessibilityViewIsModal=\{locked\}/);
});

test("wiring: settings toggle is prompt-gated both ways, timing options present", () => {
  const settings = read("../app/settings.tsx");
  assert.match(settings, /title="Privacy & security"/);
  assert.match(settings, /<BiometricLockSettings \/>/);

  const component = read("../components/BiometricLockSettings.tsx");
  assert.match(component, /promptBiometricUnlock\(/);
  assert.match(component, /canEnableAppLock\(capability\)/);
  assert.match(component, /APP_LOCK_TIMEOUTS\.map/);
  /* Enable records the owner; disable only after the prompt above succeeds. */
  assert.match(component, /enableAppLock\(userId, setting\.timeout\)/);
  assert.match(component, /disableAppLock\(\)/);
});

test("native config: dependency + Face ID permission are declared", () => {
  const pkg = JSON.parse(read("../package.json"));
  assert.match(pkg.dependencies["expo-local-authentication"], /57\./);
  const appJson = JSON.parse(read("../app.json"));
  const plugin = appJson.expo.plugins.find(
    (entry) => Array.isArray(entry) && entry[0] === "expo-local-authentication",
  );
  assert.ok(plugin, "expo-local-authentication config plugin present");
  assert.match(plugin[1].faceIDPermission, /Face ID/);
});
