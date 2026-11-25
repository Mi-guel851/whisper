import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { HintCeremonyGlyph } from "./HintCeremonyGlyph";
import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppState, StyleSheet, Text, View, type ViewStyle } from "react-native";
import { SpringModal as Modal } from "@/components/SpringModal";
import Animated, {
  cancelAnimation,
  runOnJS,
  ReduceMotion,
  Easing,
  useAnimatedStyle,
  useAnimatedReaction,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { SafeAreaView } from "react-native-safe-area-context";

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { GlassCard } from "@/components/GlassCard";
import { GradientButton } from "@/components/GradientButton";
import { vibrate } from "@/lib/haptics";
import {
  CEREMONY_REDUCED_MS,
  CEREMONY_TOTAL_MS,
  CEREMONY_HOLD_AT_MS,
  ceremonyPhaseAt,
  ceremonyMessageAt,
} from "@/lib/hintCeremony";
import { COLORS, GLASS, useStyles } from "@/lib/theme";

/** Preparation and opening each require a completed UI-thread animation.
 * Background time never skips either gate. A single progress, pulse, radar and
 * burst value drive the visuals; no per-piece timers or per-frame JS updates.
 */

export type CeremonyBackend = "preparing" | "pending" | "success" | "error";

const CONFETTI_COLORS = ["#8B5CF6", "#22D3EE", "#EC4899", "#FBBF24", "#4ADE80", "#F472B6", "#A78BFA"];
const PIECES = 24;

type PieceSpec = { angle: number; distance: number; size: number; color: string; round: boolean; delay: number };

function makePieces(): PieceSpec[] {
  const pieces: PieceSpec[] = [];
  for (let i = 0; i < PIECES; i += 1) {
    pieces.push({
      angle: (i * 137.5) % 360, // golden angle: even, natural spread
      distance: 120 + ((i * 53) % 260),
      size: 5 + ((i * 7) % 7),
      color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
      round: i % 4 === 0,
      delay: ((i * 29) % 40) / 100,
    });
  }
  return pieces;
}

export function HintUnlockCeremony({
  visible,
  backend,
  error,
  reveal,
  onDone,
  onPrepared,
  onReveal,
  onRetry,
  onClose,
}: {
  visible: boolean;
  backend: CeremonyBackend;
  error?: string;
  /** The platform's existing hint reveal rows - rendered only after authorization + completed opening. */
  reveal: React.ReactNode;
  onDone: () => void;
  onPrepared: () => void;
  onReveal: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const reduced = useReducedMotion();
  const styles = useStyles(makeStyles);
  const [elapsed, setElapsed] = useState(0);
  const [revealing, setRevealing] = useState(false);
  const generation = useRef(0);
  const prepared = useRef(false);
  const presented = useRef(false);
  const backendRef = useRef(backend);
  backendRef.current = backend;
  const callbacks = useRef({ onPrepared, onReveal });
  callbacks.current = { onPrepared, onReveal };
  const progress = useSharedValue(0);
  const pulse = useSharedValue(0);
  const radar = useSharedValue(0);
  const burst = useSharedValue(0);
  const active = useRef(AppState.currentState === "active");
  const preparationComplete = (run: number) => {
    if (generation.current !== run || !active.current || prepared.current) return;
    prepared.current = true;
    setElapsed(CEREMONY_TOTAL_MS);
    callbacks.current.onPrepared();
  };
  const openingComplete = (run: number) => {
    if (generation.current !== run || !active.current || presented.current || backendRef.current !== "success") return;
    presented.current = true;
    setRevealing(true);
    callbacks.current.onReveal();
  };
  const resume = () => {
    if (!active.current) return;
    const run = generation.current;
    if (backendRef.current === "preparing" && !prepared.current) {
      const duration = reduced ? CEREMONY_REDUCED_MS : CEREMONY_TOTAL_MS;
      if (progress.value >= 1) { preparationComplete(run); return; }
      progress.value = withTiming(1, { duration: Math.max(1, duration * (1 - progress.value)), easing: Easing.linear, reduceMotion: ReduceMotion.Never }, finished => {
        if (finished) runOnJS(preparationComplete)(run);
      });
    } else if (backendRef.current === "success" && !presented.current) {
      if (burst.value >= 1) { openingComplete(run); return; }
      burst.value = withTiming(1, { duration: Math.max(1, (reduced ? 200 : 1800) * (1 - burst.value)), easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never }, finished => {
        if (finished) runOnJS(openingComplete)(run);
      });
    }
  };
  const resumeRef = useRef(resume);
  resumeRef.current = resume;

  useEffect(() => {
    if (!visible) return;
    generation.current += 1;
    prepared.current = backendRef.current !== "preparing";
    presented.current = false;
    setRevealing(false);
    progress.value = prepared.current ? 1 : 0;
    burst.value = 0;
    active.current = AppState.currentState === "active";
    if (!reduced) {
      pulse.value = withRepeat(withSequence(withTiming(1, { duration: 1100 }), withTiming(0, { duration: 1100 })), -1, false);
      radar.value = withRepeat(withTiming(360, { duration: 5000, easing: Easing.linear }), -1, false);
    }
    resumeRef.current();
    const ticker = setInterval(() => {
      if (active.current) setElapsed(Math.round(progress.value * CEREMONY_TOTAL_MS));
    }, 250);
    const subscription = AppState.addEventListener("change", next => {
      active.current = next === "active";
      if (active.current) resumeRef.current();
      else { cancelAnimation(progress); cancelAnimation(burst); }
    });
    return () => {
      generation.current += 1;
      clearInterval(ticker); subscription.remove();
      cancelAnimation(progress); cancelAnimation(burst); cancelAnimation(pulse); cancelAnimation(radar);
    };
  }, [visible, reduced]);
  useEffect(() => {
    if (!visible) return;
    if (backend === "error") { cancelAnimation(progress); cancelAnimation(burst); return; }
    if (backend === "success") vibrate("success");
    resumeRef.current();
  }, [backend, visible]);

  useAnimatedReaction(() => Math.floor(progress.value * CEREMONY_TOTAL_MS / 1000), (second, previous) => {
    if (second !== previous) runOnJS(setElapsed)(second * 1000);
  }, []);
  const presentationTime = backend === "success" ? elapsed : Math.min(elapsed, CEREMONY_HOLD_AT_MS);
  const phase = ceremonyPhaseAt(presentationTime).id;
  const celebrating = backend === "success" && !revealing;
  const message = backend === "pending" ? "Confirming your unlock…"
    : backend === "success" ? "Hint successfully unlocked!"
    : ceremonyMessageAt(presentationTime) || "Preparing your hint…";
  const pieces = useMemo(makePieces, []);
  const ringStyle = useAnimatedStyle(() => ({ opacity: 0.3 + 0.3 * (1 - pulse.value), transform: [{ scale: 1 + 0.025 * pulse.value }] }));
  const radarStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${radar.value}deg` }] }));
  const progressStyle = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` as `${number}%` }));

  return <MotionPresence>{(
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        {/* The global theme's own canvas, with a brand tint wash over it -
            dark theme keeps the atmospheric night, light theme stays light. */}
        <View
          pointerEvents="none"
          style={borderlessPopupStyle([StyleSheet.absoluteFill, { backgroundColor: GLASS.tint === "dark" ? "rgba(23, 12, 58, 0.55)" : "rgba(139, 92, 246, 0.07)" }])}
        />
        {/* atmospheric rings + scanline motes */}
        <View pointerEvents="none" style={borderlessPopupStyle(StyleSheet.absoluteFill)}>
          {[0, 1, 2].map((ring) => (
            <Animated.View
              key={ring}
              style={borderlessPopupStyle([
                styles.ring,
                {
                  width: 180 + ring * 90,
                  height: 180 + ring * 90,
                  borderColor: ring === 1 ? "rgba(34,211,238,0.22)" : "rgba(139,92,246,0.25)",
                },
                ringStyle,
              ])}
            />
          ))}
          {!reduced &&
            [0, 1, 2, 3, 4, 5].map((i) => (
              <Animated.View key={i} style={borderlessPopupStyle([styles.mote, { left: `${12 + i * 15}%`, top: `${22 + ((i * 23) % 52)}%`, backgroundColor: i % 2 ? "#22D3EE" : "#8B5CF6" }, ringStyle])} />
            ))}
        </View>

        {/* phase 3 radar */}
        {(phase === "trace" || phase === "analyze") && !reduced ? (
          <View pointerEvents="none" style={borderlessPopupStyle(styles.radarWrap)}>
            <Animated.View style={borderlessPopupStyle([styles.radar, radarStyle])} />
            <Ionicons name="location" size={22} color="#22D3EE" style={styles.radarPin} />
          </View>
        ) : null}

        {/* celebration: one burst value drives every piece */}
        {celebrating && !reduced ? (
          <View pointerEvents="none" style={borderlessPopupStyle(StyleSheet.absoluteFill)}>
            <View style={borderlessPopupStyle(styles.burstCenter)}>
              {pieces.map((piece, i) => (
                <ConfettiPiece key={i} piece={piece} burst={burst} />
              ))}
            </View>
          </View>
        ) : null}

        <View style={borderlessPopupStyle(styles.stage)}>
          {backend === "error" ? (
            <GlassCard level="medium" radius={20} style={borderlessPopupStyle(styles.panel)}>
              <HintCeremonyGlyph kind="shield" size={44} color={COLORS.danger} />
              <Text style={styles.errorTitle}>The unlock didn&apos;t complete</Text>
              <Text style={styles.errorBody}>{error || "Something interrupted the secure connection."}</Text>
              <Text style={styles.errorNote}>No hint was revealed. If coins were spent, the unlock is already yours — retry loads it without a second charge.</Text>
              <View style={borderlessPopupStyle(styles.errorActions)}>
                <GradientButton label="Try again" icon="refresh" onPress={onRetry} style={{ flex: 1 }} />
                <GradientButton label="Close" icon="close" onPress={onClose} variant="ghost" style={{ flex: 1 }} />
              </View>
            </GlassCard>
          ) : revealing ? (
            <View style={borderlessPopupStyle(styles.revealWrap)}>
              <GlassCard level="medium" radius={20} style={borderlessPopupStyle(styles.revealCard)}>
                {reveal}
              </GlassCard>
              <GradientButton label="Continue" icon="checkmark" onPress={onDone} />
            </View>
          ) : (
            <>
              <View style={borderlessPopupStyle([styles.glyph, celebrating && styles.glyphOpen])}>
                <HintCeremonyGlyph kind={celebrating ? "open" : "lock"} size={celebrating ? 38 : 34} color={celebrating ? "#FBBF24" : "#22D3EE"} />
              </View>
              <Text style={styles.message} accessibilityLiveRegion="polite">
                {backend === "success" && celebrating ? "Your hint is ready" : message}
              </Text>
              <View style={borderlessPopupStyle(styles.track)}>
                <Animated.View style={borderlessPopupStyle([styles.fill, progressStyle])} />
              </View>
            </>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  )}</MotionPresence>;
}

const makeStyles = () =>
  StyleSheet.create({
    root: {
      flex: 1,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.background,
    },
      ring: { position: "absolute", alignSelf: "center", top: "32%", borderRadius: 9999, borderWidth: 1 },
      mote: { position: "absolute", width: 3, height: 3, borderRadius: 2 },
      radarWrap: { position: "absolute", top: "30%", alignSelf: "center", width: 260, height: 260 },
      radar: {
    width: 260,
    height: 260,
    borderRadius: 130,
    borderWidth: 1,
    borderColor: "rgba(34,211,238,0.25)",
    backgroundColor: "rgba(34,211,238,0.10)",
      },
      radarPin: { position: "absolute", top: 119, left: 119 },
      burstCenter: { position: "absolute", left: "50%", top: "38%", width: 0, height: 0 },
      stage: { width: "100%", maxWidth: 420, paddingHorizontal: 22, gap: 18, alignItems: "center" },
      /* Flat-control policy: presence comes from the tint wash, never shadows. */
      glyph: {
    width: 96,
    height: 96,
    borderRadius: 48,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(139,92,246,0.16)",
      },
      glyphOpen: { backgroundColor: "rgba(251,191,36,0.18)" },
        message: { color: COLORS.textSoft, fontSize: 14, fontWeight: "700", letterSpacing: 0.4, minHeight: 20, textAlign: "center" },
        track: {
      width: 224,
      height: 4,
      borderRadius: 2,
      backgroundColor: GLASS.tint === "dark" ? "rgba(255,255,255,0.1)" : "rgba(23,18,48,0.12)",
      overflow: "hidden",
    },
      fill: { height: 4, borderRadius: 2, backgroundColor: "#8B5CF6" },
      panel: { gap: 10, alignItems: "center", padding: 20 },
        errorTitle: { color: COLORS.text, fontSize: 16, fontWeight: "800" },
        errorBody: { color: COLORS.muted, fontSize: 13, textAlign: "center" },
        errorNote: { color: COLORS.subtle, fontSize: 11.5, textAlign: "center" },
      errorActions: { flexDirection: "row", gap: 10, marginTop: 4 },
      revealWrap: { width: "100%", gap: 14 },
      revealCard: { padding: 4 },
  });

function ConfettiPiece({ piece, burst }: { piece: PieceSpec; burst: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const t = Math.max(0, Math.min(1, burst.value - piece.delay));
    const eased = 1 - Math.pow(1 - t, 3);
    const rad = (piece.angle * Math.PI) / 180;
    return {
      transform: [
        { translateX: Math.cos(rad) * piece.distance * eased },
        { translateY: Math.sin(rad) * piece.distance * eased + 140 * eased * eased },
        { rotate: `${eased * 540}deg` },
      ],
      opacity: t <= 0 ? 0 : Math.max(0, 1 - burst.value),
    };
  });
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          width: piece.size,
          height: piece.round ? piece.size : piece.size * 0.45,
          borderRadius: piece.round ? piece.size : 2,
          backgroundColor: piece.color,
        },
        style,
      ]}
    />
  );
}

