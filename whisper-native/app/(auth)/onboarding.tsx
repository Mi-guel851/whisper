import MaskedView from "@react-native-masked-view/masked-view";
import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { AuthBackground } from "@/components/ui/AuthBackground";
import { AuthButton } from "@/components/ui/AuthButton";
import { ROUTES } from "@/constants/routes";
import { markOnboarded } from "@/lib/firstRun";
import { vibrate } from "@/lib/haptics";
import { useReducedMotion } from "@/lib/reducedMotion";
import { WELCOME_ORBIT_TURN_MS, WELCOME_TAGLINE_COPY } from "@/lib/splashLayout";
import { useAuthChrome } from "@/lib/useAuthChrome";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";
import { useWelcomeArtwork } from "@/lib/WelcomeArtworkReady";
import { WELCOME_FACES, WELCOME_FACES_MONO } from "@/lib/welcomeFaces";

/**
 * START PAGE — the splash artwork rebuilt as a REAL page (2026-12-31).
 *
 * The owner liked the welcome artwork (orbit of portrait tiles around the
 * ghost, gradient wordmark, "Welcome to Whisper", Start pill) but asked for
 * it as live components instead of a flat image. So: the nine portrait faces
 * are individual tiles extracted from the orbit artwork layer (embedded as
 * data URIs in lib/welcomeFaces, plus greyscale variants for mono), the centre is the real ghost logo
 * (assets/brand-mark.png) in a gradient-bordered tile, and the wordmark,
 * copy, rings, dots, wave and Start pill are native views/text. The orbit
 * turns on the UI thread (Reanimated, one 64s turn — WELCOME_ORBIT_TURN_MS)
 * with each tile counter-rotating to stay upright; reduced motion gets a
 * static orbit. Both themes are dark: coloured "dark" and black-and-white
 * "mono" (greyscale faces, neutral ramp, white Start pill). Splash duration
 * (the deliberate 5s floor) and the readiness handoff are unchanged:
 * readiness reports on first layout.
 */
/* Portrait tiles are embedded data URIs (lib/welcomeFaces) — same bytes as
   the extracted webp tiles; see that module for why. */
const FACES = WELCOME_FACES;
const FACES_MONO = WELCOME_FACES_MONO;
const GHOST_LOGO = require("../../assets/brand-mark.png");
const DOTS = [
  { angle: -62, color: "#a855f7" },
  { angle: 8, color: "#2563eb" },
  { angle: 96, color: "#06b6d4" },
  { angle: 178, color: "#7c3aed" },
] as const;

export default function Onboarding() {
  const chrome = useAuthChrome();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [laidOut, setLaidOut] = useState(false);
  const signalled = useRef(false);
  const navigating = useRef(false);
  const { reportReady: markWelcomeReady } = useWelcomeArtwork();

  useObserveScreenReady(laidOut);

  useEffect(() => {
    if (!laidOut || signalled.current) return;
    signalled.current = true;
    markWelcomeReady();
  }, [laidOut, markWelcomeReady]);

  const mono = chrome.ctaColors[0] === "#ffffff";
  const faces = mono ? FACES_MONO : FACES;

  /* Orbit geometry scales with the screen and shrinks on short heights so
     the whole composition fits without scrolling. */
  const orbitSize = Math.max(220, Math.min(width - 56, height * 0.4, 340));
  const tileSize = orbitSize * 0.2;
  const radius = orbitSize * 0.405;
  const centre = orbitSize / 2;

  const turn = useSharedValue(0);
  useEffect(() => {
    if (reduced) {
      cancelAnimation(turn);
      turn.value = 0;
      return;
    }
    turn.value = withRepeat(
      withTiming(360, { duration: WELCOME_ORBIT_TURN_MS, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(turn);
  }, [reduced, turn]);
  const orbitStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${turn.value}deg` }],
  }));
  const counterStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${-turn.value}deg` }],
  }));

  const start = () => {
    if (navigating.current) return;
    navigating.current = true;
    vibrate("tap");
    void markOnboarded();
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
      style={[styles.root, { backgroundColor: chrome.backgroundTop }]}
      onLayout={() => setLaidOut(true)}
    >
      <StatusBar style="light" />
      <AuthBackground />
      <Svg
        style={styles.wave}
        width={width}
        height={64}
        viewBox="0 0 360 64"
        preserveAspectRatio="none"
        pointerEvents="none"
      >
        <Path
          d="M0 64 L0 42 C 66 6, 120 60, 190 36 C 260 12, 312 48, 360 20 L360 64 Z"
          fill={mono ? "rgba(255,255,255,0.07)" : "rgba(139,92,246,0.15)"}
        />
      </Svg>
      <View
        style={[
          styles.welcome,
          { paddingTop: insets.top + 18, paddingBottom: insets.bottom + 22 },
        ]}
      >
        <View
          style={[styles.orbitWrap, { width: orbitSize, height: orbitSize }]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <View style={[styles.ring, { width: orbitSize, height: orbitSize, borderRadius: orbitSize / 2 }]} />
          <View
            style={[
              styles.ringInner,
              {
                width: orbitSize * 0.63,
                height: orbitSize * 0.63,
                borderRadius: orbitSize * 0.315,
                left: orbitSize * 0.185,
                top: orbitSize * 0.185,
              },
            ]}
          />
          <Animated.View style={[styles.orbitLayer, orbitStyle]}>
            {faces.map((face, index) => {
              const angle = ((index / faces.length) * 360 - 90 + 20) * (Math.PI / 180);
              const left = centre + Math.cos(angle) * radius - tileSize / 2;
              const top = centre + Math.sin(angle) * radius - tileSize / 2;
              return (
                <Animated.View
                  key={index}
                  style={[
                    styles.tile,
                    {
                      width: tileSize,
                      height: tileSize,
                      left,
                      top,
                      borderRadius: tileSize * 0.3,
                    },
                    counterStyle,
                  ]}
                >
                  <Image source={{ uri: face }} style={styles.tileImage} contentFit="cover" />
                </Animated.View>
              );
            })}
            {DOTS.map((dot) => {
              const angle = dot.angle * (Math.PI / 180);
              return (
                <View
                  key={dot.angle}
                  style={[
                    styles.dot,
                    {
                      left: centre + Math.cos(angle) * radius - 3.5,
                      top: centre + Math.sin(angle) * radius - 3.5,
                      backgroundColor: mono ? "#e4e4e7" : dot.color,
                    },
                  ]}
                />
              );
            })}
          </Animated.View>
          <LinearGradient
            colors={mono ? ["#ffffff", "#71717a"] : ["#22d3ee", "#a855f7"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[
              styles.ghostTile,
              {
                width: orbitSize * 0.33,
                height: orbitSize * 0.33,
                borderRadius: orbitSize * 0.095,
                left: centre - orbitSize * 0.165,
                top: centre - orbitSize * 0.165,
                shadowColor: mono ? "#ffffff" : "#8b5cf6",
              },
            ]}
          >
            <View
              style={[
                styles.ghostInner,
                { borderRadius: orbitSize * 0.095 - 2.5, backgroundColor: "#0b0b10" },
              ]}
            >
              <Image
                source={GHOST_LOGO}
                style={{ width: orbitSize * 0.22, height: orbitSize * 0.22 }}
                contentFit="contain"
                tintColor={mono ? "#ffffff" : undefined}
              />
            </View>
          </LinearGradient>
        </View>

        <MaskedView
          maskElement={<Text style={styles.wordmark}>Whisper</Text>}
          importantForAccessibility="no-hide-descendants"
          style={styles.wordmarkMask}
        >
          <LinearGradient
            colors={mono ? ["#ffffff", "#a1a1aa"] : ["#a855f7", "#3b82f6", "#06b6d4"]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={styles.wordmarkFill}
          />
        </MaskedView>
        <Text
          style={[styles.welcomeTitle, { color: chrome.textOnAuth }]}
          accessibilityRole="header"
        >
          Welcome to Whisper
        </Text>
        <Text style={[styles.welcomeSub, { color: chrome.subtitleOnAuth }]}>
          {WELCOME_TAGLINE_COPY}
        </Text>
        <View style={styles.welcomeSpacer} />
        <AuthButton
          label="Start"
          icon="arrow-forward"
          onPress={start}
          accessibilityLabel="Start"
          accessibilityHint="Open the account sign-up and login screen"
          style={styles.startButton}
        />
        <Text style={[styles.welcomeFoot, { color: chrome.footnoteOnAuth }]}>whi-sper.me</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, overflow: "hidden" },
  wave: { position: "absolute", left: 0, right: 0, bottom: 0 },
  welcome: { flex: 1, paddingHorizontal: 24, alignItems: "center" },
  orbitWrap: { position: "relative", marginTop: 6 },
  ring: {
    position: "absolute",
    left: 0,
    top: 0,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.09)",
  },
  ringInner: {
    position: "absolute",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.06)",
  },
  orbitLayer: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 },
  tile: {
    position: "absolute",
    overflow: "hidden",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.18)",
    shadowColor: "#000000",
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  tileImage: { width: "100%", height: "100%" },
  dot: { position: "absolute", width: 7, height: 7, borderRadius: 4 },
  ghostTile: {
    position: "absolute",
    padding: 2.5,
    shadowOpacity: 0.4,
    shadowRadius: 22,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  ghostInner: { flex: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" },
  wordmarkMask: { marginTop: 22, height: 54, alignSelf: "stretch" },
  wordmark: {
    fontSize: 46,
    lineHeight: 54,
    fontWeight: "800",
    letterSpacing: -1.6,
    textAlign: "center",
    color: "#000000",
  },
  wordmarkFill: { flex: 1 },
  welcomeTitle: {
    fontSize: 27,
    lineHeight: 33,
    fontWeight: "800",
    letterSpacing: -0.6,
    textAlign: "center",
    marginTop: 10,
  },
  welcomeSub: {
    fontSize: 14.5,
    lineHeight: 22,
    textAlign: "center",
    marginTop: 12,
    maxWidth: 330,
  },
  welcomeSpacer: { flex: 1, minHeight: 20 },
  startButton: { alignSelf: "stretch" },
  welcomeFoot: { fontSize: 12, fontWeight: "600", textAlign: "center", marginTop: 14 },
});
