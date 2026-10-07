import { createContext, useContext, type ReactNode } from "react";

import { AUTH_BLUR_METHOD, type BlurMethod } from "@/lib/blur";

/**
 * The auth flow separates its single large panel from its nested text fields:
 * one real surface treatment for the card, stable tinted Views for controls.
 * A caller can explicitly opt controls back into sampled blur where needed.
 */
type AuthGlassPolicy = {
  surfaceBlurMethod: BlurMethod;
  controlBlurMethod: BlurMethod;
};

const AuthGlassContext = createContext<AuthGlassPolicy | null>(null);

/**
 * Declares glass policy for the signed-out stack and first-run profile step.
 * The outer card defaults to live blur on Android / standard iOS, and native
 * Liquid Glass on supported iOS 26+ devices. Nested controls default to tint so
 * several fields do not stack expensive blur passes over the card.
 */
export function AuthGlass({
  children,
  blurMethod = AUTH_BLUR_METHOD,
  controlBlurMethod = "none",
}: {
  children: ReactNode;
  blurMethod?: BlurMethod;
  controlBlurMethod?: BlurMethod;
}) {
  return (
    <AuthGlassContext.Provider value={{ surfaceBlurMethod: blurMethod, controlBlurMethod }}>
      {children}
    </AuthGlassContext.Provider>
  );
}

/** The blur method for the one panel-sized auth surface. */
export function useAuthGlassMethod(fallback: BlurMethod): BlurMethod {
  return useContext(AuthGlassContext)?.surfaceBlurMethod ?? fallback;
}

/** The separate, usually static, material policy for nested fields/buttons. */
export function useAuthControlBlurMethod(fallback: BlurMethod): BlurMethod {
  return useContext(AuthGlassContext)?.controlBlurMethod ?? fallback;
}
