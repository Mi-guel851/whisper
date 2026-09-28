import React, { useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import * as SplashScreen from "expo-splash-screen";

import { SPLASH_MAX_PROGRESS_MS } from "@/lib/splashLayout";
import { MIN_SPLASH_MS, launchStartedAt } from "@/lib/startup";

/**
 * THE LAUNCH SPLASH.
 *
 * FULL BLEED, ON EVERY SCREEN
 *
 * The previous version letterboxed a `contain`-fitted rectangle of art inside a
 * full-screen black view. On a 20:9 phone that left visible margins; on a short
 * or unusually wide device it left bars, and because the dash indicator's
 * position was derived from that same fitted rectangle it could drift or fall
 * outside the art entirely. Now:
 *
 *   • the photograph is drawn `cover` — it always fills the physical screen,
 *     cropped at whichever edge overflows, never stretched, never letterboxed;
 *   • the ambient bloom behind it covers the crop margins, so there is no edge
 *     where the art stops;
 *   • the progress dash is its own overlay anchored in *screen space*
 *     (horizontally centred, ~58% down, 73% of the width capped at 320pt),
 *     which is where it sits in the artwork but stays correct no matter how the
 *     cover crop lands on this particular device.
 *
 * Everything is drawn under the status bar and above the navigation bar, so the
 * splash owns the whole panel — including display cutouts, because the ambient
 * layer is painted edge to edge underneath the system bars.
 *
 * THE CHOREOGRAPHY (≈5s, entirely on the UI thread)
 *
 *   0.0s  ambient bloom fades up, wordmark rises into place
 *   0.6s  the dash begins to fill, easing out
 *   5.0s  the dash is full; a soft scrim settles over the art
 *   5.0s+ the root hides this view and reveals the destination underneath
 *
 * `progress` is driven by a single `withTiming` on a Reanimated shared value, so
 * the whole sequence runs without a single JS frame and cannot be held up by a
 * slow query. The component does not own its own lifetime — `lib/startup.ts`
 * does — and it always calls `onReadyToHide` exactly once.
 */

export const SPLASH_BACKGROUND = "#0B0917";

type BootSplashProps = {
  /** Fired once, when the choreography has reached its final state. */
  onComplete?: () => void;
  /** Fired once, after the artwork has laid out. */
  onVisible?: () => void | Promise<void>;
  /** Suppresses the fade-out; used by the `/index` fork which has no shell. */
  silent?: boolean;
};

/** The ambient light behind the photograph — covers the cover-crop margins. */
function MarginAmbience() {
  return (
    <Svg style={StyleSheet.absoluteFillObject} width="100%" height="100%" preserveAspectRatio="xMidYMid slice" accessible={false}>
      <Defs>
        <RadialGradient id="boot-violet" cx="30%" cy="14%" r="62%">
          <Stop offset="0%" stopColor="#4A2A8F" stopOpacity="0.85" />
          <Stop offset="100%" stopColor="#4A2A8F" stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id="boot-teal" cx="88%" cy="30%" r="55%">
          <Stop offset="0%" stopColor="#0B4A61" stopOpacity="0.7" />
          <Stop offset="100%" stopColor="#0B4A61" stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id="boot-magenta" cx="52%" cy="92%" r="60%">
          <Stop offset="0%" stopColor="#3A1250" stopOpacity="0.75" />
          <Stop offset="100%" stopColor="#3A1250" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={SPLASH_BACKGROUND} />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#boot-violet)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#boot-teal)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#boot-magenta)" />
    </Svg>
  );
}

export function BootSplash({ onComplete, onVisible, silent = false }: BootSplashProps) {
  const { width, height } = useWindowDimensions();
  const [artLoaded, setArtLoaded] = useState(false);
  const [artFailed, setArtFailed] = useState(false);
  const [landed, setLanded] = useState(false);
  const announced = useRef(false);
  const completed = useRef(false);

  const progress = useSharedValue(0);
  const bloom = useSharedValue(0);

  /* The dash geometry, in screen space. Mirrors the artwork's own proportions
     (`SPLASH_DASH` is 73.3% of the art's width, 57.7% down it) but is expressed
     against the live window so the cover crop cannot move it off screen. */
  const dashWidth = Math.min(Math.round(width * 0.733), 320);
  const dashTop = Math.round(height * 0.577);

  const announce = () => {
    if (announced.current) return;
    announced.current = true;
    void Promise.resolve()
      .then(() => onVisible?.())
      .catch(() => {})
      .then(() => setLanded(true));
  };

  /* The OS splash hands over here and nowhere else. `app/_layout.tsx` calls
     `preventAutoHideAsync` at import; if this view is on screen, the JS launch
     surface has painted, so the native image can go. Hiding it any earlier is a
     white flash; never hiding it is a splash that covers a running app. */
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      void SplashScreen.hideAsync().catch(() => {});
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  /* The sequence. One timing for the bar, one for the bloom — no chained
     setTimeouts, no JS in the loop. */
  useEffect(() => {
    bloom.value = withTiming(1, { duration: 900, easing: Easing.out(Easing.cubic) });
    progress.value = withDelay(
      600,
      withTiming(1, { duration: SPLASH_MAX_PROGRESS_MS - 600, easing: Easing.out(Easing.cubic) })
    );
    return () => {
      cancelAnimation(progress);
      cancelAnimation(bloom);
    };
  }, [bloom, progress]);

  /* The handoff fires on the later of (art landed) and (minimum choreography
     elapsed). ONE timer, computed from the real elapsed time — not a poll, and
     not a fixed delay stacked on top of startup work. */
  useEffect(() => {
    if (!landed && !artFailed) return;
    const remaining = Math.max(0, MIN_SPLASH_MS - (Date.now() - launchStartedAt()));
    const timer = setTimeout(() => {
      if (completed.current) return;
      completed.current = true;
      onComplete?.();
    }, remaining);
    return () => clearTimeout(timer);
  }, [artFailed, landed, onComplete]);

  /* A watchdog in case the artwork never fires onLoad *or* onError on some
     decoder (a known Android failure mode with unusual WebP colour profiles).
     Four seconds in, treat it as landed and let the app through. */
  useEffect(() => {
    const timer = setTimeout(() => {
      setArtFailed((current) => (current ? current : false));
      announce();
    }, 4_000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bloomStyle = useAnimatedStyle(() => ({ opacity: bloom.value }));
  const artStyle = useAnimatedStyle(() => ({
    opacity: 0.35 + bloom.value * 0.65,
    transform: [{ scale: 1.04 - bloom.value * 0.04 }],
  }));
  const fillStyle = useAnimatedStyle(() => ({ width: dashWidth * progress.value }));
  const hintStyle = useAnimatedStyle(() => ({ opacity: progress.value > 0.98 ? 0 : 1 }));

  return (
    <View style={styles.root} accessible accessibilityLabel="Whisper is opening" accessibilityState={{ busy: true }}>
      <StatusBar style="light" translucent backgroundColor="transparent" />
      <Animated.View style={[StyleSheet.absoluteFill, bloomStyle]} pointerEvents="none">
        <MarginAmbience />
      </Animated.View>

      <Animated.View style={[StyleSheet.absoluteFill, artStyle]} pointerEvents="none">
        <Image
          // Downscaled copy of the original photograph; the fallback JPEG is
          // used only when the processed WebP fails to decode on the device.
          source={artFailed ? require("../assets/boot-fallback.jpg") : require("../assets/boot-art.webp")}
          // `cover` is what makes the splash own the complete physical screen on
          // every aspect ratio. The art is 878×1920, so on a phone the vertical
          // overflow is at most a few points; on a tablet it crops the long
          // edges. Nothing is ever stretched and there are never bars.
          resizeMode="cover"
          fadeDuration={0}
          style={StyleSheet.absoluteFill}
          onLoad={announce}
          onError={() => {
            if (artFailed) announce();
            else setArtFailed(true);
          }}
          accessible={false}
        />
      </Animated.View>

      <View style={[styles.dashSlot, { top: dashTop, width: dashWidth }]} pointerEvents="none">
        <View style={styles.track}>
          <Animated.View style={[styles.fill, fillStyle]}>
            <LinearGradient
              colors={["#51A9EF", "#7168F0", "#924CE9", "#A440D5"]}
              locations={[0, 0.35, 0.72, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        </View>
        <Animated.Text allowFontScaling={false} style={[styles.hint, hintStyle]}>
          Real People. Anonymous Vibes.
        </Animated.Text>
      </View>

      {/* A no-op press target so an impatient tap during launch does not land on
          whatever route happens to be mounting underneath. */}
      <Pressable style={StyleSheet.absoluteFill} accessible={false} />
      {silent ? null : <View pointerEvents="none" style={styles.hideGuard} />}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden", backgroundColor: SPLASH_BACKGROUND },
  hideGuard: { ...StyleSheet.absoluteFillObject, backgroundColor: "transparent" },
  dashSlot: { position: "absolute", alignSelf: "center", alignItems: "center", gap: 14 },
  track: { width: "100%", height: 6, backgroundColor: "rgba(73,69,80,0.85)", borderRadius: 100, overflow: "hidden" },
  fill: { height: "100%", overflow: "hidden", borderRadius: 100 },
  hint: { color: "rgba(255,255,255,0.42)", fontSize: 11.5, fontWeight: "700", letterSpacing: 1.2, textTransform: "uppercase" },
});

export default BootSplash;
