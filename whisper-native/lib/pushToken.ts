import AsyncStorage from "@react-native-async-storage/async-storage";

/**
 * The stored push token — a leaf module on purpose.
 *
 * This used to live in `lib/push.ts`, and `lib/notificationSounds.ts` imported
 * `readStoredPushToken` from there while `push.ts` imported
 * `restoreCustomChannelsOnLaunch` back — a require cycle. Metro tolerates a
 * cycle whose members only call each other inside functions, but it warns on
 * every bundle and the "uninitialized values" failure mode it warns about is
 * one top-level read away. The token store depends on nothing but
 * AsyncStorage, so it sits at the bottom of the graph and both modules import
 * it in one direction only:
 *
 *   push.ts ──────────────▶ notificationSounds.ts
 *      │                            │
 *      └────────▶ pushToken.ts ◀───┘
 */

const PUSH_TOKEN_KEY = "whisper:push-token";

/** The last token this device registered, so sign-out can revoke exactly it. */
export async function readStoredPushToken(): Promise<string | null> {
  try {
    return (await AsyncStorage.getItem(PUSH_TOKEN_KEY)) || null;
  } catch {
    return null;
  }
}

/** Remembers the token this device just registered. */
export async function writeStoredPushToken(token: string): Promise<void> {
  try {
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);
  } catch {
    /* Revocation falls back to the next registration; not worth failing for. */
  }
}

export async function clearStoredPushToken(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PUSH_TOKEN_KEY);
  } catch {
    /* Nothing to clear is the same as cleared. */
  }
}
