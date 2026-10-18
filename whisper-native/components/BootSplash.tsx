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
import Svg, { Circle, Defs, RadialGradient, Rect, Stop } from "react-native-svg";
import * as SplashScreen from "expo-splash-screen";

import {
  containArtwork,
  imageRegion,
  SPLASH_ART,
  SPLASH_COPY,
  SPLASH_DASH,
  SPLASH_FOOTER,
  SPLASH_INK,
  SPLASH_MARK_FIELD,
  SPLASH_MAX_PROGRESS_MS,
  SPLASH_MUTED,
  SPLASH_RAMP,
  SPLASH_STARS,
  SPLASH_TAGLINE,
  SPLASH_TYPE,
} from "@/lib/splashLayout";
import { MAX_SPLASH_MS, MIN_SPLASH_MS, launchStartedAt, splashCanFinish } from "@/lib/startup";
import { isThemeHydrated, subscribeThemeHydrated } from "@/lib/ThemeProvider";

/**
 * THE LAUNCH SPLASH.
 *
 * DRAWN, NOT PICTURED
 *
 * This used to load `assets/boot-art.png`: one flat 878×1920 comp holding the
 * blooms, the wordmark, the loader line and both taglines. A picture of a splash
 * has a resolution, so on a 1440 px phone every letter in it was upscaled 1.64×
 * and went soft; it has edges, so a wider panel meant bars at the sides; and its
 * copy existed only as pigment, unread to a screen reader, unsearchable, and
 * frozen at whatever size the designer typed.
 *
 * Now the same composition is built from the same measurements: ink and three
 * blooms as one SVG field that *is* the panel, the star positions as circles, the
 * wordmark as the very asset the OS frame already paints, and the two taglines and
 * the footer as real text. `containArtwork` still governs the layout — the 878×1920
 * comp is the design canvas the elements are placed inside — so the relationships
 * between mark, line and taglines are the artwork's, while nothing depends on how
 * many pixels the device happens to have. Cropping stopped being a thing that
 * could happen: there is no rectangle that has to fit.
 *
 * THE HANDOFF.
 *
 * Android 12 owns the frame before this one exists and can only show a colour plus
 * one centre-masked image, which is why `app.json` points `expo-splash-screen` at
 * the same padded wordmark on `#0B0917`. On a 411 dp panel the mark drawn here is
 * 700 × (411 / 878) ≈ 327 dp of *field*, whose ink is 222 dp wide — the OS frame's
 * `imageWidth: 220`. One lettering, one size, one position: the brand mark does not
 * jump when the platform hands the screen over, it just stops being an image.
 *
 * THE CHOREOGRAPHY (≈5s, entirely on the UI thread)
 *
 *   0.0s  ambient bloom fades up, the scene settles into place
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

/** The whole sky: the ink the OS frame wears, then the three blooms the comp was
 *  lit by. It is the background rather than a picture of one, so it needs no
 *  gutter to hide in — `preserveAspectRatio="slice"` lets the field bleed past the
 *  panel edge instead of letterboxing, and on a tablet the blooms simply sit
 *  further apart, which is what a light source does. */
function LaunchSky() {
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="xMidYMid slice" accessible={false}>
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

/** Seven points of light, measured out of the comp. Each is a core and a halo,
 *  because that is what a small bright dot is on a screen: the halo carries most
 *  of the visible area and almost none of the brightness. */
function LaunchStars({ art }: { art: ReturnType<typeof containArtwork> }) {
  return (
    <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" accessible={false} pointerEvents="none">
      {SPLASH_STARS.map((star, index) => {
        const cx = art.x + star.x * art.scale;
        const cy = art.y + star.y * art.scale;
        const r = Math.max(0.5, star.r * art.scale);
        return (
          <React.Fragment key={index}>
            <Circle cx={cx} cy={cy} r={r * 2.8} fill={SPLASH_INK} opacity={star.o * 0.22} />
            <Circle cx={cx} cy={cy} r={r} fill={SPLASH_INK} opacity={star.o} />
          </React.Fragment>
        );
      })}
    </Svg>
  );
}

/** One text block, centred in a measured band. The band is positioned by its
 *  centre — never by the width a particular font happens to produce — so the
 *  copy stays where the artwork put it even as the typeface changes. */
function LaunchWords({
  art,
  band,
  children,
}: {
  art: ReturnType<typeof containArtwork>;
  band: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  children: React.ReactNode;
}) {
  const region = imageRegion(art, band);
  return (
    <View
      pointerEvents="none"
      style={[styles.words, { left: region.left, top: region.top, width: region.width, height: region.height }]}
    >
      {children}
    </View>
  );
}

export function BootSplash({ onComplete, onVisible, readyToReveal = true, progressLimit = 1, silent = false }: BootSplashProps) {
  const { width, height } = useWindowDimensions();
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

  /* The comp's 878×1920 is the design canvas: every element — mark, stars,
     both taglines, the footer and the loader line — is placed inside the same
     contained frame, so they keep the exact relationships the artwork had on
     phones, tablets and split view alike. */
  const art = containArtwork(width, height, SPLASH_ART.width, SPLASH_ART.height);
  const dash = imageRegion(art, SPLASH_DASH);
  const mark = imageRegion(art, SPLASH_MARK_FIELD);

  const hideNativeSplash = () => {
    if (nativeSplashHidden.current) return;
    nativeSplashHidden.current = true;
    void SplashScreen.hideAsync().catch(() => {});
  };

  const announce = () => {
    /* Keep the platform splash covering the first JS frame until the scene's one
       bitmap — the wordmark, the same asset the OS frame is showing — has decoded
       behind it, so the handoff moves nothing. Android 12 can only show a centered
       image natively, which is exactly what it is showing; this view continues it
       into the full-screen loading splash without a blank flash. */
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
     the launch scene never gives way to an empty root. All delays are computed
     from the original process timestamp; navigation work runs concurrently. */
  useEffect(() => {
    if (!landed) return;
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
  }, [landed, onComplete, readyToReveal, themeSettled]);

  /* A watchdog in case the mark never fires `onLoad` *or* `onError` on some
     decoder (a known Android failure mode with unusual PNG colour profiles).
     Four seconds in, treat the scene as landed and let the app through: the sky,
     the type and the line are all drawn, so there is nothing left to wait for. */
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
      <StatusBar style="light" />
      <Animated.View style={[StyleSheet.absoluteFill, bloomStyle]} pointerEvents="none">
        <LaunchSky />
      </Animated.View>

      <Animated.View style={[StyleSheet.absoluteFill, artStyle]} pointerEvents="none">
        <LaunchStars art={art} />
        <Image
          source={require("../assets/splash-logo.png")}
          resizeMode="contain"
          fadeDuration={0}
          accessibilityLabel="Whisper"
          style={[styles.mark, { left: mark.left, top: mark.top, width: mark.width, height: mark.height }]}
          onLoad={announce}
          onError={announce}
        />
        <LaunchWords art={art} band={SPLASH_TAGLINE}>
          {SPLASH_COPY.lines.map(([lead, accent], index) => (
            <Text
              key={index}
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
              style={[
                styles.tagline,
                {
                  fontSize: SPLASH_TYPE.tagline * art.scale,
                  lineHeight: SPLASH_TYPE.taglineLineHeight * art.scale,
                },
              ]}
            >
              {lead}
              {/* Line one borrows the bar's leading blue, line two its violet —
                  measured, then reduced to stops that already exist here. */}
              <Text style={{ color: index === 0 ? SPLASH_RAMP[0] : SPLASH_RAMP[2] }}>{accent}</Text>
            </Text>
          ))}
        </LaunchWords>
        <LaunchWords art={art} band={SPLASH_FOOTER}>
          <Text
            numberOfLines={1}
            maxFontSizeMultiplier={1.15}
            style={{
              color: SPLASH_MUTED,
              fontWeight: "500",
              textAlign: "center",
              letterSpacing: SPLASH_TYPE.footerTracking * art.scale,
              fontSize: SPLASH_TYPE.footer * art.scale,
              lineHeight: SPLASH_TYPE.footer * 1.35 * art.scale,
            }}
          >
            {SPLASH_COPY.footer}
          </Text>
        </LaunchWords>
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
              colors={SPLASH_RAMP}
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
  /* The mark is a square field with the lettering centred in it, so `contain`
     is the honest fit: the image is exactly as wide as its own frame. */
  mark: { position: "absolute" },
  words: { position: "absolute", alignItems: "center", justifyContent: "center" },
  tagline: { color: SPLASH_INK, fontWeight: "700", textAlign: "center" },
  hideGuard: { ...StyleSheet.absoluteFill, backgroundColor: "transparent" },
  dashSlot: { position: "absolute" },
  track: { width: "100%", height: "100%", backgroundColor: "rgba(118,112,128,0.52)", borderRadius: 100, overflow: "hidden" },
  fill: { height: "100%", overflow: "hidden", borderRadius: 100 },
});

export default BootSplash;
