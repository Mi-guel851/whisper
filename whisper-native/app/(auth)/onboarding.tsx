import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { ROUTES } from "@/constants/routes";
import { markOnboarded } from "@/lib/firstRun";
import { vibrate } from "@/lib/haptics";
import {
  DARK_WELCOME_ART,
  DARK_WELCOME_BUTTON,
  WELCOME_BUTTON_RAMP,
  WELCOME_PAPER,
  WELCOME_TAGLINE_COPY,
  containArtwork,
  imageRegion,
} from "@/lib/splashLayout";
import { useWelcomeArtwork } from "@/lib/WelcomeArtworkReady";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";

const BASE_ART = require("../../assets/welcome-dark.webp");
const WELCOME_LABEL = `Whisper. Welcome to Whisper. ${WELCOME_TAGLINE_COPY}`;
const LAYER_TIMEOUT_MS = 2_000;

type ArtworkMode = "artwork" | "emergency";

/** Dark welcome keeps the portrait composition and measured Start target.
 * One downsampled, compressed surface avoids a full-canvas perpetual rotation.
 * Decoder failure falls back to accessible native copy and the same CTA. */
export default function Onboarding() {
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState({ width: window.width, height: window.height });
  const [laidOut, setLaidOut] = useState(false);
  const [mode, setMode] = useState<ArtworkMode>("artwork");
  const [baseDisplayed, setBaseDisplayed] = useState(false);
  const signalled = useRef(false);
  const navigating = useRef(false);
  const { reportReady: markWelcomeReady } = useWelcomeArtwork();
  const art = containArtwork(bounds.width, bounds.height, DARK_WELCOME_ART.width, DARK_WELCOME_ART.height);
  const button = imageRegion(art, DARK_WELCOME_BUTTON);
  const scale = art.scale;
  // expo-image's onLoad can precede assignment to the native view; onDisplay
  // marks the actual rendered layer, so the splash does not reveal half a scene.
  const artworkReady = mode === "emergency" || baseDisplayed;
  useObserveScreenReady(laidOut && artworkReady);

  // An onError is not the only failure mode: a decoder may never call back.
  // Switch to a usable native text screen rather
  // than holding the splash or the Start button indefinitely.
  useEffect(() => {
    if (artworkReady) return;
    const timer = setTimeout(() => {
      setMode("emergency");
    }, LAYER_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [artworkReady, mode]);

  useEffect(() => {
    if (!laidOut || !artworkReady || signalled.current) return;
    signalled.current = true;
    markWelcomeReady();
  }, [laidOut, artworkReady, markWelcomeReady]);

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
      <StatusBar style="light" />
      {mode === "artwork" ? (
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
            onError={() => setMode("emergency")}
          />
      ) : (
        <>
          <View
            pointerEvents="none"
            accessible
            accessibilityLabel={WELCOME_LABEL}
            style={[styles.emergencyCopy, { left: art.x, top: art.y + 1040 * scale, width: art.width }]}
          >
            <Text style={[styles.emergencyBrand, { fontSize: 94 * scale }]}>Whisper</Text>
            <Text style={[styles.emergencyTitle, { fontSize: 54 * scale }]}>Welcome to Whisper</Text>
            <Text style={[styles.emergencyTagline, { fontSize: 30 * scale, lineHeight: 39 * scale }]}>{WELCOME_TAGLINE_COPY}</Text>
          </View>
          <LinearGradient
            pointerEvents="none"
            colors={[...WELCOME_BUTTON_RAMP]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={[styles.emergencyButton, button, { borderRadius: button.height / 2 }]}
          >
            <Text style={[styles.emergencyButtonText, { fontSize: 51 * scale }]}>Start ›</Text>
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
  emergencyTitle: { color: "#F7F4FF", fontWeight: "800", textAlign: "center", marginTop: 12 },
  emergencyTagline: { color: "#C4BCD6", textAlign: "center", maxWidth: "80%", marginTop: 12 },
  emergencyButton: { position: "absolute", alignItems: "center", justifyContent: "center" },
  emergencyButtonText: { color: "#FFFFFF", fontWeight: "800" },
});
