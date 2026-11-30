import type { AudioPlayer } from "expo-audio";

const releasedPlayers = new WeakSet<AudioPlayer>();
const pendingLoads = new WeakMap<AudioPlayer, Set<(error: Error) => void>>();

/** Release once, cancelling load listeners before destroying the native object. */
export function releaseAudioPlayer(player: AudioPlayer | null): void {
  if (!player || releasedPlayers.has(player)) return;
  releasedPlayers.add(player);
  // Native removal can be asynchronous. Silence first, then release resources.
  try { player.pause(); } catch { /* The player may already be unavailable. */ }
  for (const cancel of pendingLoads.get(player) ?? []) {
    cancel(new Error("Audio player was released."));
  }
  try {
    player.remove();
  } catch (error) {
    console.warn("[audio] Native player cleanup failed.", error);
  }
}

/** Wait until an expo-audio player has prepared its current source. */
export function waitForAudioPlayerLoad(player: AudioPlayer, timeoutMs = 20_000): Promise<void> {
  if (releasedPlayers.has(player)) return Promise.reject(new Error("Audio player was released."));
  try {
    if (player.isLoaded) return Promise.resolve();
  } catch (error) {
    return Promise.reject(error);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    let subscription: { remove: () => void } | null = null;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (timeout !== undefined) clearTimeout(timeout);
      pendingLoads.get(player)?.delete(finish);
      try {
        subscription?.remove();
      } catch (cause) {
        console.warn("[audio] Load listener cleanup failed.", cause);
      }
      if (error) reject(error);
      else resolve();
    };

    const waiters = pendingLoads.get(player) ?? new Set();
    waiters.add(finish);
    pendingLoads.set(player, waiters);
    timeout = setTimeout(() => finish(new Error("Audio took too long to load.")), timeoutMs);
    try {
      subscription = player.addListener("playbackStatusUpdate", (status) => {
        if (status.isLoaded) finish();
      });
    } catch (cause) {
      finish(cause instanceof Error ? cause : new Error("Couldn't monitor audio loading."));
      return;
    }

    /* An event can fire synchronously while registering the listener. */
    try {
      if (settled) subscription.remove();
      else if (player.isLoaded) finish();
    } catch (cause) {
      finish(cause instanceof Error ? cause : new Error("Audio player became unavailable."));
    }
  });
}
