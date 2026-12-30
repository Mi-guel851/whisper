"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { normalizeThemePreference, themes, type ResolvedThemeId, type Theme, type ThemeId } from "@/lib/themes";
import { supabase } from "@/lib/supabase/client";

type ThemeContextType = {
  themeId: ThemeId;
  theme: Theme;
  resolvedTheme: ResolvedThemeId;
  setThemeId: (id: ThemeId) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextType | null>(null);
const STORAGE_KEY = "whisper-theme";

/* Two dark themes only (dark coloured / black-and-white mono). There is no
   light or system resolution: device colour scheme never paints Whisper. */
function resolveTheme(themeId: ThemeId): ResolvedThemeId {
  return themeId;
}

/**
 * Whatever the pre-paint script in app/layout.tsx already read. Reading it
 * again here rather than defaulting to "dark" is what stops React state from
 * disagreeing with the DOM for the length of a session fetch — the old code
 * only consulted storage for signed-in users, so a logged-out user's choice
 * was applied at paint and then thrown away a moment later.
 */
function readStoredTheme(): ThemeId {
  const stored = readStoredThemeOrNull();
  return stored ?? "dark";
}

/**
 * Whether THIS DEVICE has ever been told what it wants.
 *
 * The distinction the whole policy turns on: `readStoredTheme()` answers "what
 * should I paint" (defaulting to dark), and this answers "does the person have a
 * preference of their own, or is dark just the absence of one". The account copy
 * is only consulted in the second case — see the note in initTheme.
 */
function readStoredThemeOrNull(): ThemeId | null {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    const normalized = normalizeThemePreference(stored);
    if (normalized) {
      /* Legacy light/system migrate to dark and are rewritten in place. */
      if (stored !== normalized) {
        try { localStorage.setItem(STORAGE_KEY, normalized); } catch { /* private mode */ }
      }
      return normalized;
    }
  } catch {
    /* Storage can throw outright in private mode. Fall through to "unknown". */
  }
  return null;
}

/** Matches --dur-base in globals.css, plus a little slack for the last frame. */
const THEME_TRANSITION_MS = 320;
let themeChangeTimer: ReturnType<typeof setTimeout> | null = null;

function applyTheme(themeId: ThemeId, options: { animate?: boolean } = {}) {
  const { animate = true } = options;
  const resolved = resolveTheme(themeId);
  const root = document.documentElement;

  /* globals.css transitions colours only while this attribute is present. It's
     scoped this way because the alternative — a standing transition on `*` —
     is paid on every style recalculation in the app for the sake of about
     200ms twice a session, and it fights Framer Motion for transform.
     Skipped on the first apply: there is nothing to cross-fade from, and
     animating the initial paint would reintroduce the flash it's meant to
     prevent. */
  if (animate && root.dataset.theme !== resolved) {
    root.dataset.themeChanging = "";
    if (themeChangeTimer) clearTimeout(themeChangeTimer);
    themeChangeTimer = setTimeout(() => {
      delete root.dataset.themeChanging;
      themeChangeTimer = null;
    }, THEME_TRANSITION_MS);
  }

  root.dataset.themePreference = themeId;
  root.dataset.theme = resolved;
  root.style.colorScheme = "dark";
}

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeId, setThemeIdState] = useState<ThemeId>("dark");
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedThemeId>("dark");

  useEffect(() => {
    let active = true;

    async function initTheme() {
      /* Start from what the pre-paint script already applied, so the common
         case is a no-op rather than a visible correction. */
      const deviceTheme = readStoredThemeOrNull();
      let selected: ThemeId = deviceTheme ?? "dark";

      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();

        if (session) {
          const { data, error } = await supabase
            .from("profiles")
            .select("theme_preference")
            .eq("id", session.user.id)
            .single();

          const profile = data as { theme_preference?: string } | null;
          const profileTheme = error ? null : profile?.theme_preference;
          const accountTheme = normalizeThemePreference(profileTheme);

          /* THE POLICY, AS OF 2026-10-18: the device is the authority and the
             account is the replica.

             A browser that has never been asked keeps the account's answer — that
             is the whole reason the column exists, and it is what follows a person
             onto a new device. A browser that HAS been asked does not get
             overwritten by the account: `profiles.theme_preference` is
             `not null default 'dark'` (202608050001), so for every account whose
             row was never written the "preference" being pulled in is a column
             default nobody chose. Pulling it discarded a light pick on the next
             reload; that is the bug this replaces, and it is the same bug the
             native app reported ("it overrides my theme and takes me back to
             black"). So when the two disagree, the device writes across instead. */
          if (!deviceTheme && accountTheme) {
            selected = accountTheme;
            try { localStorage.setItem(STORAGE_KEY, selected); } catch { /* private mode */ }
            if (profileTheme !== accountTheme) {
              void supabase
                .from("profiles")
                .update({ theme_preference: accountTheme })
                .eq("id", session.user.id)
                .then(() => {});
            }
          } else if (deviceTheme && accountTheme !== deviceTheme) {
            void supabase
              .from("profiles")
              .update({ theme_preference: deviceTheme })
              .eq("id", session.user.id)
              .then(() => {});
          }
        }
        /* Signed out: the stored choice stands. "Always dark when nobody is
           signed in" used to be the rule, and it made the sign-in screen, the
           landing page and the logout that follows a preference override that
           preference. Dark is still what a device that never chose gets. */
      } catch {
        /* Offline, or auth is unreachable. The stored preference stands. */
      }

      if (!active) return;

      setThemeIdState(selected);
      setResolvedTheme(resolveTheme(selected));
      applyTheme(selected, { animate: false });
    }

    initTheme();

    return () => {
      active = false;
    };
  }, []);

  /* Sign-in and sign-out change the theme the same way a reload would —
     sign-in adopts the account's saved preference, sign-out returns to the
     dark auth surface — so the shell never shows the wrong ground for the
     length of a navigation. */
  useEffect(() => {
    const { data: sub } = supabase.auth.onAuthStateChange(async (event, nextSession) => {
      if (event === "SIGNED_IN" && nextSession?.user?.id) {
        try {
          const { data } = await supabase
            .from("profiles")
            .select("theme_preference")
            .eq("id", nextSession.user.id)
            .single();
          const pref = (data as { theme_preference?: string } | null)?.theme_preference;
          const accountTheme = normalizeThemePreference(pref);
          const deviceTheme = readStoredThemeOrNull();
          /* Same rule as initTheme, in the same order: a device with a choice of
             its own keeps it and repairs the account row; only a device without
             one learns from the account. The old shape adopted the account value
             unconditionally, which threw away the pick the person had just made
             on the sign-in screen five seconds earlier. */
          const chosen = deviceTheme ?? accountTheme;
          if (chosen) {
            setThemeIdState(chosen);
            setResolvedTheme(resolveTheme(chosen));
            applyTheme(chosen);
            try { localStorage.setItem(STORAGE_KEY, chosen); } catch { /* private mode */ }
          }
          if (deviceTheme && accountTheme !== deviceTheme) {
            void supabase
              .from("profiles")
              .update({ theme_preference: deviceTheme })
              .eq("id", nextSession.user.id)
              .then(() => {});
          }
        } catch { /* keep the applied theme */ }
      }
      if (event === "SIGNED_OUT") {
        /* Signing out ends a session; it is not a theme choice. The stored
           preference is re-applied — which is also what makes the pick survive
           the sign-out a user did NOT ask for (the 6h inactivity sign-out in
           SessionKeepAlive), where forcing dark read as the app overriding them. */
        const stored = readStoredThemeOrNull();
        if (!stored) return;
        setThemeIdState(stored);
        setResolvedTheme(resolveTheme(stored));
        applyTheme(stored, { animate: false });
      }
    });
    return () => sub.subscription.unsubscribe();
  }, []);


  const setThemeId = useCallback(async (id: ThemeId) => {
    setThemeIdState(id);
    setResolvedTheme(resolveTheme(id));
    applyTheme(id);
    /* After the visual change, not before: storage throws in private mode, and
       an unguarded write here meant the theme silently refused to switch. */
    try { localStorage.setItem(STORAGE_KEY, id); } catch { /* private mode */ }

    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) return;

    await supabase
      .from("profiles")
      .update({ theme_preference: id })
      .eq("id", session.user.id);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeId(resolvedTheme === "mono" ? "dark" : "mono");
  }, [resolvedTheme, setThemeId]);

  const value = useMemo(
    () => ({ themeId, theme: themes[themeId], resolvedTheme, setThemeId, toggleTheme }),
    [themeId, resolvedTheme, setThemeId, toggleTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
