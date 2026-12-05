import { readFileSync as readCurrentFile } from "node:fs";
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

test("blur is the platform's own GPU effect, with no sampled-snapshot backend left", () => {
  /* THE CRASH THIS FILE WAS WRITTEN FOR IS STRUCTURALLY GONE.
   *
   * The SDK 53 crash came from expo-blur's Android Dimezis view: it captured
   * the activity root into a bitmap, and during a transition that root was not
   * there yet. expo-blur 15 fixed the capture timing; the native tab bar
   * migration then removed the library altogether.
   *
   * `lib/safeBlur.tsx` now fronts the app's own view — RenderEffect on API 31+
   * (render thread, the window behind the view, no bitmap, no target) and a
   * translucent material below it — so there is no snapshot to take and no
   * target ref that can be stale. The assertions below pin that shape. */
  const blur = read("../lib/blur.ts");
  assert.match(blur, /export const AUTH_BLUR_METHOD: BlurMethod = BLUR_METHOD/);
  assert.match(blur, /export const BLUR_METHOD: BlurMethod = "dimezisBlurView"/);
  /* The policy document names the backend it replaced, so the next reader knows
     what the method string means. */
  assert.match(blur, /RenderEffect\.createBlurEffect\(\)/);
  assert.match(blur, /never a software blur/);

  const shim = read("../lib/safeBlur.tsx");
  assert.match(shim, /import \{ NativeBlurView as NativeBlur \} from "@\/components\/native\/NativeBlurView"/);
  assert.doesNotMatch(shim, /expo-blur/);
  assert.doesNotMatch(shim, /BlurTargetContext/);

  const native = read("../components/native/NativeBlurView.tsx");
  assert.match(native, /requireNativeComponent<NativeProps>/);
  assert.match(native, /const NATIVE_NAME = "NativeBlurView"/);

  /* The Android view: the GPU effect on 31+, a material plate below it. */
  const kotlin = read("../plugins/android/NativeBlurView.kt");
  assert.match(kotlin, /RenderEffect\.createBlurEffect\(effectiveRadius\(\), effectiveRadius\(\), Shader\.TileMode\.CLAMP\)/);
  assert.match(kotlin, /Build\.VERSION_CODES\.S/);
  assert.match(kotlin, /Deliberately no software blur|software blur is exactly the cost/);

  /* The iOS view: a UIKit material, not a JS-rendered imitation. */
  const swift = read("../plugins/ios/NativeBlurView.m");
  assert.match(swift, /UIBlurEffect \*effect = \[UIBlurEffect effectWithStyle:\[self effectStyle\]\]/);

  /* The ambient canvas is still a View the background paints into; it simply no
     longer marks a snapshot region. */
  const root = read("../app/_layout.tsx");
  assert.match(root, /<BlurTargetView[\s\S]*?<Background \/>[\s\S]*?<\/BlurTargetView>/);
});

test("the auth stack declares that policy once, above every screen in it", async () => {
const source = readCurrentFile(new URL("../app/(auth)/_layout.tsx", import.meta.url), "utf8");
assert.match(source, /AuthGlass/); assert.match(source, /Stack/); assert.match(source, /headerShown: false/);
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
  /* The Babel alias that redirected the third-party specifier is gone with the
     package: every surface imports the app's own shim directly. */
  const babel = read("../babel.config.js");
  assert.doesNotMatch(babel, /"expo-blur": "\.\/lib\/safeBlur"/);
  assert.match(babel, /"react-native-worklets\/plugin"/);
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(pkg.dependencies["expo-blur"], undefined, "the managed blur package is not a dependency");

  const shim = read("../lib/safeBlur.tsx");
  assert.match(shim, /const requested = requestedMethod \?\? legacyMethod \?\? BLUR_METHOD/);
  assert.match(shim, /Platform\.OS === "android" && Number\(Platform\.Version\) < 31/);
  assert.match(shim, /allowed && method !== "none" \? \(/);
  /* A suspended or "none" surface keeps its themed fill and never mounts the
     native layer — that is what stops an older Android paying for a blur it
     cannot run. */
  assert.match(shim, /suspended && \{ backgroundColor: COLORS\.surfaceSolid \}/);
  /* `BlurTargetView` survives as a plain View so the twenty-odd existing call
     sites (and their refs) keep working; it is no longer a native target. */
  assert.match(shim, /export const BlurTargetView = React\.forwardRef<View/);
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

