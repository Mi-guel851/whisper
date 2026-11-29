import { retainMedia } from "./localFirst/media";
import { localAccount } from "./localFirst/account";
import { SPRINGS } from "@/lib/springs";
import type { MediaScope } from "./mediaScope";
import {
  AudioQuality,
  IOSOutputFormat,
  getRecordingPermissionsAsync,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from "expo-audio";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";
import { useSharedValue, withSpring, type SharedValue } from "react-native-reanimated";

import type { VoiceRecording } from "./types";
import { safeErrorMessage } from "@/lib/errors";

/**
 * Microphone capture for voice notes.
 *
 * The same contract as the web app's `lib/useVoiceRecorder.ts` — status,
 * elapsed time, live peaks, and a `stop()` that resolves a finished recording —
 * because the screens that use it are ports, and a different shape would mean
 * rewriting both of them rather than one.
 *
 * AAC in an MP4/M4A container is supported on both mobile platforms and is
 * accepted by the `voice-messages` bucket. Metering is sampled at 10 Hz and
 * persisted with the message so the receiver sees the sender's waveform.
 *
 * The elapsed clock is based on the recorder's duration rather than wall time,
 * so pausing or backgrounding cannot make the displayed duration drift from the
 * saved audio.
 */

export type RecorderStatus = "idle" | "starting" | "recording" | "paused" | "finishing";

export type Recorder = {
  status: RecorderStatus;
  /** Startup, pause and finalization keep the recording panel visible. */
  isRecording: boolean;
  isPaused: boolean;
  elapsedMs: number;
  /** Shared metering value: waveform animation stays on the UI thread. */
  metering: SharedValue<number>;
  error: string | null;
  clearError: () => void;
  start: () => Promise<void>;
  stop: () => Promise<VoiceRecording | null>;
  /** Auto-stop at the duration cap is delivered through this slot as well. */
  completed: VoiceRecording | null;
  consumeCompleted: () => VoiceRecording | null;
  cancel: () => Promise<void>;
  pause: () => Promise<void>;
  resume: () => Promise<void>;
};

/** AAC/MP4 on both platforms — see the note at the top of the file. */
const RECORDING_OPTIONS: RecordingOptions = {
  extension: ".m4a",
  isMeteringEnabled: true,
  sampleRate: 44100,
  numberOfChannels: 1,
  bitRate: 128000,
  android: {
    extension: ".m4a",
    outputFormat: "mpeg4",
    audioEncoder: "aac",
  },
  ios: {
    extension: ".m4a",
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.HIGH,
    sampleRate: 44100,
    linearPCMBitDepth: 16,
    linearPCMIsBigEndian: false,
    linearPCMIsFloat: false,
  },
  web: {
    mimeType: "audio/webm",
    bitsPerSecond: 128000,
  },
};

/** WhatsApp caps voice notes; an unbounded recorder is a memory leak with a UI. */
export const MAX_RECORDING_MS = 5 * 60 * 1000;

/** Peaks are sampled ~10/sec, matching the web client's stored waveform. */
const SAMPLE_INTERVAL_MS = 100;
const MAX_PEAK_SAMPLES = Math.ceil(MAX_RECORDING_MS / SAMPLE_INTERVAL_MS);

/** dBFS → 0–100. Silence sits near -60, a voice peaks around -10. */
function meteringToPeak(metering: number | undefined): number {
  if (typeof metering !== "number" || Number.isNaN(metering)) return 6;
  const floor = -60;
  const normalized = ((metering - floor) / -floor) * 100;
  return Math.max(4, Math.min(100, Math.round(normalized)));
}

const PLAYBACK_AUDIO_MODE = {
  allowsRecording: false,
  allowsBackgroundRecording: false,
  playsInSilentMode: true,
  shouldPlayInBackground: false,
  shouldRouteThroughEarpiece: false,
  interruptionMode: "duckOthers" as const,
};

/** Permission activities can briefly background Android. Wait only for the
 * explicit grant to return to the foreground, with cancellation and a deadline. */
function permissionForeground(signal: AbortSignal): Promise<void> {
  if (signal.aborted || AppState.currentState === "active") return Promise.resolve();
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = () => { clearTimeout(timer); subscription.remove(); signal.removeEventListener("abort", finish); resolve(); };
    const subscription = AppState.addEventListener("change", state => { if (state === "active") finish(); });
    signal.addEventListener("abort", finish, { once: true });
    timer = setTimeout(finish, 1000);
    if (signal.aborted || AppState.currentState === "active") finish();
  });
}

export function useVoiceRecorder(scope?: MediaScope, isScreenFocused?: () => boolean): Recorder {
  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recordingActiveRef = useRef(false);
  const mountedRef = useRef(true);
  const permissionPendingRef = useRef(false);
  const discardRef = useRef(false);
  const startAbortRef = useRef<AbortController | null>(null);
  const lifecycleRef = useRef(0);
  const sampleTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopTaskRef = useRef<Promise<VoiceRecording | null> | null>(null);
  const pendingStartRef = useRef<Promise<void> | null>(null);
  const peaksRef = useRef<number[]>([]);
  const durationRef = useRef(0);
  const displayedSecondRef = useRef(0);
  const metering = useSharedValue(0.08);
  const completedRef = useRef<VoiceRecording | null>(null);
  const [completed, setCompleted] = useState<VoiceRecording | null>(null);

  /** Never leave the microphone open behind a screen the user has left. */
  useEffect(() => {
    mountedRef.current = true;
    lifecycleRef.current++;
    return () => {
      mountedRef.current = false;
      startAbortRef.current?.abort();
      lifecycleRef.current++;
      const wasActive = recordingActiveRef.current;
      recordingActiveRef.current = false;
      if (wasActive && !stopTaskRef.current) {
        void Promise.resolve().then(() => recorder.stop()).catch((cause) => {
          console.warn("[recorder] Unmount cleanup failed.", cause);
        }).finally(() => {
          void setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => {});
        });
      }
    };
  }, [recorder]);

  /** expo-audio exposes recorder status by polling instead of a 10 Hz callback. */
  const syncRecorderStatus = useCallback(() => {
    let update;
    try {
      update = recorder.getStatus();
    } catch {
      return;
    }

    /* Ignore the idle status returned before the native recorder is prepared. */
    if (!update.canRecord && !update.isRecording && !update.durationMillis) return;

    if (typeof update.durationMillis === "number") {
      durationRef.current = Math.max(durationRef.current, update.durationMillis);
    }

    /* The recorder is sampled at 10 Hz, but React's elapsed clock only changes
       once per second so the transcript does not repaint for every meter tick. */
    const displayedSecond = Math.floor(durationRef.current / 1000);
    if (displayedSecond !== displayedSecondRef.current) {
      displayedSecondRef.current = displayedSecond;
      setElapsedMs(displayedSecond * 1000);
    }

    if (update.isRecording && typeof update.metering === "number") {
      const peak = meteringToPeak(update.metering);
      if (peaksRef.current.length < MAX_PEAK_SAMPLES) peaksRef.current.push(peak);
      metering.value = withSpring(Math.max(0.04, peak / 100), SPRINGS.snappy);
    }
  }, [metering, recorder]);

  useEffect(() => {
    if (status !== "recording" || (scope && !scope.isActive())) return;
    syncRecorderStatus();
    const interval = setInterval(syncRecorderStatus, SAMPLE_INTERVAL_MS);
    sampleTimerRef.current = interval;
    return () => { clearInterval(interval); if (sampleTimerRef.current === interval) sampleTimerRef.current = null; };
  }, [status, syncRecorderStatus, scope]);

  const beginRecording = useCallback(async () => {
    if (!mountedRef.current || recordingActiveRef.current || stopTaskRef.current) return;
    if (AppState.currentState !== "active" || (scope && !scope.isActive()) || (isScreenFocused && !isScreenFocused())) {
      setError("Return to this chat to record a voice note, then tap the microphone again.");
      return;
    }
    const lifecycle = lifecycleRef.current;
    const abort = new AbortController();
    startAbortRef.current = abort;
    const currentIntent = () => mountedRef.current && !abort.signal.aborted && lifecycle === lifecycleRef.current && (!isScreenFocused || isScreenFocused());
    const isCurrent = () => currentIntent() && AppState.currentState === "active" && (!scope || scope.isActive());

    discardRef.current = false;
    setStatus("starting");
    setError(null);
    completedRef.current = null;
    setCompleted(null);
    peaksRef.current = [];
    durationRef.current = 0;
    displayedSecondRef.current = 0;
    metering.value = 0.08;
    setElapsedMs(0);

    try {
      const existing = await getRecordingPermissionsAsync();
      if (!currentIntent()) return;
      let permission = existing;
      if (!existing.granted) {
        permissionPendingRef.current = true;
        permission = await requestRecordingPermissionsAsync();
        if (permission.granted && currentIntent()) await permissionForeground(abort.signal);
        permissionPendingRef.current = false;
      }
      if (!permission.granted) {
        if (currentIntent()) setError("Microphone access was blocked. Allow it in your settings to send voice notes.");
        return;
      }
      if (!isCurrent()) {
        if (mountedRef.current && !abort.signal.aborted) setError("Recording was interrupted. Tap the microphone to try again.");
        return;
      }

      /* Recording needs an exclusive play-and-record session on iOS. */
      await setAudioModeAsync({
        ...PLAYBACK_AUDIO_MODE,
        allowsRecording: true,
        interruptionMode: "doNotMix",
      });
      if (!isCurrent()) {
        await setAudioModeAsync(PLAYBACK_AUDIO_MODE);
        return;
      }
      await recorder.prepareToRecordAsync();
      if (!isCurrent()) {
        await recorder.stop();
        await setAudioModeAsync(PLAYBACK_AUDIO_MODE);
        return;
      }
      recorder.record();
      recordingActiveRef.current = true;
      setStatus("recording");
    } catch (cause) {
      if (!isCurrent()) {
        console.warn("[recorder] Recording setup cancelled during navigation.", cause);
        await setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch((error) => {
          console.warn("[recorder] Could not restore playback mode.", error);
        });
        return;
      }
      recordingActiveRef.current = false;
      setError(safeErrorMessage(cause, "Couldn't start recording. Check microphone access and try again."));
      setStatus("idle");
      await setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => {});
    } finally {
      permissionPendingRef.current = false;
      if (startAbortRef.current === abort) startAbortRef.current = null;
      if (mountedRef.current && !recordingActiveRef.current) setStatus("idle");
    }
  }, [metering, recorder, scope, isScreenFocused]);

  const start = useCallback((): Promise<void> => {
    if (pendingStartRef.current) return pendingStartRef.current;
    const pending = beginRecording();
    pendingStartRef.current = pending;
    void pending.finally(() => {
      if (pendingStartRef.current === pending) pendingStartRef.current = null;
    }).catch(() => {});
    return pending;
  }, [beginRecording]);

  const finishRecording = useCallback(async (): Promise<VoiceRecording | null> => {
    // A stop may arrive while permission/audio setup is still pending.
    // Settle startup before touching the native recorder.
    if (pendingStartRef.current) await pendingStartRef.current;
    // stop() owns deduplication. Awaiting stopTaskRef here after startup would
    // await this very promise and leave the microphone permanently busy.
    if (!recordingActiveRef.current) return null;

    setStatus("finishing");

    try {
      syncRecorderStatus();
      /* Capture before stop: the native API resets its duration when finalized. */
      durationRef.current = Math.max(durationRef.current, recorder.getStatus().durationMillis);
      await recorder.stop();
      recordingActiveRef.current = false;
      const uri = recorder.uri;

      /* Restore normal playback routing; otherwise sounds can remain at call volume. */
      await setAudioModeAsync(PLAYBACK_AUDIO_MODE);
      setStatus("idle");

      if (discardRef.current || !mountedRef.current) return null;
      if (!uri) {
        setError("That recording couldn't be saved. Please try again.");
        return null;
      }

      const owner=localAccount();
      const stagingId=`recording:${Date.now()}`;
      const stableUri=owner?await retainMedia({owner,id:stagingId,uri,kind:"staging",protected:true,viewOnce:true,extension:"m4a",durationMs:durationRef.current}):uri;
      const finished: VoiceRecording = {
        uri:stableUri,
        stagingId:owner?stagingId:undefined,
        durationMs: durationRef.current,
        waveform: peaksRef.current.length > 0 ? [...peaksRef.current] : [10, 20, 30],
        mimeType: "audio/mp4",
        extension: "m4a",
      };
      completedRef.current = finished;
      setCompleted(finished);
      return finished;
    } catch (cause) {
      recordingActiveRef.current = false;
      setStatus("idle");
      if (!discardRef.current && mountedRef.current) setError(safeErrorMessage(cause, "Couldn't finish that recording."));
      await setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => {});
      return null;
    }
  }, [recorder, syncRecorderStatus]);

  const stop = useCallback((): Promise<VoiceRecording | null> => {
    if (sampleTimerRef.current) { clearInterval(sampleTimerRef.current); sampleTimerRef.current = null; }
    if (stopTaskRef.current) return stopTaskRef.current;
    const task = finishRecording();
    stopTaskRef.current = task;
    void task.finally(() => { if (stopTaskRef.current === task) stopTaskRef.current = null; }).catch(() => {});
    return task;
  }, [finishRecording]);
  useEffect(() => scope?.subscribe(() => {
    // A system permission activity may pause the app without leaving this
    // chat. Never exempt a route blur or an already-running microphone.
    if (permissionPendingRef.current && isScreenFocused?.()) return;
    startAbortRef.current?.abort();
    lifecycleRef.current++;
    if (sampleTimerRef.current) { clearInterval(sampleTimerRef.current); sampleTimerRef.current = null; }
    if (recordingActiveRef.current) void stop();
  }), [scope, stop, isScreenFocused]);

  const cancel = useCallback(async () => {
    discardRef.current = true;
    startAbortRef.current?.abort();
    lifecycleRef.current++;
    if (pendingStartRef.current) await pendingStartRef.current;
    // Share one native stop with an in-flight stop/review operation.
    if (stopTaskRef.current) await stopTaskRef.current;
    else if (recordingActiveRef.current) await stop();
    completedRef.current = null;
    setCompleted(null);
    peaksRef.current = [];
    durationRef.current = 0;
    displayedSecondRef.current = 0;
    metering.value = 0.08;
    setElapsedMs(0);
    if (mountedRef.current) setStatus("idle");
  }, [metering, stop]);

  const pause = useCallback(async () => {
    if (!recordingActiveRef.current) return;
    try {
      syncRecorderStatus();
      recorder.pause();
      metering.value = withSpring(0.06, SPRINGS.snappy);
      setStatus("paused");
    } catch {
      setError("Couldn't pause the recording.");
    }
  }, [metering, recorder, syncRecorderStatus]);

  const resume = useCallback(async () => {
    if (!recordingActiveRef.current) return;
    try {
      recorder.record();
      setStatus("recording");
    } catch {
      setError("Couldn't resume the recording.");
    }
  }, [recorder]);

  const consumeCompleted = useCallback(() => {
    const finished = completedRef.current;
    completedRef.current = null;
    setCompleted(null);
    return finished;
  }, []);

  const clearError = useCallback(() => setError(null), []);

  /* Auto-stop at the cap for every entry point, even if the panel stays open. */
  useEffect(() => {
    if (status !== "recording" || elapsedMs < MAX_RECORDING_MS) return;
    void stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elapsedMs, status]);

  return {
    status,
    isRecording: status === "starting" || status === "recording" || status === "paused" || status === "finishing",
    isPaused: status === "paused",
    elapsedMs,
    metering,
    error,
    clearError,
    start,
    stop,
    completed,
    consumeCompleted,
    cancel,
    pause,
    resume,
  };
}

/** The platform's recording extension, for a filename. */
export const RECORDING_EXTENSION = Platform.select({ ios: "m4a", android: "m4a", default: "webm" }) ?? "m4a";
