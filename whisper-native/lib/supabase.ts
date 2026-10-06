import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient } from "@supabase/supabase-js";
import { AppState, Platform } from "react-native";

/**
 * The Supabase client.
 *
 * SAME PROJECT AS THE WEB APP — same tables, same RLS, same RPCs. Nothing in
 * this file invents a table, a policy or an edge function: the native app is a
 * second client of the backend the web app already speaks to, which is why the
 * queries in `lib/feed.ts`, `lib/dms.ts` and friends are copies of the ones in
 * `lib/feedApi.ts` and `app/inbox/page.tsx` rather than new ones.
 *
 * THREE THINGS DIFFER FROM THE BROWSER CLIENT, AND ALL THREE ARE FORCED
 *
 *  1. `storage: AsyncStorage` instead of localStorage. React Native has no
 *     localStorage, and without a storage adapter the session lives only in
 *     memory and the user is signed out on every cold start.
 *  2. `detectSessionInUrl: false` + `flowType: "pkce"`. This is a native
 *     client, so supabase-js must never inspect a browser `window.location`.
 *     Google sign-in uses `signInWithIdToken` directly and has no browser
 *     callback route; PKCE remains the client flow for any code-based provider.
 *  3. `autoRefreshToken` + an AppState listener. A phone app spends most of its
 *     life backgrounded. Supabase refreshes on a timer that browsers throttle
 *     and native timers simply suspend, so the refresh has to be kicked again
 *     when the app comes back to the foreground or the first request after a
 *     long sleep fails on an expired JWT.
 *
 * The URL and anon key are the same values the deployment uses (see README):
 * `EXPO_PUBLIC_SUPABASE_URL` / `EXPO_PUBLIC_SUPABASE_ANON_KEY`. They default to
 * localhost so a misconfigured build fails loudly at the first request instead
 * of silently talking to nothing.
 */

/* `||` and not `??`: an env var that is present but blank is what an unfilled
   `.env` produces, and `createClient("", "")` throws on import — the app would
   die before it could say what was missing. */
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || "http://localhost:54321";
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || "missing-anon-key";

/**
 * Whether this build was given a backend.
 *
 * Read by the sign-in screen, which says so plainly instead of letting the first
 * request fail with a DNS error against `http://localhost:54321`.
 */
export const hasSupabaseConfig = Boolean(
  process.env.EXPO_PUBLIC_SUPABASE_URL && process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY
);

/**
 * THE TRANSPORT BUDGET — why a skeleton must never become a permanent one.
 *
 * React Native's `fetch` has NO timeout. On a dead-but-open connection (weak
 * signal, a captive portal, a radio that blackholes packets — not airplane
 * mode, which fails fast) a query can hang for a minute and a half before the
 * OS gives up. Every offline-first nicety in `lib/offlineCache` depends on the
 * refresh FAILING so the screen can fall back to "cache + retry"; a hang is
 * worse than a failure, because a hanging screen keeps its skeleton instead
 * of showing the content it already has.
 *
 * So PostgREST and auth round-trips — small JSON requests whose response time
 * is the thing users experience — get a hard 25-second budget on reaching the
 * FIRST RESPONSE byte. Storage uploads/downloads are deliberately untouched:
 * a big photo PUT on a slow radio legitimately streams for longer, and
 * killing it would turn "slow" into "broken". Realtime is a WebSocket and
 * never passes through here at all.
 *
 * The budget covers only the wait for response headers; once headers are in,
 * the body may take as long as it needs. Timed-out requests throw a
 * `TypeError` whose message says "timed out", which `lib/errors.ts` and
 * `lib/net.ts` already classify as a transport failure — the same branch a
 * dead connection takes, which is exactly what makes screens degrade to cache
 * + offline chip instead of an error screen.
 */
const QUERY_BUDGET_MS = 25_000;

function requestBudgetMs(url: string): number | null {
  if (/\/(?:rest|auth)\/v1\//.test(url)) return QUERY_BUDGET_MS;
  return null;
}

const fetchWithBudget: typeof globalThis.fetch = async (input, init) => {
  let budget: number | null = null;
  try {
    const url = typeof input === "string" ? input : String((input as { url?: string }).url ?? input);
    budget = requestBudgetMs(url);
  } catch {
    budget = null;
  }
  if (budget === null) return fetch(input, init);

  const controller = new AbortController();
  let timedOut = false;
  const callerSignal = init?.signal ?? null;
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort();
    else callerSignal.addEventListener("abort", () => controller.abort());
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, budget);
  try {
    const response = await fetch(input, { ...init, signal: controller.signal });
    return response;
  } catch (error) {
    if (timedOut) throw new TypeError("Network request timed out");
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: false,
    flowType: "pkce",
  },
  global: { fetch: fetchWithBudget },
});

/**
 * Keeps the access token alive across backgrounding.
 *
 * `startAutoRefresh` is called when the app is active and `stopAutoRefresh`
 * when it is not. This is the pattern Supabase documents for React Native, and
 * it exists because the refresh timer is not trustworthy while the process is
 * suspended — starting it on resume is what makes the token current again
 * before the next query runs.
 */
export function startSupabaseAutoRefresh() {
  if (Platform.OS === "web") return () => {};

  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") void supabase.auth.startAutoRefresh();
    else void supabase.auth.stopAutoRefresh();
  });

  if (AppState.currentState === "active") void supabase.auth.startAutoRefresh();

  return () => {
    subscription.remove();
    void supabase.auth.stopAutoRefresh();
  };
}
