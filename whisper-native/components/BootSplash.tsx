import React, { useEffect, useRef, useState } from "react";
import { Image, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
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

import { containArtwork, imageRegion, SPLASH_ART, SPLASH_DASH, SPLASH_MAX_PROGRESS_MS } from "@/lib/splashLayout";
import { MAX_SPLASH_MS, MIN_SPLASH_MS, launchStartedAt, splashCanFinish } from "@/lib/startup";
import { isThemeHydrated, subscribeThemeHydrated } from "@/lib/ThemeProvider";

const DASH_GRADIENT = ["#51A9EF", "#7168F0", "#924CE9", "#A440D5"] as const;

/**
 * THE LAUNCH SPLASH.
 *
 * FULL ARTWORK, ON EVERY SCREEN
 *
 * The user-approved splash is the full portrait composition: stars, Whisper
 * wordmark, loading line and the bottom tagline block. Cropping any of that is
 * a regression, so the artwork is laid out with `contain`, while the ambient
 * bloom fills whatever side gutters a wider device leaves behind.
 *
 * The progress line is not guessed in screen space; it is derived from the
 * artwork's own measured frame (`SPLASH_DASH` inside the 878×1920 source), so
 * it always lands exactly where the screenshot says it should.
 *
 * Everything is drawn under the status bar and above the navigation bar, so the
 * splash owns the whole panel — including display cutouts, because the ambient
 * layer is painted edge to edge underneath the system bars.
 *
 * THE CHOREOGRAPHY (≈5s, entirely on the UI thread)
 *
 *   0.0s  ambient bloom fades up, artwork settles into place
 *   0.6s  the dash begins to fill, easing out
 *   5.0s  the base ramp completes; the dash reaches 100% only when a real route
 *         is mounted, then the root hands off to that destination
 *   5.0s+ the root fades this view away over the destination underneath
 *
 * `progress` is driven by a Reanimated timing and its readiness ceiling by a
 * short UI-thread timing, so neither animation waits on a query. The component
 * does not own its lifetime — `lib/startup.ts` does — and it calls `onComplete`
 * exactly once after the floor and destination gate (or the nine-second ceiling).
 */

export const SPLASH_BACKGROUND = "#0B0917";

type BootSplashProps = {
  /** Fired once, when the choreography and first-route gate have completed. */
  onComplete?: () => void;
  /** Fired once, after the artwork has laid out. */
  onVisible?: () => void | Promise<void>;
  /** The first real route is mounted below the launch surface. */
  readyToReveal?: boolean;
  /** Progress ceiling follows session, theme and destination readiness. */
  progressLimit?: number;
  /** Suppresses the fade-out; used by the `/index` fork which has no shell. */
  silent?: boolean;
};

/** The ambient light behind the artwork — fills the side gutters on wide screens. */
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

export function BootSplash({ onComplete, onVisible, readyToReveal = true, progressLimit = 1, silent = false }: BootSplashProps) {
  const { width, height } = useWindowDimensions();
  const [artFailed, setArtFailed] = useState(false);
  const [landed, setLanded] = useState(false);
  const announced = useRef(false);
  const nativeSplashHidden = useRef(false);
  const completed = useRef(false);

  const progress = useSharedValue(0);
  const progressLimitValue = useSharedValue(progressLimit);
  const bloom = useSharedValue(0);

  /* THE THEME GATE.
   * The reveal may not paint a theme the user did not choose: the storage
   * read that decides dark-vs-light has to land first. It lands in a couple
   * of milliseconds in practice, but a hung read must not hang the launch —
   * after 1.2s the gate fails open, comfortably inside the five-second floor. */
  const [themeSettled, setThemeSettled] = useState(isThemeHydrated);
  useEffect(() => {
    if (themeSettled) return undefined;
    const unsubscribe = subscribeThemeHydrated(() => setThemeSettled(true));
    const failOpen = setTimeout(() => setThemeSettled(true), 1_200);
    return () => {
      unsubscribe();
      clearTimeout(failOpen);
    };
  }, [themeSettled]);

  /* The user-approved splash art is a full portrait composition, not a logo on
     a plain field. Keep the entire 878×1920 artwork visible on every screen and
     derive the loader line from that contained frame, so the wordmark, line and
     bottom taglines always stay in the exact same relationship. */
  const art = containArtwork(width, height, SPLASH_ART.width, SPLASH_ART.height);
  const dash = imageRegion(art, SPLASH_DASH);

  const hideNativeSplash = () => {
    if (nativeSplashHidden.current) return;
    nativeSplashHidden.current = true;
    void SplashScreen.hideAsync().catch(() => {});
  };

  const announce = () => {
    /* Keep the platform splash covering the first JS frame until the full-size
       launch artwork (or its fallback) has decoded behind it. Android 12 can
       only show a centered image natively, so the OS frame uses the isolated,
       square-padded Whisper wordmark; this handoff carries that branded frame
       directly into the full-screen loading splash without a blank flash. */
    hideNativeSplash();
    if (announced.current) return;
    announced.current = true;
    void Promise.resolve()
      .then(() => onVisible?.())
      .catch(() => {})
      .then(() => setLanded(true));
  };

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

  useEffect(() => {
    progressLimitValue.value = withTiming(progressLimit, {
      duration: 220,
      easing: Easing.out(Easing.cubic),
    });
  }, [progressLimit, progressLimitValue]);

  /* The handoff waits for the five-second floor and a mounted destination.
     A slow session or route gets the rest of the nine-second safety window, so
     the launch art never gives way to an empty root. All delays are computed
     from the original process timestamp; navigation work runs concurrently. */
  useEffect(() => {
    if (!landed && !artFailed) return;
    if (!themeSettled) return;

    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const complete = () => {
      if (completed.current) return;
      completed.current = true;
      onComplete?.();
    };
    const finishAtFloor = () => {
      if (completed.current) return;
      if (splashCanFinish(!readyToReveal)) {
        complete();
        return;
      }
      watchdog = setTimeout(
        complete,
        Math.max(0, MAX_SPLASH_MS - (Date.now() - launchStartedAt()))
      );
    };

    const timer = setTimeout(
      finishAtFloor,
      Math.max(0, MIN_SPLASH_MS - (Date.now() - launchStartedAt()))
    );
    return () => {
      clearTimeout(timer);
      if (watchdog) clearTimeout(watchdog);
    };
  }, [artFailed, landed, onComplete, readyToReveal, themeSettled]);

  /* A watchdog in case the artwork never fires onLoad *or* onError on some
     decoder (a known Android failure mode with unusual WebP colour profiles).
     Four seconds in, treat it as landed and let the app through. */
  useEffect(() => {
    const timer = setTimeout(() => {
      announce();
    }, 4_000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const bloomStyle = useAnimatedStyle(() => ({ opacity: bloom.value }));
  const artStyle = useAnimatedStyle(() => ({
    opacity: 0.35 + bloom.value * 0.65,
    transform: [{ scale: 1.03 - bloom.value * 0.03 }],
  }));
  const fillStyle = useAnimatedStyle(() => ({
    width: dash.width * Math.min(progress.value, progressLimitValue.value),
  }));

  return (
    <View style={styles.root} accessible accessibilityLabel="Whisper is opening" accessibilityState={{ busy: true }}>
      <StatusBar style="light" translucent backgroundColor="transparent" />
      <Animated.View style={[StyleSheet.absoluteFill, bloomStyle]} pointerEvents="none">
        <MarginAmbience />
      </Animated.View>

      <Animated.View
        style={[
          styles.artFrame,
          { left: art.x, top: art.y, width: art.width, height: art.height },
          artStyle,
        ]}
        pointerEvents="none"
      >
        <Image
          source={artFailed ? require("../assets/boot-fallback.jpg") : require("../assets/boot-art.png")}
          resizeMode="cover"
          fadeDuration={0}
          style={styles.artImage}
          onLoad={announce}
          onError={() => {
            if (artFailed) announce();
            else setArtFailed(true);
          }}
          accessible={false}
        />
      </Animated.View>

      <View
        style={[
          styles.dashSlot,
          {
            left: dash.left,
            top: dash.top,
            width: dash.width,
            height: Math.max(4, dash.height),
          },
        ]}
        pointerEvents="none"
      >
        <View style={styles.track}>
          <Animated.View style={[styles.fill, fillStyle]}>
            <LinearGradient
              colors={DASH_GRADIENT}
              locations={[0, 0.35, 0.72, 1]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 0 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        </View>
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
  artFrame: { position: "absolute" },
  artImage: { width: "100%", height: "100%" },
  hideGuard: { ...StyleSheet.absoluteFillObject, backgroundColor: "transparent" },
  dashSlot: { position: "absolute" },
  track: { width: "100%", height: "100%", backgroundColor: "rgba(118,112,128,0.52)", borderRadius: 100, overflow: "hidden" },
  fill: { height: "100%", overflow: "hidden", borderRadius: 100 },
});

export default BootSplash;
