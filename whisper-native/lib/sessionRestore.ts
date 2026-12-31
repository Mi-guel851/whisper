import { kvGetAsync } from "./storage";
import { readSecureSession,writeSecureSession,deleteSecureSession } from "./localFirst/secureSession";
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { Session } from "@supabase/supabase-js";

import { authStorageKey, parseStoredSession } from "./sessionRestoreCore";
import { supabaseStorage } from "./storage";

/**
 * The device's own copy of the session — read without touching the network.
 *
 * `lib/sessionRestoreCore.ts` explains why this exists and what it is not. This
 * file reads the canonical adapter supabase-js writes and a durable session
 * mirror beside it. A newer mirror may repair a stale copy for the same user.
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
 * A mirror never replaces a different user's canonical session. Both copies
 * are cleared whenever a real sign-out happens.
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
 * against. For one owner, use the newer expiry; across owners, the canonical
 * adapter wins. The mirror also survives a lost canonical storage entry.
 */
export async function readStoredSession(): Promise<Session | null> {
  /* Primary and mirror in parallel (each is itself a chunked SecureStore
     read): serializing them doubled the bridge trips on the cold-start
     path for no ordering benefit — the newer-of choice below is unchanged. */
  const [explicitLogout, primaryRaw, secureMirrorRaw] = await Promise.all([
    kvGetAsync("whisper-explicit-logout"),
    AUTH_KEY ? supabaseStorage.getItem(AUTH_KEY).catch(() => null) : Promise.resolve(null),
    readSecureSession(SESSION_MIRROR_KEY).catch(() => null),
  ]);
  if (explicitLogout === "1") return null;
  // Read the same MMKV/AsyncStorage adapter the auth client actually writes.
  // A migrated legacy AsyncStorage token can already have been rotated.
  const primary = parseStoredSession(primaryRaw);
  let mirrorRaw = secureMirrorRaw;
  if(!mirrorRaw){mirrorRaw=await readKey(SESSION_MIRROR_KEY).catch(()=>null);if(mirrorRaw){await writeSecureSession(SESSION_MIRROR_KEY,mirrorRaw).catch(()=>{});await AsyncStorage.removeItem(SESSION_MIRROR_KEY).catch(()=>{})}}
  const mirror = parseStoredSession(mirrorRaw);
  /* Newer-of, not first-found. The legacy AsyncStorage entry can predate the
     MMKV migration while the mirror was refreshed after it (and the reverse
     happens when a write is interrupted); restoring the STALER of the two
     hands supabase-js a refresh token the server has already rotated, which
     is how a signed-in device argued itself into "sign in to continue". */
  if (primary && mirror) {
    if (primary.user.id !== mirror.user.id) return primary;
    if ((mirror.expires_at ?? 0) > (primary.expires_at ?? 0)) {
      if (AUTH_KEY) await supabaseStorage.setItem(AUTH_KEY, JSON.stringify(mirror)).catch(() => {});
      return mirror;
    }
    return primary;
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
    if (AUTH_KEY) {
      await supabaseStorage.removeItem(AUTH_KEY);
      await AsyncStorage.removeItem(AUTH_KEY);
    }
  } catch (error) {
    console.warn("[session] could not forget the stored auth entry:", error);
  }
}

/** Keeps the mirror in step with a session that is known good. */
export async function mirrorStoredSession(session: Session | null): Promise<void> {
  try {
    if (!session?.refresh_token) return;
    await writeSecureSession(SESSION_MIRROR_KEY, JSON.stringify(session));
    await AsyncStorage.removeItem(SESSION_MIRROR_KEY);
  } catch (error) {
    console.warn("[session] could not mirror the session:", error);
  }
}

/** Drops the mirror. Called on a real sign-out, never on a network failure. */
export async function clearMirroredSession(): Promise<void> {
  try {
    await deleteSecureSession(SESSION_MIRROR_KEY);
    await AsyncStorage.removeItem(SESSION_MIRROR_KEY);
  } catch (error) {
    console.warn("[session] could not clear the session mirror:", error);
  }
}

