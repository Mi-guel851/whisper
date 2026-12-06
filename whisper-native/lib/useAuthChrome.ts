import { useSyncExternalStore } from "react";

import { AUTH_CHROME_BY_ID, type AuthChrome } from "./authTheme";
import { PALETTE_ID, getPaletteVersion, subscribePalette } from "./theme";

/**
 * The auth chrome for the palette the app is currently painting.
 *
 * It reads the same store `useStyles` reads, so an auth screen cannot be one
 * theme while the rest of the app is another, and it re-renders with the
 * palette instead of caching the first value — which is what makes "switch to
 * white, then sign out" show a white auth flow immediately rather than after a
 * relaunch.
 *
 * Kept out of `lib/authTheme.ts` on purpose: that module is a pure table with no
 * imports, so its contrast can be measured by the test runner without pulling
 * the whole theme system (and React) into the test process.
 */
export function useAuthChrome(): AuthChrome {
  useSyncExternalStore(subscribePalette, getPaletteVersion, getPaletteVersion);
  const id = PALETTE_ID === "light" ? "light" : PALETTE_ID === "mono" ? "mono" : "dark";
  return AUTH_CHROME_BY_ID[id];
}
