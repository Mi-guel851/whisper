import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, { Easing, cancelAnimation, useAnimatedStyle, useSharedValue, withRepeat, withTiming } from "react-native-reanimated";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { ROUTES } from "@/constants/routes";
import { markOnboarded } from "@/lib/firstRun";
import { vibrate } from "@/lib/haptics";
import {
  WELCOME_BUTTON_RAMP,
  WELCOME_ORBIT,
  WELCOME_ORBIT_START_DEG,
  WELCOME_ORBIT_TURN_MS,
  WELCOME_PAPER,
  WELCOME_SCENE,
  WELCOME_SCENE_BUTTON,
  WELCOME_TAGLINE_COPY,
  containArtwork,
  imageRegion,
} from "@/lib/splashLayout";
import { useWelcomeArtwork } from "@/lib/WelcomeArtworkReady";
import { useAuthChrome } from "@/lib/useAuthChrome";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AuthBackground } from "@/components/ui/AuthBackground";
import { AuthBrand } from "@/components/ui/AuthBrand";
import { AuthButton } from "@/components/ui/AuthButton";
import { useObserveScreenReady } from "@/lib/useObserveScreenReady";

/* THE TWO-LAYER SCENE. `welcome-base.webp` paints everything that stands still —
   background, ghost, wordmark, copy, Start pill, corner waves. `welcome-orbit.webp`
   paints only the nine portraits, on the same 1576-wide canvas, and turns.
   `welcome-dark.webp` is the flattened single-image composite of the same scene;
   it is the EMERGENCY plate only, because pairing it with the orbit paints the
   scene twice (two ghosts, two pills, a ring at the wrong size). */
const BASE_ART = require("../../assets/welcome-base.webp");
const ORBIT_ART = require("../../assets/welcome-orbit.webp");
const WELCOME_LABEL = `Whisper. Welcome to Whisper. ${WELCOME_TAGLINE_COPY}`;
const LAYER_TIMEOUT_MS = 2_000;

type ArtworkMode = "artwork" | "emergency";

/** Dark welcome keeps the portrait composition and measured Start target.
 *
 * THE ORBIT ROTATES AGAIN — and it is not a full-canvas repaint.
 *
 * A previous revision deleted the rotation to save work: it composited ONE flat
 * image instead of a base plus a spinning layer. That flattened the welcome
 * screen into a still, which is what it looks like when the circular portrait
 * wall stops moving. The cost concern was real but the fix was wrong, because
 * the two approaches are not the same price:
 *
 *   - the rotation is one `transform` on ONE view, driven by `withRepeat` on
 *     the UI thread, so it is a matrix change per frame and JS never wakes up;
 *   - the orbit is a 1576² annulus that expo-image has already downscaled to
 *     its view, so the rasterised texture is made once and only re-composited.
 *
 * There is no re-decode and no layout pass per frame. What it does cost is one
 * extra composited layer over the base, which is why it stays a single layer
 * and why the frame is squared to the annulus (below) rather than being the
 * whole canvas.
 *
 * Decoder failure falls back to accessible native copy and the same CTA. */
export default function Onboarding() {
  const chrome = useAuthChrome();
  const insets = useSafeAreaInsets();
  /* Redesign welcome on the solid dark material; light keeps the artwork. */
  const solid = chrome.solid;
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState({ width: window.width, height: window.height });
  const [laidOut, setLaidOut] = useState(false);
  const [mode, setMode] = useState<ArtworkMode>("artwork");
  const [baseDisplayed, setBaseDisplayed] = useState(false);
  const [orbitDisplayed, setOrbitDisplayed] = useState(false);
  const signalled = useRef(false);
  const navigating = useRef(false);
  const { reportReady: markWelcomeReady } = useWelcomeArtwork();
  /* ONE canvas, ONE scale, for both layers. The orbit is a 1576² square on the
     base's 1576-wide canvas, so mapping it through the same `art` is what keeps
     the ring the size the artwork drew it. Previously it was pushed through the
     872-wide `welcome-dark` mapping, which multiplied it by 1576/872 = 1.81 —
     the ring filled the screen. */
  const art = containArtwork(bounds.width, bounds.height, WELCOME_SCENE.base.width, WELCOME_SCENE.base.height);
  const button = imageRegion(art, WELCOME_SCENE_BUTTON);
  const scale = art.scale;
  // expo-image's onLoad can precede assignment to the native view; onDisplay
  // marks the actual rendered layer, so the splash does not reveal half a scene.
  const artworkReady = mode === "emergency" || (baseDisplayed && orbitDisplayed);
  useObserveScreenReady(laidOut && (solid || artworkReady));

  /* THE TURN. Start at the angle the reference captured, then one linear repeat.
     `withRepeat(…, -1)` runs entirely on the UI thread; the JS thread is woken
     once to start it and never again. Resetting the shared value on unmount is
     what stops a relaunch from resuming at a drifted angle. */
  const angle = useSharedValue(WELCOME_ORBIT_START_DEG);
  const orbit = imageRegion(art, WELCOME_ORBIT);
  useEffect(() => {
    if (solid || mode === "emergency") return;
    angle.value = WELCOME_ORBIT_START_DEG;
    angle.value = withRepeat(
      withTiming(WELCOME_ORBIT_START_DEG + 360, { duration: WELCOME_ORBIT_TURN_MS, easing: Easing.linear }),
      -1,
      false,
    );
    return () => cancelAnimation(angle);
  }, [angle, mode, solid]);
  const orbitStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }] }));

  // An onError is not the only failure mode: a decoder may never call back.
  // Switch to a usable native text screen rather
  // than holding the splash or the Start button indefinitely.
  useEffect(() => {
    if (solid || artworkReady) return;
    const timer = setTimeout(() => {
      setMode("emergency");
    }, LAYER_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [artworkReady, mode, solid]);

  useEffect(() => {
    if (!laidOut || (!solid && !artworkReady) || signalled.current) return;
    signalled.current = true;
    markWelcomeReady();
  }, [laidOut, artworkReady, markWelcomeReady, solid]);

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

  const onLayout = ({ nativeEvent: { layout } }: { nativeEvent: { layout: { width: number; height: number } } }) => {
    if (layout.width <= 0 || layout.height <= 0) return;
    setLaidOut(true);
    if (Math.abs(layout.width - bounds.width) > 1 || Math.abs(layout.height - bounds.height) > 1) {
      setBounds({ width: layout.width, height: layout.height });
    }
  };

  if (solid) {
    /* X-STYLE WELCOME (redesign): brand row, big left headline, one existing
       door — Start, to signup, exactly where the artwork pill went. The
       splash gate is unchanged: readiness reports on layout, and the
       deliberate splash duration lives in the root layout, not here. */
    return (
      <View style={[styles.root, { backgroundColor: chrome.backgroundTop }]} onLayout={onLayout}>
        <StatusBar style="light" />
        <AuthBackground />
        <View style={[styles.welcome, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 24 }]}>
          <AuthBrand compact />
          <Text style={[styles.welcomeTitle, { color: chrome.textOnAuth }]} accessibilityRole="header">
            {"Say it\nanonymously."}
          </Text>
          <Text style={[styles.welcomeSub, { color: chrome.subtitleOnAuth }]}>
            Get your own Whisper link. Receive honest messages, share public whispers, and chat without the mask slipping.
          </Text>
          <View style={styles.welcomePoints}>
            {[
              "Anonymous by design — no real name needed",
              "Your link, your rules, your recovery key",
              "Chats that expire, whispers that travel",
            ].map(point => (
              <View key={point} style={styles.welcomePoint}>
                <LinearGradient colors={[...chrome.ctaColors]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={styles.welcomeDot} />
                <Text style={[styles.welcomePointText, { color: chrome.textOnAuth }]}>{point}</Text>
              </View>
            ))}
          </View>
          <View style={styles.welcomeSpacer} />
          <AuthButton
            label="Start"
            icon="arrow-forward"
            onPress={start}
            accessibilityLabel="Start"
            accessibilityHint="Open the account sign-up and login screen"
          />
          <Text style={[styles.welcomeFoot, { color: chrome.footnoteOnAuth }]}>whi-sper.me</Text>
        </View>
      </View>
    );
  }

  return (
    <View
      style={styles.root}
      onLayout={onLayout}
    >
      {/* The artwork is a dark photographic plate, so its own status-bar ink
          stays light — but the ground behind it follows the theme, and the
          emergency fallback below uses themed ink. */}
      <StatusBar style="light" />
      {mode === "artwork" ? (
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
            onError={() => setMode("emergency")}
          />
          {/* THE ROTATING WALL.
              The frame is SQUARE, exactly the annulus's box, and clipped — that
              is what makes the turn read as a circle rather than a rotating
              square. The previous implementation put the spinning square inside
              the *canvas* frame (a tall, non-square box), so the corners swept
              well outside the circular window and the cut edges showed: the
              "not fully aligned in the circle" the report describes. Sizing the
              frame to the annulus means the square's own edges never leave the
              circle they are clipped by, at any angle.

              One `transform` per frame on a texture that is already rasterised;
              no re-decode, no layout, no JS. */}
          <View pointerEvents="none" style={[styles.image, styles.orbitFrame, orbit, {
            borderRadius: orbit.width / 2,
          }]}>
            <Animated.View style={[styles.orbitTurn, orbitStyle]}>
              <Image
                source={ORBIT_ART}
                /* `fill`, not `contain`: the frame is squared to the annulus, and
                   the source is square, so both are 1:1 and nothing is stretched —
                   `contain` would have letterboxed the ring inside its own box. */
                contentFit="fill"
                allowDownscaling
                enforceEarlyResizing
                cachePolicy="memory-disk"
                transition={0}
                style={styles.fill}
                accessible={false}
                onDisplay={() => setOrbitDisplayed(true)}
                onError={() => setMode("emergency")}
              />
            </Animated.View>
          </View>
        </>
      ) : (
        <>
          <View
            pointerEvents="none"
            accessible
            accessibilityLabel={WELCOME_LABEL}
            style={[styles.emergencyCopy, { left: art.x, top: art.y + 1040 * scale, width: art.width }]}
          >
            <Text style={[styles.emergencyBrand, { fontSize: 94 * scale }]}>Whisper</Text>
            <Text style={[styles.emergencyTitle, { fontSize: 54 * scale, color: chrome.textOnAuth }]}>Welcome to Whisper</Text>
            <Text style={[styles.emergencyTagline, { fontSize: 30 * scale, lineHeight: 39 * scale, color: chrome.subtitleOnAuth }]}>{WELCOME_TAGLINE_COPY}</Text>
          </View>
          <LinearGradient
            pointerEvents="none"
            colors={[...WELCOME_BUTTON_RAMP]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={[styles.emergencyButton, button, { borderRadius: button.height / 2 }]}
          >
            {/* White on the brand ramp, in every theme: the ramp is saturated
                violet-to-blue, so it is the one surface that does not follow the
                palette's ink. The frame's own ink above does. */}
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
  /* `WELCOME_PAPER` is the artwork's own plate. When the artwork fails to
     decode, `emergency*` paints instead, so its ink must come from the live
     palette — a white title on a white room is the "invisible text" report. */
  root: { flex: 1, overflow: "hidden", backgroundColor: WELCOME_PAPER },
  /* The circular window the annulus turns inside. `overflow: hidden` plus a
     radius of half the width is what clips the rotating square to a disc. */
  orbitFrame: { overflow: "hidden" },
  /* Counter-sized to the frame so the square's corners always cover it. */
  orbitTurn: { width: "100%", height: "100%" },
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
  welcome: { flex: 1, paddingHorizontal: 24 },
  welcomeTitle: { fontSize: 42, lineHeight: 45, fontWeight: "800", letterSpacing: -1.5, marginTop: 12 },
  welcomeSub: { fontSize: 16, lineHeight: 25, marginTop: 16, maxWidth: 340 },
  welcomePoints: { gap: 14, marginTop: 32 },
  welcomePoint: { flexDirection: "row", alignItems: "center", gap: 12 },
  welcomeDot: { width: 9, height: 9, borderRadius: 5, overflow: "hidden" },
  welcomePointText: { flex: 1, fontSize: 15, fontWeight: "600", lineHeight: 21 },
  welcomeSpacer: { flex: 1, minHeight: 32 },
  welcomeFoot: { fontSize: 13, fontWeight: "600", textAlign: "center", marginTop: 18 },
});
