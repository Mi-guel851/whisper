import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";

import { releaseAudioPlayer, waitForAudioPlayerLoad } from "@/lib/audioPlayer";

/**
 * The chat-send chirp.
 *
 * A successful send gets immediate, low-latency audible confirmation without
 * feeling like a push notification. Failures stay silent.
 */
let prepared: Promise<void> | null = null;
let player: AudioPlayer | null = null;
let generation = 0;

async function prepare(): Promise<void> {
  if (prepared) return prepared;
  const run = generation;

  const pending = (async () => {
    try {
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldPlayInBackground: false,
        shouldRouteThroughEarpiece: false,
        interruptionMode: "duckOthers",
      });
    } catch {
      /* Best-effort only. */
    }

    if (run !== generation) return;

    const next = createAudioPlayer(require("../assets/sounds/send-snap.wav"), {
      updateInterval: 100,
      keepAudioSessionActive: true,
    });
    next.volume = 0.65;
    player = next;

    try {
      await waitForAudioPlayerLoad(next);
      if (run !== generation) {
        if (player === next) player = null;
        releaseAudioPlayer(next);
      }
    } catch (cause) {
      if (player === next) player = null;
      releaseAudioPlayer(next);
      throw cause;
    }
  })();

  prepared = pending;
  try {
    await pending;
  } catch (cause) {
    if (prepared === pending) prepared = null;
    throw cause;
  }
}

export async function playSendTone() {
  try {
    await prepare();
    const current = player;
    if (!current?.isLoaded) return;
    await current.seekTo(0);
    if (player === current) current.play();
  } catch {
    /* Sound is additive, never required. */
  }
}

export function unloadSendTone() {
  generation++;
  const current = player;
  player = null;
  prepared = null;
  releaseAudioPlayer(current);
}
