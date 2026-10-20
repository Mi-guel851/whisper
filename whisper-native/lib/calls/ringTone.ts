import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";

import { releaseAudioPlayer, waitForAudioPlayerLoad } from "@/lib/audioPlayer";

/**
 * THE CALLER'S RINGBACK — never the callee's ringtone.
 *
 * Outgoing only: the tone the person who placed the call hears while the other
 * phone rings. The bundled 8 kHz WAV preserves the web client's 440 + 480 Hz
 * burst and its one-second-on / two-seconds-off cadence. Failures stay silent.
 *
 * AN INCOMING CALL DOES NOT USE THIS FILE.
 *
 * The person being called is announced by the notification on Android's
 * `whisper_incoming_calls_v1` channel, whose sound is the phone's own default
 * ringtone (`Settings.System.DEFAULT_RINGTONE_URI`) — see
 * `lib/calls/incomingCallChannel.ts` and `plugins/withWhisperIncomingCall.js`.
 * Playing this file on the callee's side replaced the ringtone they chose for
 * their phone with a sound we picked, and doubled it whenever the notification
 * also rang. `startRingTone` is therefore called from `startCall` only.
 */

const BURST_ON_MS = 1_000;
const BURST_OFF_MS = 2_000;

let player: AudioPlayer | null = null;
let burstTimer: ReturnType<typeof setInterval> | null = null;
let started = false;
let prepared: Promise<void> | null = null;
let generation = 0;

async function prepare(run: number): Promise<void> {
  if (prepared) return prepared;

  const pending = (async () => {
    try {
      /* Keep incoming/outgoing ring bursts audible while the app is backgrounded. */
      await setAudioModeAsync({
        allowsRecording: false,
        playsInSilentMode: true,
        shouldPlayInBackground: true,
        shouldRouteThroughEarpiece: false,
        interruptionMode: "duckOthers",
      });
    } catch {
      /* Mode is best-effort; the burst itself is what matters. */
    }

    if (!started || run !== generation) return;

    const next = createAudioPlayer(require("../../assets/sounds/ring-burst.wav"), {
      updateInterval: 100,
      keepAudioSessionActive: true,
    });
    next.volume = 1;
    player = next;

    try {
      await waitForAudioPlayerLoad(next);
      if (!started || run !== generation) {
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

async function playBurst(): Promise<void> {
  const current = player;
  try {
    if (!current?.isLoaded) return;
    await current.seekTo(0);
    if (player === current) current.play();
  } catch {
    /* A refused burst is silent, not broken — see the module note. */
  }
}

/** Starts the ring. Idempotent — a second start before a stop is a no-op. */
export function startRingTone(): boolean {
  if (started) return started;

  started = true;
  const run = ++generation;
  void prepare(run)
    .then(() => {
      if (!started || run !== generation || !player?.isLoaded) return;
      /* First burst immediately, then the established one-on/two-off cadence. */
      void playBurst();
      burstTimer = setInterval(() => {
        if (started && run === generation) void playBurst();
      }, BURST_ON_MS + BURST_OFF_MS);
    })
    .catch(() => {
      if (run === generation) started = false;
    });

  return true;
}

/** Stops the ring and releases the player. Safe to call when not ringing. */
export function stopRingTone() {
  generation++;
  started = false;
  if (burstTimer) {
    clearInterval(burstTimer);
    burstTimer = null;
  }

  const current = player;
  player = null;
  prepared = null;
  releaseAudioPlayer(current);

  /* Hand the session back to ordinary playback. */
  void setAudioModeAsync({
    allowsRecording: false,
    playsInSilentMode: true,
    shouldPlayInBackground: false,
    shouldRouteThroughEarpiece: false,
    interruptionMode: "duckOthers",
  }).catch(() => {});
}
