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

/* Registration and sign-out both change this installation's token row. Queue
   them so a slow refresh cannot re-register the old account after its sign-out
   has already revoked the token, or erase the next account's token. */
let mutations: Promise<void> = Promise.resolve();
let owner: string | null = null;
let ownerGeneration = 0;

export function activatePushTokenOwner(userId: string): void {
  if (owner !== userId) {
    owner = userId;
    ownerGeneration += 1;
  }
}

export function deactivatePushTokenOwner(userId: string | null): boolean {
  // A stale release for A must not close the gate or clear the token for B.
  if (userId !== null && owner !== null && owner !== userId) return false;
  owner = null;
  ownerGeneration += 1;
  return true;
}

export function pushTokenOwnerGeneration(userId: string): number | null {
  return owner === userId ? ownerGeneration : null;
}

export function isCurrentPushTokenOwner(userId: string, generation: number | null): boolean {
  return generation !== null && owner === userId && ownerGeneration === generation;
}

export function serializePushTokenMutation<T>(operation: () => Promise<T>): Promise<T> {
  const next = mutations.then(operation, operation);
  mutations = next.then(() => undefined, () => undefined);
  return next;
}

/** The last token this device registered, so sign-out can revoke exactly it. */
export async function readStoredPushToken(): Promise<string | null> {
  try {
    return (await AsyncStorage.getItem(PUSH_TOKEN_KEY)) || null;
  } catch {
    return null;
  }
}

/** Remembers the token only after the backend has accepted its registration. */
export async function writeStoredPushToken(token: string): Promise<boolean> {
  try {
    await AsyncStorage.setItem(PUSH_TOKEN_KEY, token);
    return true;
  } catch {
    /* Without this value sign-out cannot reliably revoke the installation. */
    console.warn("[push] registered device token could not be saved locally");
    return false;
  }
}

export async function clearStoredPushToken(): Promise<void> {
  try {
    await AsyncStorage.removeItem(PUSH_TOKEN_KEY);
  } catch {
    /* Nothing to clear is the same as cleared. */
  }
}
