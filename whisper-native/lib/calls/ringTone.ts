import { createAudioPlayer, setAudioModeAsync } from "expo-audio";
import { releaseAudioPlayer, waitForAudioPlayerLoad } from "@/lib/audioPlayer";
import { createRingbackController } from "@/lib/calls/ringbackCore";

/**
 * THE CALLER'S RINGBACK. AN INCOMING CALL DOES NOT USE THIS FILE.
 * The three-second asset contains one second of 440/480 Hz and two seconds of
 * silence. Native looping continues even when JS timers are suspended.
 */
const ringback = createRingbackController({
  configure: () => setAudioModeAsync({
    allowsRecording: false,
    playsInSilentMode: true,
    shouldPlayInBackground: true,
    shouldRouteThroughEarpiece: false,
    interruptionMode: "duckOthers",
  }),
  create: () => createAudioPlayer(require("../../assets/sounds/ringback-loop.wav"), {
    updateInterval: 250,
    keepAudioSessionActive: true,
  }),
  waitForLoad: waitForAudioPlayerLoad,
  release: releaseAudioPlayer,
  onError: (error) => console.warn("[calls] ringback unavailable", error),
});

export function startRingTone(): boolean { return ringback.start(); }
/** Stop immediately on answer, cancellation, failure, or timeout. */
export function stopRingTone(): void { ringback.stop(); }
