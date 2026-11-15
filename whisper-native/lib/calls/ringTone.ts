import { Platform } from "react-native";
import { startNativeRingback, stopNativeRingback } from "./callAudio";
import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { releaseAudioPlayer, waitForAudioPlayerLoad } from "@/lib/audioPlayer";
import { createRingbackController } from "@/lib/calls/ringbackCore";
import { RING_WINDOW_MS } from "@/lib/calls/incomingCallChannelCore";

/**
 * THE CALLER'S RINGBACK. AN INCOMING CALL DOES NOT USE THIS FILE.
 * The 30-second clip repeats the existing one-second tone / two-second silence
 * cadence ten times. It is deliberately NOT looped: native playback ends even
 * if JS timers are suspended. Delayed loading seeks into the same deadline.
 */
const ringback = createRingbackController({
  durationMs: RING_WINDOW_MS,
  configure: () => setAudioModeAsync({
    allowsRecording: false,
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    shouldRouteThroughEarpiece: false,
    interruptionMode: "duckOthers",
  }),
  create: () => createAudioPlayer(require("../../assets/sounds/ringback-30s.wav"), {
    updateInterval: 250,
    keepAudioSessionActive: true,
  }),
  waitForLoad: waitForAudioPlayerLoad,
  release: releaseAudioPlayer,
  onError: (error) => console.warn("[calls] ringback unavailable", error),
});

export function startRingTone(deadlineAt: number): boolean {
  // An older Android binary remains silent instead of stealing media focus.
  if (Platform.OS === "android" && startNativeRingback(deadlineAt)) return true;
  return ringback.start(deadlineAt);
}
/** Stop immediately on answer, cancellation, failure, or timeout. */
export function stopRingTone(): void { stopNativeRingback(); ringback.stop(); }

