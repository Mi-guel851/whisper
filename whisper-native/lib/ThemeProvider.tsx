import AsyncStorage from "@react-native-async-storage/async-storage";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useState, type ReactNode } from "react";

import { kvDeleteAsync, kvGet, kvGetAsync, kvIsNative, kvSetAsync } from "@/lib/storage";
import { subscribeToAuthChanges, supabase, withAuthTimeout } from "@/lib/supabase";
import { applyPalette, DARK, MONO, type Palette } from "@/lib/theme";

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
 *  - The handoff gate: BootSplash will not reveal until `ready` is true (see
 *    the module-level flag below), so the first painted frame is already in
 *    the user's theme. A storage read that never returns is failed open.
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
 *   1. MMKV (`whisper-theme`, with a one-way AsyncStorage migration) and the
 *      *local* session — both local reads, both bounded below;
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
  return resolved === "mono" ? MONO : DARK;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [themeId, setThemeIdState] = useState<ThemePreference>("dark");
  const [ready, setReady] = useState(false);
  const resolvedTheme: ResolvedTheme = themeId;

  useEffect(() => {
    let active = true;

    /** Opens the gate exactly once, in the theme we decided on. */
    const settle = (next: ThemePreference) => {
      if (!active) return;
      setThemeIdState(next);
      setReady(true);
      markHydrated();
    };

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
     * Bounded both ways: a profile read or write is a nicety, never a reason to
     * keep the user behind the launch surface.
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
          if (!normalized) return;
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

    /* THE FALLBACKS MUST NOT OVERRIDE EITHER. Both fail-open paths below paint
       "dark", which is the exact thing this file stopped doing on purpose — so on
       a device slow enough that the bounded reads miss their budget, a chosen
       theme could still be erased at launch. A second, unbounded read of the same
       key feeds only those fallbacks (the gated path is untouched), and a device
       that really never chose still gets dark. */
    let devicePreference: ThemePreference | null = null;
    void readStoredTheme()
      .then((value) => {
        devicePreference = normalizePreference(value);
      })
      .catch(() => {});
    const fallbackTheme = (): ThemePreference => devicePreference ?? "dark";

    async function initTheme() {
      // Clean up the dead flag from the light-first build; harmless when absent.
      void kvDeleteAsync(LEGACY_EXPLICIT_KEY).catch(() => {});

      /* 1. Local state only, both reads bounded. Neither of these touches the
         network: MMKV is memory-mapped on the device, and `getSession()` reads
         the persisted session. (`getSession()` can await a token refresh in
         supabase-js when the stored token has expired — an expired token must
         not decide which theme the app opens in.) */
      const [stored, sessionResult] = await Promise.all([
        bounded<unknown>(readStoredTheme(), LOCAL_THEME_BUDGET_MS, null),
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

      /* The stored choice IS the theme, for this device, whoever is signed in.
         "dark" only ever means "this device has never been told otherwise",
         which is the same fresh-launch default the web app paints with. */
      const storedPreference: ThemePreference | null = normalizePreference(stored);
      if (storedPreference && stored !== storedPreference) {
        void kvSetAsync(STORAGE_KEY, storedPreference).catch(() => {});
      }
      const selected: ThemePreference = storedPreference ?? "dark";

      // 2. The first frame paints now.
      settle(selected);

      // 3. Reconcile with the account, after the gate is already open.
      const userId = (sessionResult?.session as { user?: { id?: string } } | undefined)?.user?.id;
      if (userId) {
        void reconcileAccountTheme(userId, storedPreference);
      } else {
        /* The session read hit its budget (a token refresh on a slow network).
           Ask again off the critical path: a signed-in account still gets its
           row brought in line, and a device with no preference of its own still
           picks the account's up. */
        void (async () => {
          try {
            const { data, error } = await withAuthTimeout("getSession", () => supabase.auth.getSession());
            if (error) throw error;
            const lateUserId = data.session?.user?.id;
            if (active && lateUserId) await reconcileAccountTheme(lateUserId, storedPreference);
          } catch {}
        })();
      }
    }

    void initTheme().catch((error) => {
      console.warn("[theme] initialization failed open:", error);
      settle(fallbackTheme());
    });
    /* The gate can never outlive this: whatever the reads above do, the app is
       open after the budget — in the device's own theme if it has one, in dark
       if it does not. This is the second half of the fix for "a launch that never
       finished left the app behind a black layer". */
    const failOpen = setTimeout(() => settle(fallbackTheme()), THEME_FAIL_OPEN_MS);

    return () => {
      active = false;
      clearTimeout(failOpen);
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
