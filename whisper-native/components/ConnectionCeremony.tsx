import { borderlessPopupStyle } from "@/lib/popupChrome";
import { POPUP_SCRIM } from "@/lib/popupBackdrop";
import { cancelAnimation } from "react-native-reanimated";
import { MotionPresence } from "@/components/SpringModal";
import { SPRINGS } from "@/lib/springs";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
  Easing,
} from "react-native-reanimated";

import { COLORS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

/**
 * The one-time ceremony for the seventh mutual day — the native twin of the
 * web's `components/chat/ConnectionCeremony.tsx`.
 *
 * The streak completing is a rare, earned moment — seven consecutive days
 * where BOTH people showed up — and it is the only unlock in Whisper that
 * cannot be bought, only kept. So it gets a ceremony, not an alert:
 *
 *   - full-screen scrim, once, auto-dismissing (~4.2s) or on any tap;
 *   - seven day-marks filling in sequence, the seventh igniting the emblem;
 *   - reduced-motion users get the same message, without the springs.
 *
 * It is rendered ONLY on the false→true realtime flip (see useCallGate):
 * nobody replays it on a revisit, and the unlock itself is permanent, so the
 * moment is genuinely once per conversation per app session.
 *
 * MOUNT IS THE CUE. The parent renders this while `show` is true, so every
 * child's animations start from 0 on mount — the same trick the web's
 * AnimatePresence performs with `initial`/`animate`.
 */

/* The web's timings, kept: 150ms base, 140ms per day-mark, the emblem at the
   seventh mark's ignition, copy trailing it, and a 4.2s ceiling. */
const BASE_DELAY_MS = 150;
const DOT_STEP_MS = 140;
const EMBLEM_DELAY_MS = BASE_DELAY_MS + 7 * DOT_STEP_MS;
const AUTO_DISMISS_MS = 4200;
const DOT_SPRING = { ...SPRINGS.sheet };
const EMBLEM_SPRING = { ...SPRINGS.sheet };
const ACCENT = ["#38BDF8", "#8B5CF6"] as const;

export default function ConnectionCeremony({
  show,
  peerName,
  onDismiss,
}: {
  show: boolean;
  /** Anonymous display name of the other person, when already resolved. */
  peerName: string | null;
  onDismiss: () => void;
}) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();

  useEffect(() => {
    if (!show) return;
    const timer = setTimeout(onDismiss, AUTO_DISMISS_MS);
    return () => clearTimeout(timer);
  }, [show, onDismiss]);

  if (!show) return <MotionPresence>{null}</MotionPresence>;

  return <MotionPresence>{(
    <Modal backdrop={false} transparent visible animationType="fade" onRequestClose={onDismiss} statusBarTranslucent>
      <Pressable
        style={borderlessPopupStyle(StyleSheet.absoluteFill)}
        onPress={onDismiss}
        accessibilityLabel="Voice calls unlocked — seven days of chatting together complete. Tap to continue."
        accessibilityRole="button"
      >
        <View style={borderlessPopupStyle(styles.scrim)}>
          <View style={borderlessPopupStyle(styles.content)} accessibilityLiveRegion="polite">
            {/* The seven days, filling once. */}
            <View style={borderlessPopupStyle(styles.dotRow)}>
              {Array.from({ length: 7 }, (_, index) => (
                <CeremonyDot key={index} index={index} reduced={reduced} />
              ))}
            </View>

            <CeremonyEmblem reduced={reduced} />

            <CeremonyLine delayMs={EMBLEM_DELAY_MS + 120} rise={10} reduced={reduced}>
              <Text style={styles.title}>Seven days, together</Text>
            </CeremonyLine>
            <CeremonyLine delayMs={EMBLEM_DELAY_MS + 200} rise={8} reduced={reduced}>
              <Text style={styles.body}>
                {peerName ? `You and ${peerName} kept your streak going` : "Your streak is complete"} —
                voice calls are unlocked in this conversation.
              </Text>
            </CeremonyLine>

            <CeremonyLine delayMs={EMBLEM_DELAY_MS + 300} rise={0} reduced={reduced}>
              <View style={borderlessPopupStyle(styles.phoneMark)}>
                <Ionicons name="call-outline" size={18} color="#ffffff" />
              </View>
            </CeremonyLine>

            <CeremonyLine delayMs={EMBLEM_DELAY_MS + 380} rise={0} reduced={reduced}>
              <Pressable
                onPress={(event) => {
                  event.stopPropagation();
                  onDismiss();
                }}
                style={borderlessPopupStyle(({ pressed }) => [styles.button, pressed && styles.buttonPressed])}
                accessibilityRole="button"
                accessibilityLabel="Say it out loud"
              >
                <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={borderlessPopupStyle(styles.buttonGradient)}>
                  <Text style={styles.buttonText}>Say it out loud</Text>
                </LinearGradient>
              </Pressable>
            </CeremonyLine>
          </View>
        </View>
      </Pressable>
    </Modal>
  )}</MotionPresence>;
}

/** One day-mark: a dot that springs in on its turn, haloed by the accent.
 *  The glow is a translucent ring, not a shadow API — native keeps its
 *  controls flat, and the ring renders identically on both platforms. */
function CeremonyDot({ index, reduced }: { index: number; reduced: boolean }) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = withDelay(BASE_DELAY_MS + index * DOT_STEP_MS, withSpring(1, DOT_SPRING));
  
return () => { cancelAnimation(progress); };
}, [index, progress, reduced]);

  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: 0.3 + progress.value * 0.7 }],
    opacity: 0.25 + progress.value * 0.75,
  }));

  return (
    <Animated.View style={[styles.dotHalo, animated]}>
      <View style={styles.dot}>
        <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.dotFill} />
      </View>
    </Animated.View>
  );
}

/** The emblem the seventh day ignites: the accent circle with its spark.
 *  Its web glow is stacked translucent halos here — see the flat-controls
 *  suite for why native never paints shadow APIs on content. */
function CeremonyEmblem({ reduced }: { reduced: boolean }) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = withDelay(EMBLEM_DELAY_MS, withSpring(1, EMBLEM_SPRING));
  
return () => { cancelAnimation(progress); };
}, [progress, reduced]);

  const animated = useAnimatedStyle(() => ({
    transform: [{ scale: 0.4 + progress.value * 0.6 }],
    opacity: progress.value,
  }));

  return (
    <Animated.View style={[styles.emblemGlow, animated]}>
      <View style={styles.emblem}>
        <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill}>
          <View style={styles.emblemInner}>
            <Ionicons name="sparkles" size={32} color={COLORS.contrast} />
          </View>
        </LinearGradient>
      </View>
    </Animated.View>
  );
}

/** One copy line: fades in and rises slightly, after its delay. */
function CeremonyLine({
  delayMs,
  rise,
  reduced,
  children,
}: {
  delayMs: number;
  rise: number;
  reduced: boolean;
  children: React.ReactNode;
}) {
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = withDelay(
      delayMs,
      withTiming(1, { duration: 320, easing: Easing.out(Easing.cubic) })
    );
  
return () => { cancelAnimation(progress); };
}, [delayMs, progress, reduced]);

  const animated = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: (1 - progress.value) * rise }],
  }));

  return <Animated.View style={[{ alignItems: "center" }, animated]}>{children}</Animated.View>;
}

const makeStyles = () =>
  StyleSheet.create({
    scrim: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: POPUP_SCRIM,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 24,
    },
    content: { alignItems: "center", maxWidth: 340 },
    dotRow: { flexDirection: "row", gap: 6 },
    dotHalo: {
      width: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: "transparent",
      alignItems: "center",
      justifyContent: "center",
    },
    dot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      overflow: "hidden",
    },
    dotFill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
    /* The web emblem's 0 0 60px glow, as stacked translucent rings —
       centred behind the 80px emblem inside the 140px host. */
    emblemGlow: {
      marginTop: 24,
      width: 140,
      height: 140,
      alignItems: "center",
      justifyContent: "center",
    },
    emblemHaloOuter: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      borderRadius: 70,
      backgroundColor: "rgba(139, 92, 246, 0.14)",
    },
    emblemHaloMid: {
      position: "absolute",
      top: 14,
      left: 14,
      right: 14,
      bottom: 14,
      borderRadius: 56,
      backgroundColor: "rgba(139, 92, 246, 0.22)",
    },
    emblem: {
      width: 80,
      height: 80,
      borderRadius: 40,
      overflow: "hidden",
    },
    emblemInner: { flex: 1, alignItems: "center", justifyContent: "center" },
    title: {
      marginTop: 24,
      color: "#ffffff",
      fontSize: 24,
      fontWeight: "900",
      letterSpacing: -0.4,
      textAlign: "center",
    },
    body: {
      marginTop: 8,
      color: "rgba(255, 255, 255, 0.75)",
      fontSize: 14,
      lineHeight: 21,
      textAlign: "center",
    },
    phoneMark: {
      marginTop: 20,
      width: 44,
      height: 44,
      borderRadius: 22,
      backgroundColor: "rgba(255, 255, 255, 0.1)",
      alignItems: "center",
      justifyContent: "center",
    },
    button: {
      marginTop: 28,
      borderRadius: 999,
      overflow: "hidden",
    },
    buttonPressed: { opacity: 0.9 },
    buttonGradient: { paddingHorizontal: 20, paddingVertical: 11 },
    buttonText: { color: COLORS.contrast, fontSize: 14, fontWeight: "900" },
  });
