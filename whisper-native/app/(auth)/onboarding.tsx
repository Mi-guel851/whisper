import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";

import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { ROUTES } from "@/constants/routes";
import { markOnboarded } from "@/lib/firstRun";
import { vibrate } from "@/lib/haptics";
import {
  WELCOME_ART,
  WELCOME_BUTTON,
  WELCOME_BUTTON_RAMP,
  WELCOME_ORBIT,
  WELCOME_ORBIT_START_DEG,
  WELCOME_ORBIT_TURN_MS,
  WELCOME_PAPER,
  WELCOME_TAGLINE_COPY,
  containArtwork,
  imageRegion,
} from "@/lib/splashLayout";
import { useWelcomeArtwork } from "@/lib/WelcomeArtworkReady";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";

const BASE_ART = require("../../assets/welcome-base.webp");
const ORBIT_ART = require("../../assets/welcome-orbit.webp");
const FALLBACK_ART = require("../../assets/welcome-fallback.jpg");
const WELCOME_LABEL = `Whisper. Welcome to Whisper. ${WELCOME_TAGLINE_COPY}`;
const LAYER_TIMEOUT_MS = 2_000;
const FALLBACK_TIMEOUT_MS = 1_500;
type ArtworkMode = "layers" | "fallback" | "emergency";

/**
 * THE ORIGINAL WELCOME SCREEN.
 *
 * These are the original portrait-and-ghost artwork layers, not substitutes:
 * the base contains the logo, copy, button and corner waves; the transparent
 * annulus supplies the nine portraits and turns around the fixed ghost. The
 * scene uses the original canvas coordinates and the screenshot's 61° starting
 * angle. `contain` keeps it proportionate and lets expo-image downsample to
 * the actual display on low-memory devices, unlike a full-size stretch decode.
 * A single complete JPEG is used if either layer fails, and a usable text
 * screen remains if all image decoding fails. Startup never waits forever.
 */
export default function Onboarding() {
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState({ width: window.width, height: window.height });
  const [laidOut, setLaidOut] = useState(false);
  const [mode, setMode] = useState<ArtworkMode>("layers");
  const [baseDisplayed, setBaseDisplayed] = useState(false);
  const [orbitDisplayed, setOrbitDisplayed] = useState(false);
  const [fallbackDisplayed, setFallbackDisplayed] = useState(false);
  const signalled = useRef(false);
  const navigating = useRef(false);
  const { reportReady: markWelcomeReady, visible } = useWelcomeArtwork();
  const reducedMotion = useReducedMotion();
  const angle = useSharedValue(WELCOME_ORBIT_START_DEG);
  const art = containArtwork(bounds.width, bounds.height, WELCOME_ART.width, WELCOME_ART.height);
  const orbit = imageRegion(art, WELCOME_ORBIT);
  const button = imageRegion(art, WELCOME_BUTTON);
  const scale = art.scale;
  // expo-image's onLoad can precede assignment to the native view; onDisplay
  // marks the actual rendered layer, so the splash does not reveal half a scene.
  const artworkReady = mode === "layers" ? baseDisplayed && orbitDisplayed : mode === "fallback" ? fallbackDisplayed : true;
  useObserveScreenReady(laidOut && artworkReady);

  // An onError is not the only failure mode: a decoder may never call back.
  // Switch to the full static artwork, then to a usable text screen, rather
  // than holding the splash or the Start button indefinitely.
  useEffect(() => {
    if (artworkReady || mode === "emergency") return;
    const timer = setTimeout(() => {
      setMode((current) => current === "layers" ? "fallback" : current === "fallback" ? "emergency" : current);
    }, mode === "layers" ? LAYER_TIMEOUT_MS : FALLBACK_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [artworkReady, mode]);

  useEffect(() => {
    if (!laidOut || !artworkReady || signalled.current) return;
    signalled.current = true;
    markWelcomeReady();
  }, [laidOut, artworkReady, markWelcomeReady]);

  useEffect(() => {
    if (reducedMotion || mode !== "layers" || !visible) {
      cancelAnimation(angle);
      angle.value = WELCOME_ORBIT_START_DEG;
      return;
    }
    angle.value = withRepeat(
      withTiming(WELCOME_ORBIT_START_DEG + 360, { duration: WELCOME_ORBIT_TURN_MS, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(angle);
  }, [angle, mode, reducedMotion, visible]);

  const orbitStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }] }));

  const start = () => {
    if (navigating.current) return;
    navigating.current = true;
    vibrate("tap");
    void markOnboarded();
    // A press-handler exception must not take down the release process.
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
      <StatusBar style="dark" />
      {mode === "layers" ? (
        <>
          <Image
            source={BASE_ART}
            contentFit="contain"
            allowDownscaling
            enforceEarlyResizing
            cachePolicy="memory-disk"
            transition={0}
            style={[styles.image, { left: art.x, top: art.y, width: art.width, height: art.height }]}
            accessible
            accessibilityLabel={WELCOME_LABEL}
            onDisplay={() => setBaseDisplayed(true)}
            onError={() => setMode((current) => current === "layers" ? "fallback" : current)}
          />
          <View pointerEvents="none" style={[styles.image, orbit]}>
            <Animated.View style={[styles.orbit, orbitStyle]}>
              <Image
                source={ORBIT_ART}
                contentFit="contain"
                allowDownscaling
                enforceEarlyResizing
                cachePolicy="memory-disk"
                transition={0}
                style={styles.fill}
                accessible={false}
                onDisplay={() => setOrbitDisplayed(true)}
                onError={() => setMode((current) => current === "layers" ? "fallback" : current)}
              />
            </Animated.View>
          </View>
        </>
      ) : mode === "fallback" ? (
        <Image
          source={FALLBACK_ART}
          contentFit="contain"
          allowDownscaling
          enforceEarlyResizing
          cachePolicy="memory-disk"
          transition={0}
          style={[styles.image, { left: art.x, top: art.y, width: art.width, height: art.height }]}
          accessible
          accessibilityLabel={WELCOME_LABEL}
          onDisplay={() => setFallbackDisplayed(true)}
          onError={() => setMode((current) => current === "fallback" ? "emergency" : current)}
        />
      ) : (
        <>
          <View
            pointerEvents="none"
            accessible
            accessibilityLabel={WELCOME_LABEL}
            style={[styles.emergencyCopy, { left: art.x, top: art.y + 1900 * scale, width: art.width }]}
          >
            <Text style={[styles.emergencyBrand, { fontSize: 170 * scale }]}>Whisper</Text>
            <Text style={[styles.emergencyTitle, { fontSize: 98 * scale }]}>Welcome to Whisper</Text>
            <Text style={[styles.emergencyTagline, { fontSize: 54 * scale, lineHeight: 70 * scale }]}>{WELCOME_TAGLINE_COPY}</Text>
          </View>
          <LinearGradient
            pointerEvents="none"
            colors={[...WELCOME_BUTTON_RAMP]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={[styles.emergencyButton, button, { borderRadius: button.height / 2 }]}
          >
            <Text style={[styles.emergencyButtonText, { fontSize: 92 * scale }]}>Start ›</Text>
          </LinearGradient>
        </>
      )}
      {/* The button is part of the original artwork; the hit target covers the
          entire painted pill rather than the old, vertically offset region. */}
      <Pressable
        style={({ pressed }) => [styles.start, button, { borderRadius: button.height / 2 }, pressed && styles.pressed]}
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
  root: { flex: 1, overflow: "hidden", backgroundColor: WELCOME_PAPER },
  image: { position: "absolute" },
  orbit: { width: "100%", height: "100%" },
  fill: { width: "100%", height: "100%" },
  start: { position: "absolute", overflow: "hidden" },
  pressed: { backgroundColor: "rgba(255,255,255,0.15)" },
  emergencyCopy: { position: "absolute", alignItems: "center" },
  emergencyBrand: { color: "#7049FA", fontWeight: "800", textAlign: "center" },
  emergencyTitle: { color: "#151D2C", fontWeight: "800", textAlign: "center", marginTop: 12 },
  emergencyTagline: { color: "#596170", textAlign: "center", maxWidth: "80%", marginTop: 12 },
  emergencyButton: { position: "absolute", alignItems: "center", justifyContent: "center" },
  emergencyButtonText: { color: "#FFFFFF", fontWeight: "800" },
});
