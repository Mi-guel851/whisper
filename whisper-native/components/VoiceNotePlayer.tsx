import { isOnline } from "@/lib/net";
import { localMedia,currentMediaOwner } from "@/lib/localFirst/media";
import { useVoiceNoteProximity } from "@/lib/voiceNoteProximity";
import { readableBubble } from "@/lib/bubbleContrast";
import { takeVoicePlayback, ownsVoicePlayback, releaseVoicePlayback, consumeVoiceAutoplay, isVoicePlaybackCallActive } from "@/lib/voicePlaybackFocus";
import { ChatMediaScopeContext } from "./chat/MediaScope";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { ViewOnceMark } from "@/components/ViewOnceMark";
import { ViewOnceContent } from "@/components/ViewOnceContent";
import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioStatus,
} from "expo-audio";
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Waveform } from "./Waveform";
import { formatDuration } from "@/lib/format";
import { releaseAudioPlayer, waitForAudioPlayerLoad } from "@/lib/audioPlayer";
import { COLORS, GLASS, useStyles } from "@/lib/theme";
import { Spinner } from "@/components/Spinner";

/**
 * Plays a voice note.
 *
 * `uri` may be a local file (a note the user just recorded), a remote URL, or —
 * for a view-once note — a value produced by the claim route. The player is
 * created only when playback is requested and is removed on unmount, so merely
 * scrolling through voice notes does not load every audio file.
 *
 * Playback of a view-once note begins only after the caller has claimed it, so
 * the one-play promise is enforced before any audio is loaded on the device.
 */
export function VoiceNotePlayer({
  uri,
  durationMs,
  peaks,
  onClaim,
  autoPlay = false,
  viewOnce = false,
  consumed = false,
  onConsumed,
  tone = "incoming",
  foreground,
  controlColor,
  messageId,
}: {
  messageId?: string;
  /** Null while the note is still being claimed. */
  uri: string | null;
  durationMs: number | null;
  peaks: number[] | null;
  /** Claims the audio, for a view-once note that has not been opened yet. */
  onClaim?: () => Promise<string | null>;
  autoPlay?: boolean;
  /** A claimed one-time note may pause/resume once, but cannot replay after it finishes. */
  viewOnce?: boolean;
  /** Parent state keeps the one-play rule intact if a virtualized bubble remounts. */
  consumed?: boolean;
  onConsumed?: () => void;
  /** `incoming` is a glass bubble; `outgoing` is the gradient one. */
  tone?: "incoming" | "outgoing";
  foreground?: string;
  controlColor?: string;
}) {
  const styles = useStyles(makeStyles);
  const mediaScope = useContext(ChatMediaScopeContext);
  const playerRef = useRef<AudioPlayer | null>(null);
  const playerUriRef = useRef<string | null>(null);
  const playerSubscriptionRef = useRef<{ remove: () => void } | null>(null);
  const loadingRef = useRef<Promise<AudioPlayer | null> | null>(null);
  const setupRef = useRef<Promise<AudioPlayer | null> | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "playing" | "paused" | "error">("idle");
  const [position, setPosition] = useState(0);
  const resumePosition = useRef(0);
  const [measuredDuration, setMeasuredDuration] = useState<number | null>(null);
  const [rate, setRate] = useState(1);
  const rateRef = useRef(1);
  const trackWidth = useRef(1);
  const [source, setSource] = useState<string | null>(uri);
  const [error, setError] = useState<string | null>(null);
  const [finishedOnce, setFinishedOnce] = useState(consumed);
  const claimed = useRef(false);
  const mountedRef = useRef(true);
  const generationRef = useRef(0);
  const finishedOnceRef = useRef(consumed);
  const finishHandledRef = useRef(false);
  const viewOnceRef = useRef(viewOnce);
  useVoiceNoteProximity(status === "playing");
  const onConsumedRef = useRef(onConsumed);

  const sourceUriRef = useRef(uri); sourceUriRef.current = uri;
  const removeSubscription = useCallback(() => {
    const subscription = playerSubscriptionRef.current;
    playerSubscriptionRef.current = null;
    try { subscription?.remove(); } catch { /* The native player may already be gone. */ }
  }, []);
  const stopPlayback = useCallback(() => {
    releaseVoicePlayback(stopPlayback);
    generationRef.current++;
    loadingRef.current = null;
    setupRef.current = null;
    removeSubscription();
    const hadSource = Boolean(playerUriRef.current || sourceUriRef.current);
    const player = playerRef.current;
    if (!viewOnceRef.current && player) {
      try { if (player.isLoaded) resumePosition.current = Math.max(0, Math.round(player.currentTime * 1000)); } catch {}
    }
    try { player?.pause(); } catch {}
    playerRef.current = null;
    playerUriRef.current = null;
    releaseAudioPlayer(player);
    setStatus(viewOnceRef.current ? "idle" : "paused");
    setPosition(viewOnceRef.current ? 0 : resumePosition.current);
    if (viewOnceRef.current && hadSource && !finishedOnceRef.current) {
      finishedOnceRef.current = true;
      setFinishedOnce(true);
      onConsumedRef.current?.();
    }
  }, [removeSubscription]);
  useEffect(() => mediaScope?.subscribe(stopPlayback), [mediaScope, stopPlayback]);

  viewOnceRef.current = viewOnce;
  onConsumedRef.current = onConsumed;

  useEffect(() => {
    generationRef.current++;
    removeSubscription();
    releaseAudioPlayer(playerRef.current); playerRef.current = null;
    playerUriRef.current = null; loadingRef.current = null; setupRef.current = null;
    setSource(uri);
    resumePosition.current = 0; setPosition(0);
    setMeasuredDuration(null);
  }, [uri]);
  useEffect(() => {
    if (consumed) {
      finishedOnceRef.current = true;
      setFinishedOnce(true);
    }
  }, [consumed]);

  const onPlaybackStatus = useCallback((update: AudioStatus) => {
    if (!mountedRef.current || !update.isLoaded || (mediaScope && !mediaScope.isActive())) return;
    if (Number.isFinite(update.duration) && update.duration > 0) setMeasuredDuration(Math.round(update.duration * 1000));
    if (!viewOnceRef.current && (update.playing || update.didJustFinish)) {
      resumePosition.current = Math.max(0, Math.round(update.currentTime * 1000));
      setPosition(resumePosition.current);
    }

    if (update.didJustFinish && !finishHandledRef.current) {
      finishHandledRef.current = true;
      releaseVoicePlayback(stopPlayback);
      // Completed notes must not keep native players and status listeners
      // alive for the rest of a long chat. Replay creates a fresh player.
      removeSubscription();
      const completed = playerRef.current;
      playerRef.current = null;
      playerUriRef.current = null;
      releaseAudioPlayer(completed);
      setStatus("idle");
      resumePosition.current = 0; setPosition(0);
      if (viewOnceRef.current) {
        finishedOnceRef.current = true;
        setFinishedOnce(true);
        onConsumedRef.current?.();
      }
    }
  }, [mediaScope, removeSubscription, stopPlayback]);

  /* One player per mounted bubble; release its native resources on unmount. */
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      releaseVoicePlayback(stopPlayback);
      generationRef.current++;
      loadingRef.current = null;
      removeSubscription();
      const hadSource = Boolean(playerUriRef.current || uri);
      const player = playerRef.current;
      playerRef.current = null;
      playerUriRef.current = null;
      releaseAudioPlayer(player);
      // A claimed one-look note cannot restart after row removal/recycling.
      if (viewOnceRef.current && hadSource && !finishedOnceRef.current) {
        finishedOnceRef.current = true;
        onConsumedRef.current?.();
      }
    };
  }, []);

  const loadPlayer = useCallback(async (): Promise<AudioPlayer | null> => {
    const generation = generationRef.current;
    const current = () => mountedRef.current && generationRef.current === generation && (!mediaScope || mediaScope.isActive());
    if (!current()) return null;
    let target = uri ?? source;
    const owner=currentMediaOwner();
    if(!viewOnce&&owner&&messageId&&(!target||!/^file:/i.test(target))){const saved=await localMedia(owner,`voice:${messageId}`);if(saved)target=saved;}
    if(!current())return null;
    if (!isOnline() && (!target || /^https?:/i.test(target))) {
      setStatus("error"); setError("This voice note isn’t saved on this phone yet. Download it when connected."); return null;
    }

    /* A view-once note is claimed exactly once, when the user first plays it. */
    if (!target && onClaim && !claimed.current) {
      claimed.current = true;
      target = await onClaim();
      if (!mountedRef.current) return null;
      if (!target) {
        setStatus("error");
        setError("That voice note is no longer available.");
        return null;
      }
      setSource(target);
    }

    if (!target) {
      setStatus("error");
      setError("That voice note is no longer available.");
      return null;
    }

    if (playerRef.current && playerUriRef.current === target && playerRef.current.isLoaded) {
      return playerRef.current;
    }
    if (loadingRef.current) return loadingRef.current;

    /* A changed source gets a fresh player; the previous one must not survive. */
    removeSubscription();
    releaseAudioPlayer(playerRef.current);
    playerRef.current = null;
    playerUriRef.current = null;

    await setAudioModeAsync({
      allowsRecording: false,
      playsInSilentMode: true,
      shouldPlayInBackground: false,
      shouldRouteThroughEarpiece: false,
      interruptionMode: "doNotMix",
    });

    if (!current()) return null;
    const player = createAudioPlayer({ uri: target }, { updateInterval: 100, downloadFirst: false });
    playerRef.current = player;
    playerUriRef.current = target;
    playerSubscriptionRef.current = player.addListener("playbackStatusUpdate", update => {
      if (current() && playerRef.current === player) onPlaybackStatus(update);
    });

    const pending = waitForAudioPlayerLoad(player)
      .then(() => {
        if (!current() || playerRef.current !== player) {
          if (playerRef.current === player) {
            removeSubscription();
            playerRef.current = null; releaseAudioPlayer(player);
          }
          return null;
        }
        onPlaybackStatus(player.currentStatus);
        return player;
      })
      .catch((cause) => {
        if (playerRef.current === player) {
          removeSubscription();
          playerRef.current = null;
          playerUriRef.current = null;
          releaseAudioPlayer(player);
        }
        throw cause;
      })
      .finally(() => {
        if (loadingRef.current === pending) loadingRef.current = null;
      });
    loadingRef.current = pending;
    return pending;
  }, [onClaim, onPlaybackStatus, uri, source, mediaScope, removeSubscription]);

  const ensureLoaded = useCallback((): Promise<AudioPlayer | null> => {
    if (setupRef.current) return setupRef.current;
    const task = loadPlayer();
    setupRef.current = task;
    void task.finally(() => { if (setupRef.current === task) setupRef.current = null; }).catch(() => {});
    return task;
  }, [loadPlayer]);

  const toggle = useCallback(async () => {
    const generation = generationRef.current;
    if (mediaScope && !mediaScope.isActive()) return;
    if (viewOnce && finishedOnce) return;

    if (status === "playing") {
      playerRef.current?.pause();
      setStatus("paused");
      return;
    }

    if (isVoicePlaybackCallActive()) { setError("Finish the call before playing a voice note."); return; }
    const ticket = takeVoicePlayback(stopPlayback);
    const owns = () => mountedRef.current && generation === generationRef.current && ownsVoicePlayback(stopPlayback, ticket) && (!mediaScope || mediaScope.isActive());
    setError(null);
    setStatus("loading");
    try {
      const player = await ensureLoaded();
      if (!player || !owns()) return;

      if (player.currentStatus.didJustFinish || (player.duration > 0 && player.currentTime >= player.duration)) {
        resumePosition.current = 0;
        await player.seekTo(0);
      } else if (!viewOnce && resumePosition.current > 0 && Math.abs(player.currentTime * 1000 - resumePosition.current) > 100) {
        await player.seekTo(resumePosition.current / 1000);
      }
      if (!owns()) return;
      finishHandledRef.current = false;
      player.setPlaybackRate(rateRef.current);
      player.play();
      setStatus("playing");
    } catch {
      if (!mountedRef.current || generation !== generationRef.current || (mediaScope && !mediaScope.isActive())) return;
      releaseVoicePlayback(stopPlayback);
      removeSubscription();
      const failed = playerRef.current; playerRef.current = null; playerUriRef.current = null;
      releaseAudioPlayer(failed);
      setStatus("error");
      setError("Couldn't play that voice note.");
    }
  }, [ensureLoaded, finishedOnce, status, viewOnce, mediaScope, stopPlayback, removeSubscription]);

  /* Only a user-tapped claim can request autoplay; a recycled row cannot. */
  useEffect(() => {
    if (!autoPlay || !uri || !consumeVoiceAutoplay(mediaScope ?? playerRef, uri)) return;
    void toggle();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoPlay, uri, mediaScope]);

  const cycleRate = useCallback(() => {
    const next = rateRef.current === 1 ? 1.5 : rateRef.current === 1.5 ? 2 : 1;
    try { playerRef.current?.setPlaybackRate(next); } catch { return; }
    rateRef.current = next;
    setRate(next);
  }, []);
  const seek = useCallback(async (x: number) => {
    if (viewOnce || (mediaScope && !mediaScope.isActive())) return;
    const generation = generationRef.current;
    const duration = playerRef.current?.duration ?? (measuredDuration ?? durationMs ?? 0) / 1000;
    const seconds = Math.max(0, Math.min(1, x / Math.max(1, trackWidth.current))) * duration;
    // Seeking an idle row must not allocate another player or change audio mode.
    resumePosition.current = Math.round(seconds * 1000); setPosition(resumePosition.current);
    try {
      const player = playerRef.current;
      if (player?.isLoaded) await player.seekTo(seconds);
      if (mountedRef.current && generation === generationRef.current) setPosition(resumePosition.current);
    } catch { /* The play control provides the retry/error state. */ }
  }, [durationMs, measuredDuration, mediaScope, viewOnce]);
  const total = (measuredDuration ?? durationMs ?? 0) / 1000;
  const progress = total > 0 ? Math.min(1, position / 1000 / total) : 0;
  const accent = foreground ?? (tone === "outgoing" ? "#FFFFFF" : COLORS.text);
  const buttonColor = controlColor ?? accent;
  const buttonInk = readableBubble([buttonColor, buttonColor], COLORS.background).ink;

  if (viewOnce) return (
    <View>
    <Pressable onPress={toggle} disabled={status === "loading" || finishedOnce}
      accessibilityRole="button" accessibilityLabel={finishedOnce ? "Voice message played once" : status === "playing" ? "Pause voice message" : "Play voice message once"}
      style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 28 }}>
      <ViewOnceContent kind="voice" color={accent} opened={finishedOnce} loading={status === "loading"} />
      {!finishedOnce && (status === "playing" || status === "paused") && <Ionicons name={status === "playing" ? "pause" : "play"} size={14} color={accent} />}
    </Pressable>
    {error ? <Text style={styles.error} accessibilityLiveRegion="polite">{error}</Text> : null}
    </View>
  );
  return (
    <View style={[styles.row, viewOnce && styles.rowOnce, tone === "outgoing" && styles.rowOutgoing]}>
      <Pressable
        onPress={toggle}
        disabled={status === "loading" || (viewOnce && finishedOnce)}
        style={[styles.button, { backgroundColor: buttonColor }, tone === "outgoing" && styles.buttonOutgoing, viewOnce && finishedOnce && styles.buttonConsumed]}
        accessibilityRole="button"
        accessibilityLabel={
          viewOnce && finishedOnce
            ? "Voice note played once"
            : status === "playing"
              ? "Pause voice note"
              : "Play voice note"
        }
      >
        {status === "loading" ? (
          <Spinner size="small" color={buttonInk} />
        ) : (
          <Ionicons
            name={viewOnce && finishedOnce ? "checkmark" : status === "playing" ? "pause" : "play"}
            size={16}
            color={buttonInk}
          />
        )}
      </Pressable>

      <View style={[styles.body, viewOnce && { flex: 0 }]}>
        {!viewOnce && <Pressable accessibilityRole="button" accessibilityLabel="Seek voice note" onLayout={event => { trackWidth.current = event.nativeEvent.layout.width; }} onPress={event => { void seek(event.nativeEvent.locationX); }}><Waveform
          peaks={peaks ?? []}
          progress={progress}
          bars={34}
          height={32}
          color={accent}
          inactiveColor={tone === "outgoing" ? (accent === "#FFFFFF" ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)") : COLORS.subtle}
        /></Pressable>}
        <View style={styles.timeRow}>
        <Text style={[styles.time, { color: accent }]}>
          {status === "playing" || status === "paused"
            ? formatDuration(position)
            : formatDuration(measuredDuration ?? durationMs ?? 0)}
        </Text>
        {!viewOnce && <Pressable onPress={cycleRate} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Playback speed ${rate} times. Change speed`} style={styles.speed}>
          <Text style={[styles.speedText, { color: accent }]}>{rate}×</Text>
        </Pressable>}
        </View>
      </View>

      {viewOnce ? (
        /* The same circled 1 the locked pill promised: a view-once note in
           its playable moment is still a view-once note, and once consumed
           the ring hollows and dims rather than vanishing, so the row keeps
           saying what it was. Never overlapping the waveform, duration or
           the play target — it takes the row's trailing slot. */
        <ViewOnceMark size={17} color={accent} opened={finishedOnce} opacity={finishedOnce ? 0.55 : 1} />
      ) : null}

      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

/** Static waveform until the user's tap requests the existing signed URL.
 * Scrolling a normal voice note never allocates or preloads an audio player. */
export function VoiceNotePreview({ durationMs, peaks, foreground, loading, controlColor }: { controlColor?: string; durationMs: number | null; peaks: number[] | null; foreground: string; loading: boolean }) {
  const styles = useStyles(makeStyles);
  const buttonColor = controlColor ?? foreground;
  const buttonInk = readableBubble([buttonColor, buttonColor], COLORS.background).ink;
  return <View style={styles.row}>
    <View style={[styles.button, { backgroundColor: buttonColor }]}>{loading ? <Spinner size="small" color={buttonInk} /> : <Ionicons name="play" size={16} color={buttonInk} />}</View>
    <View style={styles.body}>
      <Waveform peaks={peaks ?? []} progress={0} bars={34} height={32} color={foreground} inactiveColor={foreground === "#FFFFFF" ? "rgba(255,255,255,0.45)" : "rgba(0,0,0,0.45)"} />
      <View style={styles.timeRow}>
        <Text style={[styles.time, { color: foreground }]}>{formatDuration(durationMs ?? 0)}</Text>
        <View style={styles.speed}><Text style={[styles.speedText, { color: foreground }]}>1×</Text></View>
      </View>
    </View>
  </View>;
}

const makeStyles = () => StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 8, width: 248, maxWidth: "100%", minWidth: 0, flexShrink: 1 },
  rowOnce: { width: undefined, minWidth: 112 },
  rowOutgoing: {},
  button: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.purple,
  },
  buttonOutgoing: {},
  buttonConsumed: { opacity: 0.68 },
  body: { flex: 1, minWidth: 0, gap: 2 },
  time: { color: COLORS.muted, fontSize: 10, fontWeight: "500" },
  timeRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  speed: { borderRadius: 8, backgroundColor: "rgba(128,128,160,0.12)", paddingHorizontal: 5, paddingVertical: 1 },
  speedText: { fontSize: 9, fontWeight: "700" },
  error: { color: COLORS.danger, fontSize: 11, maxWidth: 120 },
});

