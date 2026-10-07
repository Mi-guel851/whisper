import { createContext, useContext, type ReactNode } from "react";

import { AUTH_BLUR_METHOD, type BlurMethod } from "@/lib/blur";

/**
 * THE AUTH FLOW'S GLASS POLICY, in one place.
 *
 * SDK 54's expo-blur 15.0.8 fixed the transition-time root capture behind the
 * SDK 53 Android crash. SDK 55 then made the Android sampling source explicit:
 * `safeBlur` supplies the root ambient BlurTargetView, so auth cards retain the
 * live Dimezis blur without a screen-specific workaround.
 *
 * The policy is stated once here so both the signed-out stack and the first-run
 * profile step use the same glass. `safeBlur` still renders a plain View for a
 * surface that explicitly requests `"none"`.
 *
 * `null` rather than a default value on purpose: consumers may choose different
 * fallbacks, and a context default would have to guess for both.
 */
const AuthGlassContext = createContext<BlurMethod | null>(null);

/**
 * Declares the blur policy for everything inside it.
 *
 * `blurMethod` defaults to `AUTH_BLUR_METHOD` (live Dimezis blur on Android,
 * UIVisualEffectView on iOS). A caller may explicitly choose `"none"` when a
 * surface should retain only its themed fill and rim.
 */
export function AuthGlass({
  children,
  blurMethod = AUTH_BLUR_METHOD,
}: {
  children: ReactNode;
  blurMethod?: BlurMethod;
}) {
  return <AuthGlassContext.Provider value={blurMethod}>{children}</AuthGlassContext.Provider>;
}

/**
 * The blur method a glass surface may use, given the policy above it.
 *
 * `fallback` is the component's own default when no `AuthGlass` is in the tree:
 * `AUTH_BLUR_METHOD` for the auth-card panel (its only callers are flow
 * screens), `BLUR_METHOD` for the shared input (whose callers are most of the
 * app).
 */
export function useAuthGlassMethod(fallback: BlurMethod): BlurMethod {
  return useContext(AuthGlassContext) ?? fallback;
}
