import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Session } from "@supabase/supabase-js";

import { authStorageKey, parseStoredSession } from "./sessionRestoreCore";

/**
 * The device's own copy of the session — read without touching the network.
 *
 * `lib/sessionRestoreCore.ts` explains why this exists and what it is not. This
 * file is the storage half: one AsyncStorage read against the same key
 * supabase-js persists to, plus the local record this app keeps beside it.
 *
 * WHY A SECOND COPY IS KEPT
 *
 * Supabase's own entry is the source of truth and is what is read first. But a
 * user's session can be dropped by supabase-js in ways that leave the app's own
 * bookkeeping intact (a refresh that the server rejects and the client then
 * removes, a storage clear from a crash), and the reverse is also true. So the
 * app keeps a small mirror of the last session it successfully used:
 *
 *   `whisper:session-mirror:v1` → the same session JSON supabase wrote.
 *
 * It is only ever consulted when supabase's entry is missing, never in
 * preference to it, and it is cleared whenever a real sign-out happens. That
 * ordering is the point: the mirror exists to survive a lost storage entry, not
 * to keep somebody signed in after they signed out.
 */

/** The app's own copy of the last session it used. Versioned like every key. */
export const SESSION_MIRROR_KEY = "whisper:session-mirror:v1";

const SUPABASE_URL = process.env.EXPO_PUBLIC_SUPABASE_URL || "";

/** Where supabase-js keeps the live session. Exported for the tests. */
export const AUTH_KEY = authStorageKey(SUPABASE_URL);

async function readKey(key: string | null): Promise<string | null> {
  if (!key) return null;
  try {
    return await AsyncStorage.getItem(key);
  } catch (error) {
    console.warn("[session] could not read stored auth:", error);
    return null;
  }
}

/**
 * The session already on this device, or null when there genuinely is none.
 *
 * Local only: no fetch, no token refresh, no timeout budget to lose a race
 * against. Supabase's own entry wins when it is readable, because it is the one
 * the client itself maintains; the mirror is the fallback.
 */
export async function readStoredSession(): Promise<Session | null> {
  const primary = parseStoredSession(await readKey(AUTH_KEY));
  const mirror = parseStoredSession(await readKey(SESSION_MIRROR_KEY));
  /* Newer-of, not first-found. The legacy AsyncStorage entry can predate the
     MMKV migration while the mirror was refreshed after it (and the reverse
     happens when a write is interrupted); restoring the STALER of the two
     hands supabase-js a refresh token the server has already rotated, which
     is how a signed-in device argued itself into "sign in to continue". */
  if (primary && mirror) {
    return (mirror.expires_at ?? 0) > (primary.expires_at ?? 0) ? mirror : primary;
  }
  return primary ?? mirror;
}

/**
 * Forget every local copy of the session — supabase's entry AND the mirror.
 *
 * Called only when the session is proven dead (the server rejected its refresh
 * token) or really signed out; never on a network failure. Without this, a
 * dead session left in AsyncStorage resurrects on the next cold start and the
 * app re-enters the ghost state it was just walked out of: cached face and
 * name on screen, every live query 401, "sign in" on every action.
 */
export async function forgetStoredSession(): Promise<void> {
  await clearMirroredSession();
  try {
    if (AUTH_KEY) await AsyncStorage.removeItem(AUTH_KEY);
  } catch (error) {
    console.warn("[session] could not forget the stored auth entry:", error);
  }
}

/** Keeps the mirror in step with a session that is known good. */
export async function mirrorStoredSession(session: Session | null): Promise<void> {
  try {
    if (!session?.refresh_token) return;
    await AsyncStorage.setItem(SESSION_MIRROR_KEY, JSON.stringify(session));
  } catch (error) {
    console.warn("[session] could not mirror the session:", error);
  }
}

/** Drops the mirror. Called on a real sign-out, never on a network failure. */
export async function clearMirroredSession(): Promise<void> {
  try {
    await AsyncStorage.removeItem(SESSION_MIRROR_KEY);
  } catch (error) {
    console.warn("[session] could not clear the session mirror:", error);
  }
}
