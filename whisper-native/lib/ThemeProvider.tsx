import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";

import { supabase } from "@/lib/supabase";
import { applyPalette, DARK, LIGHT, type Palette } from "@/lib/theme";

/**
 * THEME PROVIDER — native, light-first everywhere until user decides.
 *
 * Requirements:
 * - Auth pages (signed out) always WHITE (light)
 * - After login, globally remains WHITE everywhere until user explicitly changes
 *   via Appearance (account options). No auto dark from old stored pref.
 * - Preference persists in AsyncStorage (whisper-theme) + profiles.theme_preference
 * - Explicit choice tracked via whisper-theme-explicit-v1 so we can force light
 *   on first login after this update, but respect future dark choice.
 */

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "dark" | "light";

const STORAGE_KEY = "whisper-theme";
const EXPLICIT_KEY = "whisper-theme-explicit-v1";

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
  // Force LIGHT globally until user explicitly chooses — even after login
  const resolvedTheme: ResolvedTheme = preferredTheme;

  useEffect(() => {
    let active = true;

    async function initTheme() {
      let selected: ThemePreference = "light";
      let hasExplicit = false;

      try {
        const [stored, explicit] = await Promise.all([
          AsyncStorage.getItem(STORAGE_KEY),
          AsyncStorage.getItem(EXPLICIT_KEY),
        ]);
        hasExplicit = explicit === "1";
        // Only respect stored dark if user explicitly chose before
        if (hasExplicit && (stored === "system" || stored === "light" || stored === "dark")) {
          selected = stored;
        } else {
          // Force light until explicit choice — satisfies "remain white after login"
          selected = "light";
        }
      } catch {}

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (active) setSignedIn(Boolean(session));
        if (session && hasExplicit) {
          // Only respect server preference if user explicitly chose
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
        } else if (session) {
          // First login after update — ensure server also says light until user decides
          try {
            await supabase.from("profiles").update({ theme_preference: "light" }).eq("id", session.user.id);
          } catch {}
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
    const { data: sub } = supabase.auth.onAuthStateChange(async (event, session) => {
      setSignedIn(Boolean(session));
      if (event === "SIGNED_IN" && session) {
        try {
          const explicit = await AsyncStorage.getItem(EXPLICIT_KEY);
          if (explicit === "1") {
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
          } else {
            // Force light on sign-in until explicit choice
            setThemeIdState("light");
          }
        } catch {}
      }
      if (event === "SIGNED_OUT") {
        // Keep light for auth screens
        setThemeIdState("light");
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
    void AsyncStorage.setItem(EXPLICIT_KEY, "1").catch(() => {});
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
