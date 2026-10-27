import React, { useEffect, useMemo, useRef, useState } from "react";
import { AppState, Modal, StyleSheet, Text, View, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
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
  CEREMONY_CELEBRATE_AT_MS,
  CEREMONY_HOLD_AT_MS,
  CEREMONY_PHASES,
  CEREMONY_REDUCED_MS,
  CEREMONY_REVEAL_AT_MS,
  CEREMONY_TOTAL_MS,
  ceremonyMessageAt,
  ceremonyPhaseAt,
  type CeremonyPhaseId,
} from "@/lib/hintCeremony";
import { COLORS, GLASS, useStyles } from "@/lib/theme";

/**
 * THE PREMIUM HINT-UNLOCK CEREMONY (native).
 *
 * Same six phases, same copy, same ~15s clock and same authorization rules as
 * the web (`components/hint/HintUnlockCeremony.tsx`): the reveal renders only
 * after `backend === "success"` AND the clock passes CEREMONY_REVEAL_AT_MS;
 * a slow backend holds the show at "Finalizing secure reveal..."; an error
 * aborts into the failure panel with retry - no confetti, no reveal.
 *
 * Animation engineering: ONE shared pulse for rings/glyph, ONE shared radar
 * rotation, ONE shared burst value that every confetti piece reads (pieces
 * are plain Animated.Views with per-piece constants - no per-piece timers,
 * no JS-thread work per frame). Haptics fire once, at the celebration, via
 * the app's existing intent table. Backgrounding pauses the schedule; on
 * return the ceremony reconciles with the authoritative backend state.
 */

export type CeremonyBackend = "pending" | "success" | "error";

const CONFETTI_COLORS = ["#8B5CF6", "#22D3EE", "#EC4899", "#FBBF24", "#4ADE80", "#F472B6", "#A78BFA"];
const PIECES = 60;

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
  onRetry,
  onClose,
}: {
  visible: boolean;
  backend: CeremonyBackend;
  error?: string;
  /** The platform's existing hint reveal rows - rendered only after authorization + clock. */
  reveal: React.ReactNode;
  onDone: () => void;
  onRetry: () => void;
  onClose: () => void;
}) {
  const reduced = useReducedMotion();
  const styles = useStyles(makeStyles);
  const [phase, setPhase] = useState<CeremonyPhaseId>("init");
  const [message, setMessage] = useState("Establishing secure connection...");
  const [elapsed, setElapsed] = useState(0);
  const timers = useRef<number[]>([]);
  const backendRef = useRef(backend);
  backendRef.current = backend;
  const holdingRef = useRef(false);

  const pulse = useSharedValue(0);
  const radar = useSharedValue(0);
  const burst = useSharedValue(0);

  const clearTimers = () => {
    for (const t of timers.current) clearTimeout(t);
    timers.current = [];
  };
  const at = (ms: number, fn: () => void) => {
    timers.current.push(setTimeout(fn, ms) as unknown as number);
  };

  /* The schedule. Boundaries before the celebration are pure clock; the
     celebrate boundary WAITS for the backend if it is still in flight. */
  const runSchedule = (fromMs: number) => {
    const boundaries: [number, () => void][] = [
      [CEREMONY_PHASES[0].end, () => setPhase("decrypt")],
      [CEREMONY_PHASES[1].end, () => setPhase("trace")],
      [CEREMONY_PHASES[2].end, () => setPhase("analyze")],
      [
        CEREMONY_CELEBRATE_AT_MS,
        () => {
          if (backendRef.current === "pending") {
            holdingRef.current = true; // hold: never celebrate an unconfirmed charge
            return;
          }
          celebrate();
        },
      ],
      [CEREMONY_REVEAL_AT_MS, () => setPhase("reveal")],
      [CEREMONY_TOTAL_MS, () => setElapsed(CEREMONY_TOTAL_MS)],
    ];
    for (const [ms, fn] of boundaries) {
      if (ms > fromMs) at(ms - fromMs, fn);
    }
  };

  const celebrate = () => {
    holdingRef.current = false;
    setPhase("celebrate");
    setMessage("Hint successfully unlocked!");
    vibrate("success");
    burst.value = 0;
    burst.value = withTiming(1, { duration: 1800, easing: Easing.out(Easing.cubic) });
    at(CEREMONY_REVEAL_AT_MS - CEREMONY_CELEBRATE_AT_MS, () => setPhase("reveal"));
    at(CEREMONY_TOTAL_MS - CEREMONY_CELEBRATE_AT_MS, () => setElapsed(CEREMONY_TOTAL_MS));
  };

  useEffect(() => {
    if (!visible) {
      clearTimers();
      cancelAnimation(pulse);
      cancelAnimation(radar);
      cancelAnimation(burst);
      setPhase("init");
      setElapsed(0);
      holdingRef.current = false;
      return;
    }
    if (reduced) {
      // Calm, short, still gated: message until the backend confirms, then reveal.
      setMessage("Preparing your hint...");
      return;
    }
    pulse.value = 0;
    pulse.value = withRepeat(withSequence(withTiming(1, { duration: 900 }), withTiming(0, { duration: 900 })), -1, false);
    radar.value = 0;
    radar.value = withRepeat(withTiming(360, { duration: 2400, easing: Easing.linear }), -1, false);
    runSchedule(0);
    const messageTimer = setInterval(() => {
      setElapsed((prev) => {
        const next = Math.min(CEREMONY_TOTAL_MS, prev + 250);
        if (backendRef.current !== "error") setMessage(ceremonyMessageAt(holdingRef.current ? CEREMONY_HOLD_AT_MS : next));
        return next;
      });
    }, 250);
    const appSub = AppState.addEventListener("change", (state) => {
      if (state === "active" && backendRef.current === "success" && holdingRef.current) {
        celebrate(); // reconcile with the authoritative transaction on return
      }
    });
    return () => {
      clearInterval(messageTimer);
      appSub.remove();
      clearTimers();
      cancelAnimation(pulse);
      cancelAnimation(radar);
      cancelAnimation(burst);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, reduced]);

  /* Backend lands while holding, or after an early success: release the show. */
  useEffect(() => {
    if (!visible) return;
    if (backend === "success" && holdingRef.current) celebrate();
    if (backend === "error") clearTimers();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, visible]);

  const pieces = useMemo(makePieces, []);
  const celebrating = backend === "success" && (phase === "celebrate" || phase === "reveal");
  const revealing = backend === "success" && (reduced ? true : phase === "reveal");
  const ringStyle = useAnimatedStyle(() => ({ opacity: 0.35 + 0.45 * (1 - pulse.value), transform: [{ scale: 1 + 0.04 * pulse.value }] }));
  const radarStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${radar.value}deg` }] }));

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <SafeAreaView style={styles.root}>
        {/* The global theme's own canvas, with a brand tint wash over it -
            dark theme keeps the atmospheric night, light theme stays light. */}
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: GLASS.tint === "dark" ? "rgba(23, 12, 58, 0.55)" : "rgba(139, 92, 246, 0.07)" }]}
        />
        {/* atmospheric rings + scanline motes */}
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {[0, 1, 2].map((ring) => (
            <Animated.View
              key={ring}
              style={[
                styles.ring,
                {
                  width: 180 + ring * 90,
                  height: 180 + ring * 90,
                  borderColor: ring === 1 ? "rgba(34,211,238,0.22)" : "rgba(139,92,246,0.25)",
                },
                ringStyle,
              ]}
            />
          ))}
          {!reduced &&
            [0, 1, 2, 3, 4, 5].map((i) => (
              <Animated.View key={i} style={[styles.mote, { left: `${12 + i * 15}%`, top: `${22 + ((i * 23) % 52)}%`, backgroundColor: i % 2 ? "#22D3EE" : "#8B5CF6" }, ringStyle]} />
            ))}
        </View>

        {/* phase 3 radar */}
        {(phase === "trace" || phase === "analyze") && !reduced ? (
          <View pointerEvents="none" style={styles.radarWrap}>
            <Animated.View style={[styles.radar, radarStyle]} />
            <Ionicons name="location" size={22} color="#22D3EE" style={styles.radarPin} />
          </View>
        ) : null}

        {/* celebration: one burst value drives every piece */}
        {celebrating && !reduced ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <View style={styles.burstCenter}>
              {pieces.map((piece, i) => (
                <ConfettiPiece key={i} piece={piece} burst={burst} />
              ))}
            </View>
          </View>
        ) : null}

        <View style={styles.stage}>
          {backend === "error" ? (
            <GlassCard level="medium" radius={20} style={styles.panel}>
              <Ionicons name="shield-checkmark-outline" size={40} color={COLORS.danger} />
              <Text style={styles.errorTitle}>The unlock didn&apos;t complete</Text>
              <Text style={styles.errorBody}>{error || "Something interrupted the secure connection."}</Text>
              <Text style={styles.errorNote}>No hint was revealed. If coins were spent, the unlock is already yours — retry loads it without a second charge.</Text>
              <View style={styles.errorActions}>
                <GradientButton label="Try again" icon="refresh" onPress={onRetry} style={{ flex: 1 }} />
                <GradientButton label="Close" icon="close" onPress={onClose} variant="ghost" style={{ flex: 1 }} />
              </View>
            </GlassCard>
          ) : revealing ? (
            <View style={styles.revealWrap}>
              <GlassCard level="medium" radius={20} style={styles.revealCard}>
                {reveal}
              </GlassCard>
              <GradientButton label="Continue" icon="checkmark" onPress={onDone} />
            </View>
          ) : (
            <>
              <View style={[styles.glyph, celebrating && styles.glyphOpen]}>
                <Ionicons name={celebrating ? "lock-open-outline" : "lock-closed"} size={36} color={celebrating ? "#FBBF24" : "#22D3EE"} />
              </View>
              <Text style={styles.message} accessibilityLiveRegion="polite">
                {backend === "success" && celebrating ? "Hint successfully unlocked!" : message}
              </Text>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${Math.min(100, (elapsed / CEREMONY_TOTAL_MS) * 100)}%` }]} />
              </View>
            </>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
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
      opacity: t <= 0 ? 0 : 1 - 0.25 * eased,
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
