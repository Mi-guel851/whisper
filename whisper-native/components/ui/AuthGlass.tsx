import { createContext, useContext, type ReactNode } from "react";

import { AUTH_BLUR_METHOD, type BlurMethod } from "@/lib/blur";

/**
 * THE AUTH FLOW'S GLASS POLICY, in one place.
 *
 * Every surface in this kit draws the same material — a themed fill, a hairline
 * border, the travelling `EdgeGlow` rim — and the *only* part of that material
 * that can take the process down on this SDK is the backdrop blur: expo-blur
 * 14.1.4's Android view samples the activity root, including the
 * `react-native-screens` transition that is mounting the screen it sits on (see
 * the long note on `AUTH_BLUR_METHOD` in `lib/blur.ts`). A fatal main-thread
 * exception there is the "app has stopped" dialog, and the Start tap — the
 * first frame of the signed-out shell — is where this app has been dying.
 *
 * So the policy is stated once, here, and the two glass primitives that can be
 * reached before the app has proven itself read it:
 *
 *   `(auth)/_layout.tsx`  wraps the whole signed-out stack → fill-only glass
 *   `complete-profile.tsx` wraps the first-run profile step → fill-only glass
 *
 * Everything *inside* the app keeps the real frost the user asked for: the tab
 * dock, headers, sheets, chat bubbles and rows all run the live policy, and
 * `components/Input.tsx`'s fields outside the auth flow keep their blurred
 * wells (`ui/GlowInput` falls back to `BLUR_METHOD` when no one provides a
 * policy — only the provider changes it).
 *
 * `null` rather than a default value on purpose: the two consumers want
 * different fallbacks, and a context with a default would have to guess for
 * both. See `useAuthGlassMethod`.
 */
const AuthGlassContext = createContext<BlurMethod | null>(null);

/**
 * Declares the blur policy for everything inside it.
 *
 * `blurMethod` defaults to `AUTH_BLUR_METHOD` ("none" — fill and rim only), and
 * can be set back to `BLUR_METHOD` if a future SDK makes the auth frost safe
 * again (expo-blur 15+'s per-screen `BlurTargetView` is the shape that would).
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
