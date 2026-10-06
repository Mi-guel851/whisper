import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";

import { supabase } from "@/lib/supabase";
import { applyPalette, DARK, LIGHT, type Palette } from "@/lib/theme";

/**
 * THEME PROVIDER — DARK-FIRST EVERYWHERE (policy of 2026-10, §2).
 *
 * The rules this file implements:
 *
 *  - Dark is the default on every fresh launch, on logged-out and auth
 *    screens, and whenever no saved preference exists. The system theme is
 *    NOT followed unless the user explicitly chose "Follow the device".
 *  - A saved preference — local first, then the account's
 *    `profiles.theme_preference` — is always honoured once known, and is
 *    mirrored into both stores on change so the next cold start needs no
 *    network.
 *  - Signed-out users are ALWAYS dark, even with an old "light" in storage:
 *    the stored value survives for the next sign-in, it simply does not
 *    apply to the auth surface. (Logged in, the picker lives in
 *    Settings → Appearance; logged out, there is nothing to pick.)
 *  - The choice applies instantly: the palette swaps under the existing
 *    `useStyles` subscription — no reload, no remount, no flash.
 *  - The handoff gate: BootSplash will not reveal until `ready` is true (see
 *    the module-level flag below), so the first painted frame is already in
 *    the user's theme. A storage read that never returns is failed open.
 *
 * The old provider forced LIGHT on everyone until an "explicit" flag was set
 * (`whisper-theme-explicit-v1`). That whole mechanism is gone; the flag is
 * cleaned up once for users carrying it from that build.
 */

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "dark" | "light";

const STORAGE_KEY = "whisper-theme";
const LEGACY_EXPLICIT_KEY = "whisper-theme-explicit-v1";

const isPreference = (value: unknown): value is ThemePreference =>
  value === "system" || value === "light" || value === "dark";

/* ── The handoff gate ─────────────────────────────────────────────────── */
/* A module flag, not just context state: BootSplash must be able to read
   and subscribe to it without assuming it sits under this provider (the
   error-boundary fallback renders it too, and must never throw). */

let hydrated = false;
const hydrateListeners = new Set<() => void>();

function markHydrated() {
  if (hydrated) return;
  hydrated = true;
  for (const listener of [...hydrateListeners]) listener();
}

export function isThemeHydrated(): boolean {
  return hydrated;
}

export function subscribeThemeHydrated(listener: () => void): () => void {
  hydrateListeners.add(listener);
  return () => hydrateListeners.delete(listener);
}

type ThemeContextValue = {
  themeId: ThemePreference;
  resolvedTheme: ResolvedTheme;
  palette: Palette;
  setThemeId: (id: ThemePreference) => void;
  toggleTheme: () => void;
  ready: boolean;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function paletteFor(resolved: ResolvedTheme): Palette {
  return resolved === "light" ? LIGHT : DARK;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeId, setThemeIdState] = useState<ThemePreference>("dark");
  const [ready, setReady] = useState(false);
  const systemScheme = useColorScheme();

  const preferredTheme: ResolvedTheme = themeId === "system" ? (systemScheme === "light" ? "light" : "dark") : themeId;
  const resolvedTheme: ResolvedTheme = preferredTheme;

  useEffect(() => {
    let active = true;

    async function initTheme() {
      // Clean up the dead flag from the light-first build; harmless when absent.
      void AsyncStorage.removeItem(LEGACY_EXPLICIT_KEY).catch(() => {});

      let selected: ThemePreference = "dark";
      let signedIn = false;

      try {
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (isPreference(stored)) selected = stored;
      } catch {}

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        signedIn = Boolean(session);
        if (session) {
          // The account's preference wins — it is what follows the user
          // between devices. Offline, this fails and the local value stands.
          const { data, error } = await supabase
            .from("profiles")
            .select("theme_preference")
            .eq("id", session.user.id)
            .single();
          const profileTheme = (data as { theme_preference?: string } | null)?.theme_preference;
          if (!error && isPreference(profileTheme)) {
            selected = profileTheme;
            try {
              await AsyncStorage.setItem(STORAGE_KEY, selected);
            } catch {}
          }
        }
      } catch {}

      /* Logged out: dark, whatever storage remembers. The stored value is
         left in place — it belongs to the account, and returns on the next
         sign-in. */
      if (!signedIn) selected = "dark";

      if (!active) return;
      setThemeIdState(selected);
      setReady(true);
      markHydrated();
    }

    void initTheme();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === "SIGNED_IN" && session) {
        // Pick up (or adopt) the account's preference the moment the user is in.
        try {
          const { data } = await supabase
            .from("profiles")
            .select("theme_preference")
            .eq("id", session.user.id)
            .single();
          const pref = (data as { theme_preference?: string } | null)?.theme_preference;
          if (isPreference(pref)) {
            setThemeIdState(pref);
            void AsyncStorage.setItem(STORAGE_KEY, pref).catch(() => {});
          }
        } catch {}
      }
      if (event === "SIGNED_OUT") {
        // Back to the default surface: dark.
        setThemeIdState("dark");
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  useLayoutEffect(() => {
    applyPalette(paletteFor(resolvedTheme));
  }, [resolvedTheme]);

  const setThemeId = useCallback((id: ThemePreference) => {
    setThemeIdState(id);
    void AsyncStorage.setItem(STORAGE_KEY, id).catch(() => {});
    void (async () => {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) return;
        await supabase.from("profiles").update({ theme_preference: id }).eq("id", session.user.id);
      } catch {}
    })();
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeId(resolvedTheme === "dark" ? "light" : "dark");
  }, [resolvedTheme, setThemeId]);

  const value = useMemo(
    () => ({
      themeId,
      resolvedTheme,
      palette: paletteFor(resolvedTheme),
      setThemeId,
      toggleTheme,
      ready,
    }),
    [ready, resolvedTheme, setThemeId, themeId, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
