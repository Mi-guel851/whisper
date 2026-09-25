import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";

import { supabase } from "@/lib/supabase";
import { applyPalette, DARK, LIGHT, type Palette } from "@/lib/theme";

/**
 * THEME PROVIDER — native, light-first for auth.
 *
 * Requirement: app starts with WHITE theme from auth pages through login.
 * User decides after sign-up / login whether they want full dark or light.
 *
 * - Signed OUT (launch, onboarding, login, signup, reset): always LIGHT
 * - Signed IN: uses stored preference (system/light/dark), default LIGHT
 * - Preference persists in AsyncStorage (whisper-theme) and profiles.theme_preference
 * - `system` follows OS via useColorScheme
 *
 * Previous implementation forced dark when signed out. Now light-first.
 */

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "dark" | "light";

const STORAGE_KEY = "whisper-theme";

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
  const [themeId, setThemeIdState] = useState<ThemePreference>("light");
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const systemScheme = useColorScheme();

  const preferredTheme: ResolvedTheme = themeId === "system" ? (systemScheme === "light" ? "light" : "dark") : themeId;
  // Auth screens are LIGHT, app after login follows preference (default light)
  const resolvedTheme: ResolvedTheme = signedIn ? preferredTheme : "light";

  useEffect(() => {
    let active = true;

    async function initTheme() {
      let selected: ThemePreference = "light";
      try {
        const stored = await AsyncStorage.getItem(STORAGE_KEY);
        if (stored === "system" || stored === "light" || stored === "dark") {
          selected = stored;
        }
      } catch {}

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (active) setSignedIn(Boolean(session));
        if (session) {
          const { data, error } = await supabase
            .from("profiles")
            .select("theme_preference")
            .eq("id", session.user.id)
            .single();
          const profileTheme = (data as { theme_preference?: string } | null)?.theme_preference;
          if (!error && (profileTheme === "system" || profileTheme === "light" || profileTheme === "dark")) {
            selected = profileTheme;
            try {
              await AsyncStorage.setItem(STORAGE_KEY, selected);
            } catch {}
          }
        }
      } catch {}

      if (!active) return;
      setThemeIdState(selected);
      setReady(true);
    }

    void initTheme();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      setSignedIn(Boolean(session));
      if (event === "SIGNED_IN" && session) {
        void (async () => {
          try {
            const { data } = await supabase
              .from("profiles")
              .select("theme_preference")
              .eq("id", session.user.id)
              .single();
            const pref = (data as { theme_preference?: string } | null)?.theme_preference;
            if (pref === "system" || pref === "light" || pref === "dark") {
              setThemeIdState(pref);
              void AsyncStorage.setItem(STORAGE_KEY, pref).catch(() => {});
            }
          } catch {}
        })();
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
