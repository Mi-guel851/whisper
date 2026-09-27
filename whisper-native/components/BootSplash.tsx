import React, { useEffect, useRef, useState } from "react";
import { Image, StyleSheet, View, useWindowDimensions } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { StatusBar } from "expo-status-bar";
import Animated, { Easing, cancelAnimation, runOnJS, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import Svg, { Defs, Ellipse, RadialGradient, Rect, Stop } from "react-native-svg";

import {
  SPLASH_ART, SPLASH_DASH, SPLASH_MAX_PROGRESS_MS,
  containArtwork, imageRegion, splashProgressLimit,
} from "@/lib/splashLayout";

/** Android's system splash cannot animate. It briefly shows this field and the
 * matching wordmark, then hands off to the original artwork in this JS view. */
export const SPLASH_BACKGROUND = "#0B0917";

type BootSplashProps = {
  sessionReady?: boolean;
  themeReady?: boolean;
  destinationReady?: boolean;
  /** Hide the OS splash only after the photograph has loaded and laid out. */
  onVisible?: () => void | Promise<void>;
  /** Hide this view only after the real first screen AND the bar are ready. */
  onComplete?: () => void;
};

/** Only visible in the letterbox margins on wide/short devices. The picture in
 * the middle is the uploaded JPG itself, not a recreation of any of its copy. */
function MarginAmbience() {
  return (
    <Svg style={StyleSheet.absoluteFillObject} width="100%" height="100%" viewBox="0 0 878 1920" preserveAspectRatio="xMidYMid slice" accessible={false}>
      <Defs>
        <RadialGradient id="violet" cx="50%" cy="50%" r="50%">
          <Stop offset="0%" stopColor="#321d61" stopOpacity="0.65" />
          <Stop offset="100%" stopColor="#321d61" stopOpacity="0" />
        </RadialGradient>
        <RadialGradient id="teal" cx="50%" cy="50%" r="50%">
          <Stop offset="0%" stopColor="#06384a" stopOpacity="0.50" />
          <Stop offset="100%" stopColor="#06384a" stopOpacity="0" />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="878" height="1920" fill={SPLASH_BACKGROUND} />
      <Ellipse cx="170" cy="230" rx="470" ry="510" fill="url(#violet)" />
      <Ellipse cx="775" cy="550" rx="450" ry="440" fill="url(#teal)" />
      <Ellipse cx="465" cy="1160" rx="460" ry="475" fill="url(#violet)" />
      <Ellipse cx="760" cy="1530" rx="440" ry="470" fill="url(#teal)" />
    </Svg>
  );
}

/** A real startup indicator: the dash advances toward completed dependencies
 * (session, theme, painted route) over at most five seconds. It never reaches
 * 100% on a timer, and doesn't hold a fast phone for five seconds. */
export function BootSplash({
  sessionReady = false,
  themeReady = false,
  destinationReady = false,
  onVisible,
  onComplete,
}: BootSplashProps) {
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState({ width: window.width, height: window.height });
  const [laidOut, setLaidOut] = useState(false);
  const [artLoaded, setArtLoaded] = useState(false);
  const [artFailed, setArtFailed] = useState(false);
  const [nativeHidden, setNativeHidden] = useState(false);
  const [overBudget, setOverBudget] = useState(false);
  const startedAt = useRef(Date.now());
  const progress = useSharedValue(0.06);
  const pulse = useSharedValue(1);
  const artwork = containArtwork(bounds.width, bounds.height, SPLASH_ART.width, SPLASH_ART.height);
  const dash = imageRegion(artwork, SPLASH_DASH);

  useEffect(() => {
    if (!laidOut || !artLoaded || nativeHidden) return;
    let active = true;
    const frame = requestAnimationFrame(() => {
      void Promise.resolve()
        .then(() => onVisible?.())
        .catch(() => {})
        .then(() => { if (active) setNativeHidden(true); });
    });
    return () => { active = false; cancelAnimationFrame(frame); };
  }, [laidOut, artLoaded, nativeHidden, onVisible]);

  useEffect(() => {
    const timer = setTimeout(() => setOverBudget(true), Math.max(0, SPLASH_MAX_PROGRESS_MS - (Date.now() - startedAt.current)));
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!overBudget || destinationReady) {
      cancelAnimation(pulse);
      pulse.value = 1;
      return;
    }
    // If an actual dependency exceeds five seconds, stay under 100% and
    // breathe rather than falsely completing or looking frozen.
    pulse.value = withRepeat(withTiming(0.68, { duration: 700 }), -1, true);
    return () => cancelAnimation(pulse);
  }, [destinationReady, overBudget, pulse]);

  useEffect(() => {
    if (!nativeHidden) return;
    if (destinationReady) {
      const remaining = Math.max(0, SPLASH_MAX_PROGRESS_MS - (Date.now() - startedAt.current));
      progress.value = withTiming(1, { duration: Math.min(170, remaining), easing: Easing.out(Easing.cubic) }, (finished) => {
        if (finished && onComplete) runOnJS(onComplete)();
      });
    } else {
      const remaining = Math.max(0, SPLASH_MAX_PROGRESS_MS - (Date.now() - startedAt.current));
      progress.value = withTiming(
        splashProgressLimit(sessionReady, themeReady, false),
        { duration: remaining, easing: Easing.out(Easing.cubic) }
      );
    }
    return () => cancelAnimation(progress);
  }, [destinationReady, nativeHidden, onComplete, progress, sessionReady, themeReady]);

  const fillStyle = useAnimatedStyle(() => ({ width: dash.width * progress.value, opacity: pulse.value }), [dash.width]);

  return (
    <View
      style={styles.root}
      onLayout={({ nativeEvent: { layout } }) => {
        if (layout.width <= 0 || layout.height <= 0) return;
        setLaidOut(true);
        if (Math.abs(layout.width - bounds.width) > 1 || Math.abs(layout.height - bounds.height) > 1) {
          setBounds({ width: layout.width, height: layout.height });
        }
      }}
      accessible
      accessibilityLabel="Whisper. Say What You Feel. Stay Who You Are. Opening app."
      accessibilityState={{ busy: !destinationReady }}
    >
      <StatusBar style="light" translucent backgroundColor="transparent" />
      <MarginAmbience />
      <Image
        // Downscaled copy of the original photograph at the repo root; only
        // used when the processed splash art fails to decode.
        source={artFailed ? require("../assets/boot-fallback.jpg") : require("../assets/boot-art.webp")}
        // The measured rectangle has the JPG's exact aspect ratio; stretch
        // here doesn't distort it and avoids Image's internal centering offset.
        resizeMode="stretch"
        fadeDuration={0}
        style={[styles.art, { left: artwork.x, top: artwork.y, width: artwork.width, height: artwork.height }]}
        onLoad={() => setArtLoaded(true)}
        onError={() => {
          if (artFailed) setArtLoaded(true);
          else setArtFailed(true);
        }}
        accessible={false}
      />
      <View style={[styles.track, { left: dash.left, top: dash.top, width: dash.width, height: dash.height }]}>
        <Animated.View style={[styles.fill, { height: dash.height }, fillStyle]}>
          <LinearGradient
            colors={["#51A9EF", "#7168F0", "#924CE9", "#A440D5"]}
            locations={[0, 0.35, 0.72, 1]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 0 }}
            style={{ width: dash.width, height: dash.height }}
          />
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden", backgroundColor: SPLASH_BACKGROUND },
  art: { position: "absolute" },
  track: { position: "absolute", backgroundColor: "#494550", borderRadius: 100, overflow: "hidden" },
  fill: { overflow: "hidden", borderRadius: 100 },
});

export default BootSplash;
