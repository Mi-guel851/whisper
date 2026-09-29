import { Audio } from "expo-av";

/**
 * The chat-send chirp.
 *
 * Kept short and low-latency: a successful send gets an immediate audible
 * confirmation without feeling like a push notification. Failures stay silent.
 */
let prepared: Promise<void> | null = null;
let sound: InstanceType<typeof Audio.Sound> | null = null;

async function prepare() {
  if (prepared) return prepared;
  prepared = (async () => {
    try {
      await Audio.setAudioModeAsync({
        playsInSilentModeIOS: true,
        staysActiveInBackground: false,
        shouldDuckAndroid: true,
      });
    } catch {
      /* Best-effort only. */
    }
    const loaded = await Audio.Sound.createAsync(
      require("../assets/sounds/send-snap.wav"),
      { shouldPlay: false, isLooping: false, volume: 0.65 },
      undefined,
      false
    );
    sound = loaded.sound;
  })().catch((error) => {
    prepared = null;
    sound = null;
    throw error;
  });
  return prepared;
}

export async function playSendTone() {
  try {
    await prepare();
    if (!sound) return;
    await sound.setPositionAsync(0);
    await sound.playAsync();
  } catch {
    /* Sound is additive, never required. */
  }
}

export function unloadSendTone() {
  if (sound) {
    void sound.unloadAsync().catch(() => {});
    sound = null;
  }
  prepared = null;
}
