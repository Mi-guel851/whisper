import { createContext, useContext, type ReactNode } from "react";

import { AUTH_BLUR_METHOD, type BlurMethod } from "@/lib/blur";
import { AUTH } from "./tokens";

/**
 * The auth flow separates its single large panel from its nested text fields:
 * one real surface treatment for the card, stable tinted Views for controls.
 * A caller can explicitly opt controls back into sampled blur where needed.
 */
type AuthGlassPolicy = {
  surfaceBlurMethod: BlurMethod;
  controlBlurMethod: BlurMethod;
  /** The text field's film, per theme. Only the auth flow paints this one: the
   *  rest of the app's fields keep the neutral glass level, because a 5.5% white
   *  film that reads as air over the auth gradient reads as dirt over a feed. */
  fieldFill: { dark: string; light: string };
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
  fieldFill = AUTH_FIELD_FILL,
}: {
  children: ReactNode;
  blurMethod?: BlurMethod;
  controlBlurMethod?: BlurMethod;
  fieldFill?: { dark: string; light: string };
}) {
  return (
    <AuthGlassContext.Provider value={{ surfaceBlurMethod: blurMethod, controlBlurMethod, fieldFill }}>
      {children}
    </AuthGlassContext.Provider>
  );
}

/** The blur method for the one panel-sized auth surface. */
export function useAuthGlassMethod(fallback: BlurMethod): BlurMethod {
  return useContext(AuthGlassContext)?.surfaceBlurMethod ?? fallback;
}

/** The web's `.auth-input-wrap` film. The auth ground is always dark
 *  (`data-surface="dark"` on the web), so there is no light-theme twin — a
 *  72% white slab on the purple wash is the contrasting field these screens
 *  used to paint when the phone was in light mode. */
export const AUTH_FIELD_FILL = {
  dark: AUTH.inputRest,
  light: AUTH.inputRest,
} as const;

/** True inside the signed-out / first-run auth flow. */
export function useOnAuthSurface(): boolean {
  return useContext(AuthGlassContext) !== null;
}

/** The auth flow's field film, or null outside it (the field keeps the app's
 *  neutral glass level there). */
export function useAuthFieldFill(): { dark: string; light: string } | null {
  return useContext(AuthGlassContext)?.fieldFill ?? null;
}

/** The separate, usually static, material policy for nested fields/buttons. */
export function useAuthControlBlurMethod(fallback: BlurMethod): BlurMethod {
  return useContext(AuthGlassContext)?.controlBlurMethod ?? fallback;
}
