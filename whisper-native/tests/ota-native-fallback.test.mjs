import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * AN OTA BUNDLE MUST RUN ON THE BINARY THAT ALREADY EXISTS.
 *
 * `expo-updates` ships JS to installed APKs, and the installed APK decides
 * which native view managers exist. This repo's own Chrome blur (`NativeBlurView`,
 * backed by `plugins/android/NativeBlurView.kt`) was added *after* the 1.4.1
 * build, so a bundle that calls `requireNativeComponent("NativeBlurView")`
 * unconditionally asks an old binary for a view it does not have — and React
 * Native throws `Invariant Violation: requireNativeComponent: "NativeBlurView"
 * was not found in the UIManager` on the first render that mounts glass. That
 * is an app-wide crash on update, delivered instantly to every user.
 *
 * The rule: if a native module might be absent, the JS checks for it and falls
 * back to the plate the design already specifies. A missing blur is a flat
 * surface; a missing view manager is a white screen.
 */

const native = readFileSync(new URL("../components/native/NativeBlurView.tsx", import.meta.url), "utf8");

test("the native blur is resolved only when the running binary has it", () => {
  assert.match(
    native,
    /hasViewManagerConfig|getViewManagerConfig/,
    "glass must ask the UIManager whether this binary ships NativeBlurView before requiring it",
  );
});

test("a binary without the view manager falls back instead of throwing", () => {
  /* `requireNativeComponent` is only safe behind the check above. */
  /* One require, inside one resolver — the generic `<NativeProps>` appears once
     in the type argument and once in the resolver's return type, so count the
     call, not every mention. */
  const callSites = native.match(/requireNativeComponent<NativeProps>\(NATIVE_NAME\)/g) ?? [];
  assert.equal(callSites.length, 1, "there is exactly one place the host is resolved");
  /* The check must sit inside the resolver, immediately before the require —
     not inside a render, and not in a try/catch that hides a real error. */
  /* Strip comments first: the doc block above the resolver *names* both calls,
     and a regex would otherwise "find" the explanation before the code. */
  const code = native.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\*.*$/gm, "");
  const resolver = code.slice(code.indexOf("function resolveNativeHost"));
  const checkIndex = resolver.search(/hasViewManagerConfig|getViewManagerConfig/);
  /* The CALL, not the return type: `ReturnType<typeof requireNativeComponent<…>>`
     appears at the top of the signature and would match a looser pattern. */
  const requireIndex = resolver.search(/requireNativeComponent<NativeProps>\(NATIVE_NAME\)/);
  assert.ok(checkIndex !== -1 && requireIndex !== -1, "both live in the resolver");
  assert.ok(
    checkIndex < requireIndex,
    "the existence check must come before the require, not in a try/catch around a render",
  );
  assert.match(resolver, /if \(!registered\) return null/, "an absent view manager degrades to null, not to a throw");
});

test("the fallback is a themed plate, not a transparent hole", () => {
  /* If the host is missing the component must still paint something legible;
     the FALLBACK_TINT table is that promise. */
  assert.match(native, /FALLBACK_TINT/);
  assert.match(native, /if \(!NativeBlurHost \|\| blurMethod === "none"\)/);
});

test("expo-glass-effect is not assumed to exist either", () => {
  /* iOS Liquid Glass arrives with a newer SDK; on an older binary the module
     resolves but the API is absent. this must be guarded, not imported blind. */
  const glass = readFileSync(new URL("../components/glass/GlassSurface.tsx", import.meta.url), "utf8");
  assert.match(glass, /isGlassEffectAPIAvailable|isLiquidGlassAvailable/);
});
