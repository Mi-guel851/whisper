import type { AudioPlayer } from "expo-audio";

/** Wait until an expo-audio player has prepared its current source. */
export function waitForAudioPlayerLoad(player: AudioPlayer, timeoutMs = 20_000): Promise<void> {
  if (player.isLoaded) return Promise.resolve();

  return new Promise((resolve, reject) => {
    let settled = false;
    let subscription: { remove: () => void } | null = null;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      if (timeout !== undefined) clearTimeout(timeout);
      subscription?.remove();
      if (error) reject(error);
      else resolve();
    };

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
    if (settled) subscription.remove();
    else if (player.isLoaded) finish();
  });
}
