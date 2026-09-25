import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useEffect, useRef, useState } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

/**
 * The successful-send celebration — a port of the web repo's
 * `components/PaperPlaneFlight.tsx` from Framer keyframes to Reanimated.
 *
 * A paper plane leaves the send button, flies out to the edge of the screen,
 * and comes back. The port keeps the web contract:
 *
 *  - **It fires on success, not on click.** The caller increments `flightId`
 *    only after the insert resolves; there is no press handler in here.
 *  - **It never blocks the chat.** The plane overlays the screen with
 *    `pointerEvents: "none"`; the database call has already finished.
 *  - **The path is measured, not hardcoded.** The far point is derived from
 *    where the button actually is — the compose row sits bottom-right, so
 *    the plane climbs left — with the same 44px edge margin.
 *  - **The launch point comes from the caller.** Native has the same trap
 *    the web documents: emptying the composer swaps the send circle for the
 *    mic in the same frame, so the button is measured in the send handler
 *    and passed in as `origin`.
 *
 * Keyframes below are the web's X_PATH / Y_PATH / ROTATES / SCALES / TIMES
 * unchanged — a single progress drive with non-uniform stops is exactly what
 * the CSS `times` array did.
 */

type Origin = { x: number; y: number };

/** Desktop/phone durations, chosen the same way the web does — by width. */
const FULL_DURATION = 5;
const COMPACT_DURATION = 3.2;
const COMPACT_MAX_WIDTH = 640;

/** Like the web, the 36px glyph stays 44px off the edge rather than clipping. */
const EDGE_MARGIN = 44;

/** Signed distance from `position` to whichever end of an `extent`-long axis
    has more room — verbatim from the web component. */
function reachOn(position: number, extent: number) {
  const towardStart = Math.max(position - EDGE_MARGIN, 0);
  const towardEnd = Math.max(extent - EDGE_MARGIN - position, 0);
  return towardStart >= towardEnd ? -towardStart : towardEnd;
}

/* The arc, as fractions of the measured reach — copied straight from the web
   file: climbs to a full vertical reach, banks at the top, and returns home. */
const X_PATH = [0, 0.1, 0.46, 0.7, 0.74, 0.62, 0.3, 0.07, 0];
const Y_PATH = [0, 0.15, 0.53, 0.85, 0.98, 1.0, 0.78, 0.26, 0];
const ROTATES = [0, -22, -34, -30, -14, 8, 30, 16, 0];
const SCALES = [1, 1.18, 1.22, 1.12, 1.04, 0.98, 0.93, 0.96, 1];
const TIMES = [0, 0.08, 0.24, 0.4, 0.5, 0.58, 0.74, 0.9, 1];
const OPACITIES = [0, 1, 1, 1, 1, 1, 1, 1, 0];

/** The glyph — web: `h-9 w-9` on the #22d3ee → #8b5cf6 → #ec4899 ramp. */
const SIZE = 36;

export default function PaperPlaneFlight({
  flightId,
  origin,
}: {
  /** Increment to launch. `0` means "never sent yet" and renders nothing. */
  flightId: number;
  /** Launch point in window coordinates, measured by the caller. */
  origin: Origin | null;
}) {
  const { width, height } = useWindowDimensions();
  const progress = useSharedValue(0);
  const [visible, setVisible] = useState(false);
  const [flight, setFlight] = useState<{ origin: Origin; lateral: number; vertical: number } | null>(null);
  const clearTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (flightId <= 0 || !origin) return;

    const compact = width < COMPACT_MAX_WIDTH;
    const duration = compact ? COMPACT_DURATION : FULL_DURATION;

    setFlight({
      origin,
      lateral: reachOn(origin.x, width),
      vertical: reachOn(origin.y, height),
    });
    setVisible(true);

    progress.value = 0;
    progress.value = withTiming(1, {
      duration: duration * 1000,
      /* Framer's `easeInOut` whole-curve, cubic-bezier(0.42, 0, 0.58, 1). */
      easing: Easing.inOut(Easing.ease),
    });

    /* Unmount after the flight, so no absolutely-positioned element sits in
       the tree between sends. Cleared on re-launch and on unmount. */
    if (clearTimer.current !== null) clearTimeout(clearTimer.current);
    clearTimer.current = setTimeout(() => {
      clearTimer.current = null;
      setVisible(false);
    }, duration * 1000 + 120);

    return () => {
      if (clearTimer.current !== null) {
        clearTimeout(clearTimer.current);
        clearTimer.current = null;
      }
    };
    /* Re-launch only when the caller increments the id; `origin` changing on
       its own mid-flight must not restart anything. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flightId]);

  const style = useAnimatedStyle(() => {
    if (!flight) return { opacity: 0 };
    const { lateral, vertical } = flight;
    const bank = lateral <= 0 ? 1 : -1;
    const xs = X_PATH.map((fraction) => fraction * lateral);
    const ys = Y_PATH.map((fraction) => fraction * vertical);
    const rotates = ROTATES.map((degrees) => degrees * bank);
    const p = progress.value;
    return {
      opacity: interpolate(p, TIMES, OPACITIES),
      transform: [
        { translateX: interpolate(p, TIMES, xs) },
        { translateY: interpolate(p, TIMES, ys) },
        { rotate: `${interpolate(p, TIMES, rotates)}deg` },
        { scale: interpolate(p, TIMES, SCALES) },
      ],
    };
  });

  if (!visible || !flight) return null;

  return (
    <View pointerEvents="none" style={styles.overlay}>
      <Animated.View
        style={[
          styles.plane,
          {
            left: flight.origin.x - SIZE / 2,
            top: flight.origin.y - SIZE / 2,
          },
          style,
        ]}
      >
        <LinearGradient
          colors={["#22d3ee", "#8b5cf6", "#ec4899"]}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={styles.gradient}
        >
          <Ionicons name="send" size={16} color="#ffffff" />
        </LinearGradient>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 50,
  },
  plane: {
    position: "absolute",
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    /* The web's glow: `0 6px 22px rgba(139,92,246,0.45)`. */
    shadowColor: "#8b5cf6",
    shadowOpacity: 0.45,
    shadowRadius: 11,
    shadowOffset: { width: 0, height: 6 },
    elevation: 8,
  },
  gradient: {
    width: SIZE,
    height: SIZE,
    borderRadius: SIZE / 2,
    alignItems: "center",
    justifyContent: "center",
  },
});
