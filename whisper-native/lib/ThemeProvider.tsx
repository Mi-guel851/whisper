import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { StyleSheet } from "react-native";
import Animated, {
  cancelAnimation,
  interpolateColor,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { MOTION_TIMING } from "@/lib/motion";
import { useReducedMotion } from "@/lib/reducedMotion";
import { kvDeleteAsync, kvGet, kvGetAsync, kvIsNative, kvSetAsync } from "@/lib/storage";
import { subscribeToAuthChanges, supabase, withAuthTimeout } from "@/lib/supabase";
import { applyPalette, DARK, MONO, withAlpha, type Palette } from "@/lib/theme";

/**
 * THEME PROVIDER — DARK-FIRST EVERYWHERE (policy of 2026-10, §2).
 *
 * The rules this file implements:
 *
 *  - Dark is the default on every fresh launch, on logged-out and auth
 *    screens, and whenever no saved preference exists. The system theme is
 *    NOT followed unless the user explicitly chose "Follow the device".
 *  - The choice belongs to the DEVICE. Whatever this phone last painted is
 *    what it paints on the next cold start, signed in or out, and signing out
 *    no longer resets it. (It used to: "signed-out means dark" plus an account
 *    read that could only ever pull, never push — so a pick made here was
 *    overwritten by `profiles.theme_preference` on the next launch, which for
 *    every account that never had its row updated is the COLUMN DEFAULT,
 *    'dark', from 202608050001. That is the whole of "it overrides my theme and
 *    takes me back to black", and it is why the same complaint arrives after a
 *    logout: both were the same rule.)
 *  - The account copy is a REPLICATION, not an authority: it is read only when
 *    this device has no choice of its own (a fresh install, cleared storage),
 *    and when the two disagree the device's value is written across, so a
 *    preference set here follows the person to the next phone instead of being
 *    contradicted by the last one.
 *  - The choice applies instantly: the palette swaps under the existing
 *    `useStyles` subscription — no reload, no remount, no flash.
 *  - Instant open: the theme is read synchronously from MMKV in the state
 *    initializer, so the first painted frame is already in the user's theme
 *    and nothing waits on a `ready` gate. `ready` is true from the first
 *    render; the account reconciliation happens after, in the background.
 *
 * The old provider forced LIGHT on everyone until an "explicit" flag was set
 * (`whisper-theme-explicit-v1`). That whole mechanism is gone; the flag is
 * cleaned up once for users carrying it from that build.
 */

/* Two dark themes only: dark coloured + black-and-white mono. */
export type ThemePreference = "dark" | "mono";
export type ResolvedTheme = ThemePreference;

const STORAGE_KEY = "whisper-theme";
const LEGACY_EXPLICIT_KEY = "whisper-theme-explicit-v1";

/** Legacy stored "light"/"system" migrate to dark coloured; unknown = none. */
const normalizePreference = (value: unknown): ThemePreference | null =>
  value === "dark" || value === "mono"
    ? value
    : value === "light" || value === "system"
      ? "dark"
      : null;

/** Memory-mapped on real devices, AsyncStorage-backed in Expo Go/tests.
 *  `kvGetAsync` short-circuits on native hosts, so an installed user's legacy
 *  AsyncStorage theme would otherwise be invisible to MMKV and lost on upgrade.
 *  Migrate that value once, one-way, into MMKV on the first miss. */
let legacyThemeMigration: Promise<void> | null = null;
function migrateLegacyTheme(): Promise<void> {
  if (!legacyThemeMigration) {
    legacyThemeMigration = AsyncStorage.getItem(STORAGE_KEY)
      .then(async (legacy) => {
        if (legacy !== null && kvGet(STORAGE_KEY) === null) {
          await kvSetAsync(STORAGE_KEY, legacy);
        }
      })
      .catch(() => {});
  }
  return legacyThemeMigration;
}
async function readStoredTheme(): Promise<string | null> {
  const current = kvGet(STORAGE_KEY);
  if (current !== null || !kvIsNative()) return kvGetAsync(STORAGE_KEY);
  await migrateLegacyTheme();
  return kvGet(STORAGE_KEY);
}

/* The account reconciliation budget. It bounds a background nicety only:
   the device theme is already painted (synchronously, from MMKV) before
   this ever runs, and a hung profile read can delay nothing the user sees. */
const ACCOUNT_THEME_BUDGET_MS = 4_000;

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
  return resolved === "mono" ? MONO : DARK;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  /* SYNC INIT: MMKV is memory-mapped, so the device's choice is known in the
     very first render — no async gate, no getSession() in front of the first
     frame. A miss (fresh install, or the Expo Go fallback store before its
     AsyncStorage hydration) paints the dark default and the effect below
     applies any migrated/account value when it lands. */
  const [themeId, setThemeIdState] = useState<ThemePreference>(
    () => normalizePreference(kvGet(STORAGE_KEY)) ?? "dark"
  );
  const userPickedRef = useRef(false);
  const resolvedTheme: ResolvedTheme = themeId;

  useEffect(() => {
    let active = true;

    /**
     * Reconciliation with the account, in the direction that respects the user.
     *
     * Two cases and they are not symmetric:
     *
     *   • this device has never chosen → the account is the only witness, so
     *     adopt from it and mirror into storage;
     *   • this device HAS chosen → the device wins, and a `profiles` row that
     *     disagrees is corrected. Overwriting a fresh local pick with the account
     *     value is what produced the reported bug, because that column defaults to
     *     'dark' for every account whose row was never updated — a default is not
     *     a preference anybody expressed.
     *
     * Entirely background: the first frame already painted in the device
     * theme, and a palette swap is a subscription tick — no reload, no
     * remount, no flash of the wrong route.
     */
    const reconcileAccountTheme = async (userId: string, devicePreference: ThemePreference | null) => {
      try {
        const query = supabase.from("profiles").select("theme_preference").eq("id", userId).single();
        const result = await bounded(query, ACCOUNT_THEME_BUDGET_MS, null);
        if (!active || !result) return;
        const { data, error } = result;
        const accountTheme = error
          ? null
          : ((data as { theme_preference?: string } | null)?.theme_preference ?? null);

        if (!devicePreference) {
          const normalized = normalizePreference(accountTheme);
          if (!normalized || userPickedRef.current) return;
          setThemeIdState(normalized);
          void kvSetAsync(STORAGE_KEY, normalized).catch(() => {});
          if (accountTheme !== normalized) {
            void supabase.from("profiles").update({ theme_preference: normalized }).eq("id", userId).then(() => {});
          }
          return;
        }

        if (accountTheme === devicePreference) return;
        await bounded(
          withAuthTimeout("mirror theme", () =>
            supabase.from("profiles").update({ theme_preference: devicePreference }).eq("id", userId)
          ),
          ACCOUNT_THEME_BUDGET_MS,
          null
        );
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

    void (async () => {
      // Clean up the dead flag from the light-first build; harmless when absent.
      void kvDeleteAsync(LEGACY_EXPLICIT_KEY).catch(() => {});

      /* The async half of the device read: the one-way AsyncStorage→MMKV
         migration (and the fallback store's hydration) can still surface a
         choice the synchronous initializer could not see. Apply it unless
         the user has already picked in this process. */
      const storedRaw = await readStoredTheme().catch(() => null);
      if (!active) return;
      const storedPreference = normalizePreference(storedRaw);
      if (storedPreference && storedRaw !== storedPreference) {
        void kvSetAsync(STORAGE_KEY, storedPreference).catch(() => {});
      }
      if (storedPreference && !userPickedRef.current) {
        setThemeIdState(storedPreference);
      }

      /* Account reconciliation, after the first frame and off every critical
         path. getSession() may await a token refresh; that decides nothing
         about which theme the app opened in. */
      try {
        const { data, error } = await withAuthTimeout("getSession", () => supabase.auth.getSession());
        if (error) throw error;
        const userId = data.session?.user?.id;
        if (active && userId) await reconcileAccountTheme(userId, storedPreference);
      } catch {}
    })();

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const subscription = subscribeToAuthChanges((event, session) => {
      if (event === "SIGNED_IN" && session) {
        // The moment a user is in, this device's choice is replicated to the
        // account — and only borrowed from it when the device has none.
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
            const storedRaw = await readStoredTheme().catch(() => null);
            const stored = normalizePreference(storedRaw);
            if (stored) {
              if (storedRaw !== stored) void kvSetAsync(STORAGE_KEY, stored).catch(() => {});
              /* The device already knows what it wants; sign-in replicates that
                 to the account rather than replacing it. */
              if (pref !== stored) {
                void supabase.from("profiles").update({ theme_preference: stored }).eq("id", session.user.id);
              }
              setThemeIdState(stored);
            } else if (normalizePreference(pref)) {
              const normalized = normalizePreference(pref) as ThemePreference;
              setThemeIdState(normalized);
              await kvSetAsync(STORAGE_KEY, normalized);
              if (pref !== normalized) {
                void supabase.from("profiles").update({ theme_preference: normalized }).eq("id", session.user.id);
              }
            }
          } catch (error) {
            console.warn("[theme] could not load the account preference:", error);
          }
        })();
      }
      if (event === "SIGNED_OUT") {
        /* Logging out ends a session; it does not undo a preference. The old
           rule here was "back to the default surface: dark", which is how a
           deliberate light choice died the moment anybody signed out. Re-read
           the device value — including one the account mirrored in while it was
           live — and paint that. Only a device that never chose goes to dark. */
        void readStoredTheme()
          .then((value) => setThemeIdState(normalizePreference(value) ?? "dark"))
          .catch(() => setThemeIdState("dark"));
      }
    });
    return () => subscription.unsubscribe();
  }, []);

  useLayoutEffect(() => {
    applyPalette(paletteFor(resolvedTheme));
  }, [resolvedTheme]);

  const setThemeId = useCallback((id: ThemePreference) => {
    userPickedRef.current = true;
    setThemeIdState(id);
    void kvSetAsync(STORAGE_KEY, id).catch(() => {});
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
    setThemeId(resolvedTheme === "mono" ? "dark" : "mono");
  }, [resolvedTheme, setThemeId]);

  const value = useMemo(
    () => ({
      themeId,
      resolvedTheme,
      palette: paletteFor(resolvedTheme),
      setThemeId,
      toggleTheme,
      /* Settled from the first render: the initializer read MMKV
         synchronously. Kept in the shape for readiness consumers. */
      ready: true,
    }),
    [resolvedTheme, setThemeId, themeId, toggleTheme]
  );

  return (
    <ThemeContext.Provider value={value}>
      {children}
      <ThemeTransitionOverlay themeId={resolvedTheme} />
    </ThemeContext.Provider>
  );
}

/**
 * ANIMATED THEME SWITCH (Phase A finesse).
 *
 * The palette itself still swaps instantly underneath — text is painted in
 * the new theme's AA ink from the first frame, never mid-blend — and a
 * translucent wash of the outgoing accent crossfades to the incoming one
 * above it on effects timing, so dark↔mono reads as a transition rather
 * than a cut. The wash is capped at 14% alpha over an always-black canvas:
 * mono text (#E7E9EA) and muted (#8B949E) stay far above AA under it, and
 * it can never hide content. It is pointer-transparent, accessibility
 * hidden, absent on the first frame (instant open paints the stored theme
 * with no animation), and skipped entirely under reduced motion.
 */
const THEME_WASH_ALPHA = 0.14;

function ThemeTransitionOverlay({ themeId }: { themeId: ResolvedTheme }) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(1);
  const previous = useRef<ResolvedTheme | null>(null);
  const [wash, setWash] = useState<{ from: string; to: string } | null>(null);

  useEffect(() => {
    const from = previous.current;
    previous.current = themeId;
    if (!from) return;
    if (from === themeId || reduced) {
      /* Reduced motion arriving mid-wash must clear it, not freeze it. */
      progress.value = 1;
      setWash(null);
      return;
    }
    setWash({
      from: withAlpha(paletteFor(from).colors.cyan, THEME_WASH_ALPHA),
      to: withAlpha(paletteFor(themeId).colors.cyan, THEME_WASH_ALPHA),
    });
    progress.value = 0;
    progress.value = withTiming(1, MOTION_TIMING.slow, (finished) => {
      "worklet";
      if (finished) runOnJS(setWash)(null);
    });
    return () => cancelAnimation(progress);
  }, [themeId, reduced, progress]);

  const style = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    backgroundColor: wash
      ? interpolateColor(progress.value, [0, 1], [wash.from, wash.to])
      : "transparent",
  }));

  if (!wash) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, style]}
    />
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within ThemeProvider");
  return ctx;
}
