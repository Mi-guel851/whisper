import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { useColorScheme } from "react-native";

import { subscribeToAuthChanges, supabase, withAuthTimeout } from "@/lib/supabase";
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

/**
 * THE HYDRATION BUDGETS.
 *
 * The gate exists so the first painted frame is already in the user's theme —
 * that stays. What must never come back is a *network round trip* inside it:
 * `profiles.theme_preference` used to be awaited before `ready`, so a slow or
 * hung server held the launch (and, because `RootShell` renders no navigator
 * until the theme reports ready, could leave the app behind the launch layer
 * until the nine-second ceiling).
 *
 * The order is now:
 *
 *   1. AsyncStorage (`whisper-theme`) and the *local* session — both local
 *      reads, both bounded below, and normally done in single-digit ms;
 *   2. render in that theme immediately and mark the gate open;
 *   3. reconcile with the account's stored preference in the background, and
 *      swap the palette if it differs (a palette swap is a subscription tick —
 *      no reload, no remount, no flash of the wrong route).
 *
 * Only a device that has never stored a theme AND is signed in can see the
 * swap, and it lands within the launch floor anyway.
 */
const LOCAL_THEME_BUDGET_MS = 1_000;
const ACCOUNT_THEME_BUDGET_MS = 4_000;
/** Hard ceiling: after this, the gate is open whatever has happened. */
const THEME_FAIL_OPEN_MS = 2_000;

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

    /** Opens the gate exactly once, in the theme we decided on. */
    const settle = (next: ThemePreference) => {
      if (!active) return;
      setThemeIdState(next);
      setReady(true);
      markHydrated();
    };

    /** The account's preference, bounded: a profile row is a nicety, never a
     *  reason to keep the user on the launch surface. Adopts and mirrors it. */
    const adoptAccountTheme = async (userId: string) => {
      try {
        const query = supabase.from("profiles").select("theme_preference").eq("id", userId).single();
        const result = await bounded(query, ACCOUNT_THEME_BUDGET_MS, null);
        if (!active || !result) return;
        const { data, error } = result;
        const profileTheme = (data as { theme_preference?: string } | null)?.theme_preference;
        if (error || !isPreference(profileTheme)) return;
        setThemeIdState(profileTheme);
        void AsyncStorage.setItem(STORAGE_KEY, profileTheme).catch(() => {});
      } catch {}
    };

    /** Resolves with `promise`'s value, or `fallback` if it takes longer than
     *  `ms`. The real promise starts immediately — the timer only decides when
     *  to stop waiting, never when to begin. */
    /* `PromiseLike`, not `Promise`: a PostgREST builder is thenable but not a
       `Promise` subtype (no `catch`/`finally` of its own), and it is exactly
       the kind of hung-able request this budget exists to bound. */
    const bounded = <T,>(promise: PromiseLike<T>, ms: number, fallback: T): Promise<T> =>
      new Promise<T>((resolve) => {
        const timer = setTimeout(() => resolve(fallback), ms);
        Promise.resolve(promise).then(
          (value) => {
            clearTimeout(timer);
            resolve(value);
          },
          () => {
            clearTimeout(timer);
            resolve(fallback);
          }
        );
      });

    async function initTheme() {
      // Clean up the dead flag from the light-first build; harmless when absent.
      void AsyncStorage.removeItem(LEGACY_EXPLICIT_KEY).catch(() => {});

      /* 1. Local state only, both reads bounded. Neither of these touches the
         network: AsyncStorage is SQLite on the device, and `getSession()` reads
         the persisted session. (`getSession()` can await a token refresh in
         supabase-js when the stored token has expired — an expired token must
         not decide which theme the app opens in.) */
      const [stored, sessionResult] = await Promise.all([
        bounded<unknown>(AsyncStorage.getItem(STORAGE_KEY), LOCAL_THEME_BUDGET_MS, null),
        bounded<{ session: unknown } | null>(
          withAuthTimeout("getSession", () => supabase.auth.getSession()).then(({ data, error }) => {
            if (error) throw error;
            return data;
          }),
          LOCAL_THEME_BUDGET_MS,
          null
        ),
      ]);

      if (!active) return;

      /* Dark-first, in the two rules the guard test pins:
         a saved preference is honoured with no "explicit" gate in front of it,
         and a signed-out surface is always dark — storage is not consulted for
         it. The stored value is left in place: it belongs to the account and
         returns on the next sign-in. */
      const signedIn = Boolean(sessionResult?.session);
      let selected: ThemePreference = "dark";
      if (isPreference(stored)) selected = stored;
      if (!signedIn) selected = "dark";

      // 2. The first frame paints now.
      settle(selected);

      // 3. Reconcile with the account, after the gate is already open.
      const userId = (sessionResult?.session as { user?: { id?: string } } | undefined)?.user?.id;
      if (userId) {
        void adoptAccountTheme(userId);
      } else {
        /* The session read hit its budget (a token refresh on a slow network).
           Ask again off the critical path: if it turns out to be a signed-in
           user, their account preference still follows them. */
        void (async () => {
          try {
            const { data, error } = await withAuthTimeout("getSession", () => supabase.auth.getSession());
            if (error) throw error;
            const lateUserId = data.session?.user?.id;
            if (active && lateUserId) await adoptAccountTheme(lateUserId);
          } catch {}
        })();
      }
    }

    void initTheme().catch((error) => {
      console.warn("[theme] initialization failed open:", error);
      settle("dark");
    });
    /* The gate can never outlive this: whatever the reads above do, the app is
       open in dark (the correct default for every fresh launch) after the
       budget. This is the second half of the fix for "a launch that never
       finished left the app behind a black layer". */
    const failOpen = setTimeout(() => settle("dark"), THEME_FAIL_OPEN_MS);

    return () => {
      active = false;
      clearTimeout(failOpen);
    };
  }, []);

  useEffect(() => {
    const subscription = subscribeToAuthChanges((event, session) => {
      if (event === "SIGNED_IN" && session) {
        // Pick up (or adopt) the account's preference the moment the user is in.
        return (async () => {
          try {
            const { data, error } = await withAuthTimeout("load account theme", () =>
              supabase
                .from("profiles")
                .select("theme_preference")
                .eq("id", session.user.id)
                .single()
            );
            if (error) throw error;
            const pref = (data as { theme_preference?: string } | null)?.theme_preference;
            if (isPreference(pref)) {
              setThemeIdState(pref);
              await AsyncStorage.setItem(STORAGE_KEY, pref);
            }
          } catch (error) {
            console.warn("[theme] could not load the account preference:", error);
          }
        })();
      }
      if (event === "SIGNED_OUT") {
        // Back to the default surface: dark.
        setThemeIdState("dark");
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useLayoutEffect(() => {
    applyPalette(paletteFor(resolvedTheme));
  }, [resolvedTheme]);

  const setThemeId = useCallback((id: ThemePreference) => {
    setThemeIdState(id);
    void AsyncStorage.setItem(STORAGE_KEY, id).catch(() => {});
    void (async () => {
      try {
        const { data, error } = await withAuthTimeout("getSession", () => supabase.auth.getSession());
        if (error) throw error;
        const session = data.session;
        if (!session) return;
        const update = await withAuthTimeout("save account theme", () =>
          supabase.from("profiles").update({ theme_preference: id }).eq("id", session.user.id)
        );
        if (update.error) throw update.error;
      } catch (error) {
        console.warn("[theme] could not save the account preference:", error);
      }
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
