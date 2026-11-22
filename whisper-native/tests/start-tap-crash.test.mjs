import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * THE START-TAP CRASH — the posture that must survive future passes.
 *
 * The report: a signed-out cold launch or a screen transition could end in
 * "Whisper has stopped". The SDK 53 expo-blur 14.1.x Android view sampled the
 * activity root during transitions; expo/expo#37904 fixed that in expo-blur
 * 15.0.0, used by SDK 54. SDK 55 introduced explicit Android BlurTargetView
 * targets; SDK 56 and 57 carry that live-target design forward. The regression tests below pin those refs alongside the
 * original crash guard and real-blur policy.
 *
 * So the rules this file pins, mechanically:
 *
 *  1. SDK 57 keeps the explicit BlurTargetView refs and live Dimezis
 *     blur without letting a BlurView recursively sample itself.
 *  2. The SDK 53 crash guard and the SDK 54 native fix remain regression-tested;
 *     the SDK 55+ target wiring must remain active for every Android BlurView.
 *  3. The app records where it died and reports it on the next launch, and a
 *     JS error no longer escalates to a process death. That is what makes the
 *     next report name a screen instead of a symptom.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("SDK 57 keeps live Android blur routed through explicit target refs", () => {
  const blur = read("../lib/blur.ts");
  assert.match(blur, /export const AUTH_BLUR_METHOD: BlurMethod = BLUR_METHOD/);
  assert.match(blur, /export const BLUR_METHOD: BlurMethod = "dimezisBlurView"/);
  assert.match(blur, /expo-blur 15\.0\.8/);
  assert.match(blur, /expo\/expo#37904/);
  assert.match(blur, /SDK 55 makes the Android sampling source explicit/);

  const root = read("../app/_layout.tsx");
  assert.match(root, /<BlurTargetView[\s\S]*?<Background \/>[\s\S]*?<\/BlurTargetView>/);
  assert.match(root, /<BlurTargetContext\.Provider value=\{appBlurTarget\}>/);

  const tabs = read("../app/(tabs)/_layout.tsx");
  assert.match(tabs, /<BlurTargetView ref=\{target\} style=\{styles\.screenTarget\}/);
  assert.match(tabs, /<GlassSurface[\s\S]*?material="liquid"[\s\S]*?blurTarget=\{activeScreenTarget\}/);
});

test("the auth stack declares that policy once, above every screen in it", () => {
  const layout = read("../app/(auth)/_layout.tsx");
  assert.match(layout, /import \{ AuthGlass \} from "@\/components\/ui\/AuthGlass"/);
  /* The provider wraps the Stack, so a screen added later inherits it. */
  assert.match(layout, /<AuthGlass>\s*\n\s*<Stack/);
  assert.match(layout, /<\/Stack>\s*\n\s*<\/AuthGlass>/);
  /* The first-run profile step is the same journey, one screen later. */
  const profile = read("../app/complete-profile.tsx");
  assert.match(profile, /<AuthGlass>/);
});

test("both auth glass primitives read the flow's policy, with sane fallbacks", () => {
  const glassCard = read("../components/ui/GlassCard.tsx");
  assert.match(glassCard, /const blurMethod = useAuthGlassMethod\(AUTH_BLUR_METHOD\)/);
  assert.match(glassCard, /const blurOff = blurMethod === "none" \|\| noBlur/);
  assert.match(glassCard, /blurMethod=\{blurMethod\}/);
  /* No BlurView is reachable on a "none" policy. */
  assert.doesNotMatch(glassCard, /blurMethod=\{BLUR_METHOD\}/);

  const glowInput = read("../components/ui/GlowInput.tsx");
  /* Auth fields use the separate control policy; the default auth stack uses
     tinted Views so they do not each add another blur over the outer card. */
  assert.match(glowInput, /const blurMethod = useAuthControlBlurMethod\(BLUR_METHOD\)/);
  assert.match(glowInput, /\{blurMethod === "none" \? \(/);
  assert.match(glowInput, /blurMethod=\{blurMethod\}/);

  const context = read("../components/ui/AuthGlass.tsx");
  assert.match(context, /const AuthGlassContext = createContext<AuthGlassPolicy \| null>\(null\)/);
  assert.match(context, /blurMethod = AUTH_BLUR_METHOD/);
  assert.match(context, /controlBlurMethod = "none"/);
});

test("an explicit no-blur policy never constructs the native view", () => {
  /* The SDK 55+ shim resolves the explicit target and stable blurMethod prop.
     Missing Android targets safely take the existing translucent fallback. */
  const babel = read("../babel.config.js");
  assert.match(babel, /"expo-blur": "\.\/lib\/safeBlur"/);
  assert.match(babel, /"react-native-worklets\/plugin"/);
  const shim = read("../lib/safeBlur.tsx");
  assert.match(shim, /const blurTarget = explicitTarget \?\? ambientTarget/);
  assert.match(shim, /const requested = requestedMethod \?\? legacyMethod \?\? BLUR_METHOD/);
  assert.match(shim, /Platform\.OS === "android" && requested !== "none" && !blurTarget/);
  assert.match(shim, /allowed && method !== "none" \? <NativeBlurView/);
  assert.match(shim, /export const BlurTargetView = NativeBlurTargetView/);
  /* Both native components are imported by file path so the alias cannot recurse. */
  assert.match(shim, /from "\.\.\/node_modules\/expo-blur\/build\/BlurView"/);
  assert.match(shim, /from "\.\.\/node_modules\/expo-blur\/build\/BlurTargetView"/);
});

test("the Start handler still cannot crash a release build", () => {
  const onboarding = read("../app/(auth)/onboarding.tsx");
  const handler = onboarding.slice(
    onboarding.indexOf("const start = () =>"),
    onboarding.indexOf("const styles = StyleSheet.create"),
  );
  assert.match(handler, /try \{\s*\n\s*router\.replace\(ROUTES\.SIGNUP\);/);
  assert.match(handler, /catch \{[\s\S]*router\.push\(ROUTES\.SIGNUP\);/);
  /* A second tap while the first is in flight must not stack a second push. */
  assert.match(handler, /if \(navigating\.current\) return;/);
});

test("the flight recorder is armed in the entry before Expo Router loads routes", () => {
  const entry = read("../index.js");
  assert.match(entry, /import "\.\/lib\/globalErrorHandler";[\s\S]*import "expo-router\/entry";/);
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.main, "index.js");

  const globalHandler = read("../lib/globalErrorHandler.ts");
  assert.match(globalHandler, /installGlobalErrorHandlers\(\);/);
  assert.match(globalHandler, /beginGuardedRun\(\)\.catch/);
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /const bootReport = bootReportPromise;/);
  /* The card is painted, and the report is copied for the user to send. */
  assert.match(layout, /function CrashWatch\(\)/);
  assert.match(layout, /Clipboard\.setStringAsync\(formatIncident\(previous\)\)/);
  assert.match(layout, /<CrashWatch \/>/);
});

test("release builds persist unhandled promise rejections as crash incidents", () => {
  const globalHandler = read("../lib/globalErrorHandler.ts");
  const guard = read("../lib/crashGuard.ts");
  assert.match(globalHandler, /enablePromiseRejectionTracker/);
  assert.match(globalHandler, /onUnhandled: \(_promiseId, rejection\) => captureUnhandledRejection\(rejection\)/);
  assert.match(guard, /Unhandled promise rejection:/);
});

test("a JS error is recorded and painted instead of killing the process", () => {
  const guard = read("../lib/crashGuard.ts");
  assert.match(guard, /utils\.setGlobalHandler\(\(error: unknown, isFatal\?: boolean\) => \{/);
  /* Development keeps React Native's own handler (the red box); release replaces
     it — rethrowing in release is what produces the "has stopped" dialog. */
  assert.match(guard, /if \(__DEV__\) \{\s*\n\s*previous\(error, isFatal\);/);
  /* The marker rule: only an unsettled stage counts as a crash, so swiping the
     app away from the recents screen is not reported as one. */
  assert.match(guard, /if \(!previous \|\| typeof previous\.at !== "number" \|\| previous\.settled\) return null;/);
});

test("every stage of the signed-out launch names itself", () => {
  assert.match(read("../app/(auth)/_layout.tsx"), /noteStage\(pathname\.includes\("onboarding"\) \? "welcome" : "auth"\)/);
  assert.match(read("../app/(tabs)/_layout.tsx"), /noteStage\("app"\)/);
  const guard = read("../lib/crashGuard.ts");
  const stages = guard.slice(guard.indexOf("const STAGE_LABEL"), guard.indexOf("export function stageLabel"));
  for (const stage of ["boot", "welcome", "auth", "app"]) {
    assert.ok(stages.includes(`${stage}:`), `${stage} is a labelled stage`);
  }
});

test("a normal exit is never reported as a crash, and history never seizes the screen", () => {
  const guard = read("../lib/crashGuard.ts");
  /* Leaving for the background settles the marker while JS can still write:
     a recents swipe or a low-memory kill of a backgrounded app is the OS
     closing the app, not the app stopping. Foregrounding re-arms it, so a
     genuine in-use death is still caught. This is the fix for the recurring
     full-screen "hit a bump" on an app that had not crashed. */
  assert.match(guard, /AppState\.addEventListener\("change"/);
  assert.match(guard, /if \(next === "active"\) \{\s*\n\s*\/\* Back in use/);
  assert.match(guard, /writeMarker\(true\);\s*\n\s*\}\s*\n\s*\} catch/);
  assert.match(guard, /installAppStateWatch\(\);\s*\n\s*writeMarker\(false\);/);
  /* The wording no longer claims to know how long a screen was open: `at`
     is when the stage was entered, so the report says how far the launch
     got. */
  assert.match(guard, /startup completion was not recorded/);
  assert.match(guard, /does not confirm a crash/);
  assert.doesNotMatch(guard, /after that screen opened/);

  /* And even a real previous-run incident is announced, not imposed: only an
     error caught in THIS run may cover the app. */
  const layout = read("../app/_layout.tsx");
  assert.match(layout, /if \(!incident \|\| incident\.kind !== "js"\) return null;/);
});

