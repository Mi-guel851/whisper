import type { MediaScope } from "./mediaScope";
import {
  AudioQuality,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  type RecordingOptions,
} from "expo-audio";
import { useCallback, useEffect, useRef, useState } from "react";
import { Platform } from "react-native";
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

export type RecorderStatus = "idle" | "recording" | "paused" | "finishing";

export type Recorder = {
  status: RecorderStatus;
  /** Paused counts as recording for the UI's purposes: the panel stays up. */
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
  playsInSilentMode: true,
  shouldPlayInBackground: false,
  shouldRouteThroughEarpiece: false,
  interruptionMode: "duckOthers" as const,
};

export function useVoiceRecorder(scope?: MediaScope): Recorder {
  const recorder = useAudioRecorder(RECORDING_OPTIONS);
  const [status, setStatus] = useState<RecorderStatus>("idle");
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const recordingActiveRef = useRef(false);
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
    lifecycleRef.current++;
    return () => {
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
      metering.value = withSpring(Math.max(0.04, peak / 100), { damping: 18, stiffness: 220 });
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
    if (recordingActiveRef.current || (scope && !scope.isActive())) return;
    const lifecycle = lifecycleRef.current;
    const isCurrent = () => lifecycle === lifecycleRef.current;

    setError(null);
    completedRef.current = null;
    setCompleted(null);
    peaksRef.current = [];
    durationRef.current = 0;
    displayedSecondRef.current = 0;
    metering.value = 0.08;
    setElapsedMs(0);

    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!isCurrent()) return;
      if (!permission.granted) {
        setError("Microphone access was blocked. Allow it in your settings to send voice notes.");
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
      setError(safeErrorMessage(cause, "Couldn't start recording."));
      setStatus("idle");
      await setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => {});
    }
  }, [metering, recorder, scope]);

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
    // A short press can be released before permission/audio setup completes.
    // Wait for startup instead of leaving the microphone recording in the background.
    if (pendingStartRef.current) await pendingStartRef.current;
    if (stopTaskRef.current) await stopTaskRef.current;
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

      if (!uri) {
        setError("That recording couldn't be saved. Please try again.");
        return null;
      }

      const finished: VoiceRecording = {
        uri,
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
      setError(safeErrorMessage(cause, "Couldn't finish that recording."));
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
    // Invalidate permission/preparation awaits as well as a live microphone.
    lifecycleRef.current++;
    if (sampleTimerRef.current) { clearInterval(sampleTimerRef.current); sampleTimerRef.current = null; }
    if (recordingActiveRef.current) void stop();
  }), [scope, stop]);

  const cancel = useCallback(async () => {
    if (pendingStartRef.current) await pendingStartRef.current;
    const wasActive = recordingActiveRef.current;
    recordingActiveRef.current = false;
    completedRef.current = null;
    setCompleted(null);
    peaksRef.current = [];
    durationRef.current = 0;
    displayedSecondRef.current = 0;
    metering.value = 0.08;
    setElapsedMs(0);
    setStatus("idle");

    if (!wasActive) return;
    try {
      await recorder.stop();
      await setAudioModeAsync(PLAYBACK_AUDIO_MODE);
    } catch {
      /* Discarding a recording that already stopped is not worth a message. */
      await setAudioModeAsync(PLAYBACK_AUDIO_MODE).catch(() => {});
    }
  }, [metering, recorder]);

  const pause = useCallback(async () => {
    if (!recordingActiveRef.current) return;
    try {
      syncRecorderStatus();
      recorder.pause();
      metering.value = withSpring(0.06, { damping: 18, stiffness: 220 });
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
    isRecording: status === "recording" || status === "paused" || status === "finishing",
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
