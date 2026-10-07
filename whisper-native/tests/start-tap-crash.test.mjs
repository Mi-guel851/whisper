import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * THE START-TAP CRASH — the posture that must survive future passes.
 *
 * The report: signed-out cold launch paints the welcome art, the tap on Start
 * kills the process ("Whisper has stopped", back to the home screen). Every
 * surface the signed-out shell draws had already been proven by the launch
 * itself — `react-native-svg`, `expo-linear-gradient`, core `Image`, Reanimated
 * shared values, core `Animated`, AsyncStorage, the native stack. The one
 * native *view* whose first construction in the process landed on that frame
 * was expo-blur's, and on Expo SDK 53 (expo-blur 14.1.4) that view samples the
 * activity root — including the `react-native-screens` transition mounting the
 * screen it sits on. expo/expo#37904 fixes exactly that, and it shipped in
 * expo-blur **15.0.0**; see the long note on `AUTH_BLUR_METHOD` in `lib/blur.ts`.
 *
 * So the rules this file pins, mechanically:
 *
 *  1. The signed-out shell draws fill-and-rim glass and mounts no expo-blur
 *     native surface. The policy lives in `lib/blur.ts` and reaches both glass
 *     primitives through `AuthGlass`, so a *new* auth screen cannot forget it.
 *  2. The blur the user asked for is untouched everywhere else — the tab dock,
 *     sheets, chat bubbles, every field in the app — and `BLUR_METHOD` (pinned
 *     by `theme-screen-regressions.test.mjs`) is still the live policy.
 *  3. The app records where it died and reports it on the next launch, and a
 *     JS error no longer escalates to a process death. That is what makes the
 *     next report name a screen instead of a symptom.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("the signed-out shell's blur policy is fill-and-rim, not the live method", () => {
  const blur = read("../lib/blur.ts");
  assert.match(blur, /export const AUTH_BLUR_METHOD: BlurMethod = "none"/);
  /* The live policy after the 2026-10-07 crash pass: Android never mounts the
     native view (its constructor samples the activity root before any prop
     lands — expo/expo#37904), iOS keeps the real frost. */
  assert.match(blur, /export const BLUR_METHOD: BlurMethod = Platform\.OS === "android" \? "none" : "dimezisBlurView"/);
  /* The reason has to stay attached to the constant — it is the only place a
     future reader can learn that SDK 54 undoes this in one line. */
  assert.match(blur, /expo-blur \*\*15\.0\.0\*\*/);
  assert.match(blur, /expo\/expo#37904/);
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
  assert.match(glassCard, /experimentalBlurMethod=\{blurMethod\}/);
  /* No BlurView is reachable on a "none" policy. */
  assert.doesNotMatch(glassCard, /experimentalBlurMethod=\{BLUR_METHOD\}/);

  const glowInput = read("../components/ui/GlowInput.tsx");
  /* The shared field defaults to the app-wide method: only a provider that says
     otherwise (the auth flow) takes its native surface away. */
  assert.match(glowInput, /const blurMethod = useAuthGlassMethod\(BLUR_METHOD\)/);
  assert.match(glowInput, /\{blurMethod === "none" \? \(/);
  assert.match(glowInput, /experimentalBlurMethod=\{blurMethod\}/);

  const context = read("../components/ui/AuthGlass.tsx");
  assert.match(context, /const AuthGlassContext = createContext<BlurMethod \| null>\(null\)/);
  assert.match(context, /blurMethod = AUTH_BLUR_METHOD/);
});

test("the expo-blur import is gated so Android never mounts the native view", () => {
  /* The prop alone cannot save Android: ExpoBlurView.kt runs setupWith() in
     the constructor, before experimentalBlurMethod arrives. The mount gate is
     a babel alias that swaps the package for lib/safeBlur.tsx, which renders
     a plain View whenever the effective method is "none". */
  const babel = read("../babel.config.js");
  assert.match(babel, /"expo-blur": "\.\/lib\/safeBlur"/);
  const shim = read("../lib/safeBlur.tsx");
  assert.match(shim, /const method = props\.experimentalBlurMethod \?\? BLUR_METHOD/);
  assert.match(shim, /if \(method === "none"\)/);
  /* The real view is imported by file path so the alias cannot recurse. */
  assert.match(shim, /from "\.\.\/node_modules\/expo-blur\/build\/BlurView"/);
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

test("the flight recorder is armed before a single screen evaluates", () => {
  const layout = read("../app/_layout.tsx");
  const moduleScope = layout.slice(0, layout.indexOf("class RootErrorBoundary"));
  assert.match(moduleScope, /installJsErrorGuard\(\);/);
  assert.match(moduleScope, /const bootReport = beginGuardedRun\(\);/);
  /* The card is painted, and the report is copied for the user to send. */
  assert.match(layout, /function CrashWatch\(\)/);
  assert.match(layout, /Clipboard\.setStringAsync\(formatIncident\(previous\)\)/);
  assert.match(layout, /<CrashWatch \/>/);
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
