import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import { Image, StyleSheet, TouchableOpacity, View, useWindowDimensions } from "react-native";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { markOnboarded } from "@/lib/firstRun";
import { vibrate } from "@/lib/haptics";
import { useWelcomeArtwork } from "@/lib/WelcomeArtworkReady";
import { WELCOME_ART, WELCOME_BUTTON, WELCOME_ORBIT, containArtwork, imageRegion } from "@/lib/splashLayout";
import { ROUTES } from "@/constants/routes";

/** The artwork includes the exact Start button; its invisible touch target
 * provides opacity-only feedback without moving or shadow-animating the art. */
export default function Onboarding() {
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState({ width: window.width, height: window.height });
  const [laidOut, setLaidOut] = useState(false);
  const [baseLoaded, setBaseLoaded] = useState(false);
  const [orbitLoaded, setOrbitLoaded] = useState(false);
  const [baseFailed, setBaseFailed] = useState(false);
  const [orbitFailed, setOrbitFailed] = useState(false);
  const signalled = useRef(false);
  const navigating = useRef(false);
  const { reportReady: markWelcomeReady, visible } = useWelcomeArtwork();
  const reducedMotion = useReducedMotion();
  const angle = useSharedValue(0);
  const fallback = baseFailed || orbitFailed;
  const art = containArtwork(bounds.width, bounds.height, WELCOME_ART.width, WELCOME_ART.height);
  const orbit = imageRegion(art, WELCOME_ORBIT);
  const startButton = imageRegion(art, WELCOME_BUTTON);

  useEffect(() => {
    if (reducedMotion || fallback || !visible) {
      cancelAnimation(angle);
      angle.value = 0;
      return;
    }
    angle.value = withRepeat(withTiming(360, { duration: 64_000, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(angle);
  }, [angle, fallback, reducedMotion, visible]);

  const orbitStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }] }));

  useEffect(() => {
    if (!laidOut || !baseLoaded || (!fallback && !orbitLoaded) || signalled.current) return;
    signalled.current = true;
    markWelcomeReady();
  }, [laidOut, baseLoaded, fallback, orbitLoaded, markWelcomeReady]);

  const start = () => {
    if (navigating.current) return;
    navigating.current = true;
    vibrate("tap");
    void markOnboarded();
    /* A throw inside a press handler is a fatal JS exception in a release
       build — the OS shows "Whisper has stopped". Navigation must never be
       allowed to take the process down: fall back to push, and if even that
       throws, restore the button instead of dying. */
    try {
      router.replace(ROUTES.SIGNUP);
    } catch {
      try {
        router.push(ROUTES.SIGNUP);
      } catch {
        navigating.current = false;
      }
    }
  };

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
    >
      <StatusBar style="dark" translucent backgroundColor="transparent" />
      <Image
        source={fallback ? require("../../assets/welcome-fallback.jpg") : require("../../assets/welcome-base.webp")}
        resizeMode="stretch"
        fadeDuration={0}
        style={[styles.image, { left: art.x, top: art.y, width: art.width, height: art.height }]}
        accessible
        accessibilityLabel="Whisper. Welcome to Whisper. Stay Anonymous. Stay Connected, real people honest conversations, zero pressure. Whisper your thoughts discover people create connections."
        onLoad={() => setBaseLoaded(true)}
        onError={() => {
          if (fallback) setBaseLoaded(true);
          else { setBaseLoaded(false); setBaseFailed(true); }
        }}
      />
      {!fallback && (
        <View pointerEvents="none" style={[styles.image, { left: orbit.left, top: orbit.top, width: orbit.width, height: orbit.height }]}>
          <Animated.Image
            source={require("../../assets/welcome-orbit.webp")}
            resizeMode="stretch"
            fadeDuration={0}
            style={[styles.orbitImage, orbitStyle]}
            accessible={false}
            onLoad={() => setOrbitLoaded(true)}
            onError={() => { setBaseLoaded(false); setOrbitFailed(true); }}
          />
        </View>
      )}
      <TouchableOpacity
        activeOpacity={0.85}
        style={[styles.start, {
          left: startButton.left,
          top: startButton.top,
          width: startButton.width,
          height: startButton.height,
          borderRadius: startButton.height / 2,
        }]}
        onPress={start}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel="Start"
        accessibilityHint="Open the account sign-up and login screen"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden", backgroundColor: "#FEFEFF" },
  image: { position: "absolute" },
  orbitImage: { width: "100%", height: "100%" },
  start: { position: "absolute", overflow: "hidden" },
});
