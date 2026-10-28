import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import { StatusBar } from "expo-status-bar";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, TouchableOpacity, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Defs, LinearGradient as SvgRamp, Stop, Text as SvgText } from "react-native-svg";

import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { ROUTES } from "@/constants/routes";
import { markOnboarded } from "@/lib/firstRun";
import { vibrate } from "@/lib/haptics";
import {
  WELCOME_ART,
  WELCOME_BLOOMS,
  WELCOME_BUTTON,
  WELCOME_BUTTON_RAMP,
  WELCOME_BUTTON_TYPE,
  WELCOME_HEADING,
  WELCOME_HEADING_INK,
  WELCOME_ICON,
  WELCOME_ICON_GLOW,
  WELCOME_ORBIT_DOTS,
  WELCOME_ORBIT_GUIDES,
  WELCOME_ORBIT_GUIDE_INK,
  WELCOME_ORBIT_RING,
  WELCOME_ORBIT_SEATS,
  WELCOME_ORBIT_TURN_MS,
  WELCOME_PAPER,
  WELCOME_TAGLINE,
  WELCOME_TAGLINE_COPY,
  WELCOME_TAGLINE_INK,
  WELCOME_WORDMARK,
  WELCOME_WORDMARK_RAMP,
  containArtwork,
  imageRegion,
} from "@/lib/splashLayout";
import { useWelcomeArtwork } from "@/lib/WelcomeArtworkReady";

/* The nine orbit ghosts: stickers the APK already ships for chat, reused as
 * the orbit's seats. expo-image decodes each at its DRAWN size (~0.3 MB) and
 * caches it — the photographic annulus they replace decoded ~9 MB at once. */
const GHOSTS = {
  happy: require("../../assets/stickers/whisp/happy.webp"),
  cool: require("../../assets/stickers/whisp/cool.webp"),
  love: require("../../assets/stickers/whisp/love.webp"),
  party: require("../../assets/stickers/whisp/party.webp"),
  joy: require("../../assets/stickers/whisp/joy.webp"),
  wow: require("../../assets/stickers/whisp/wow.webp"),
  huh: require("../../assets/stickers/whisp/huh.webp"),
  sleep: require("../../assets/stickers/whisp/sleep.webp"),
  thumbs: require("../../assets/stickers/whisp/thumbs.webp"),
} as const;

/**
 * THE WELCOME SCENE — DRAWN, NOT PICTURED.
 *
 * This screen used to stretch two photographic WebP layers over the panel:
 * `welcome-base.webp` (1576×3264 ≈ 19 MB decoded) with `welcome-orbit.webp`
 * (1576×1576 ≈ 9 MB decoded) rotating on top — ~28 MB of bitmap decode on the
 * first screen a 3 GB phone opens, which is where the launch stagger lived.
 * The composition is now built from the measurements in lib/splashLayout.ts
 * (row/column luminance profiles of the original comp): the wordmark is SVG
 * ink on a gradient ramp, the heading and tagline are real text, the Start
 * pill is a painted LinearGradient with its own label, the orbit is nine
 * ghost-sticker chips on sampled tints turning once per 64 s, and the corner
 * blooms are rotated roundings. Nothing here has a resolution, so nothing
 * upscales soft, nothing letterboxes, and first paint waits on no decoder.
 *
 * The readiness gate keeps its contract with the root splash: this route
 * reports ready once its scene is laid out — there is no decode left to wait
 * for — and `visible` still holds the orbit still until the splash is gone so
 * its first frame matches what the splash handed over.
 */
export default function Onboarding() {
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState({ width: window.width, height: window.height });
  const [laidOut, setLaidOut] = useState(false);
  const signalled = useRef(false);
  const navigating = useRef(false);
  const { reportReady: markWelcomeReady, visible } = useWelcomeArtwork();
  const reducedMotion = useReducedMotion();
  const angle = useSharedValue(0);

  useEffect(() => {
    if (reducedMotion || !visible) {
      cancelAnimation(angle);
      angle.value = 0;
      return;
    }
    angle.value = withRepeat(
      withTiming(360, { duration: WELCOME_ORBIT_TURN_MS, easing: Easing.linear }),
      -1,
      false
    );
    return () => cancelAnimation(angle);
  }, [angle, reducedMotion, visible]);

  const orbitStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${angle.value}deg` }] }));

  /* No decoded layer gates the handoff any more: the scene is vectors, text
     and downsampled stickers, so layout IS readiness. */
  useEffect(() => {
    if (!laidOut || !visible || signalled.current) return;
    signalled.current = true;
    markWelcomeReady();
  }, [laidOut, visible, markWelcomeReady]);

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

  const art = containArtwork(bounds.width, bounds.height, WELCOME_ART.width, WELCOME_ART.height);
  const s = art.scale;
  const at = (region: { x: number; y: number; width: number; height: number }) => imageRegion(art, region);
  const icon = at(WELCOME_ICON);
  const glow = at(WELCOME_ICON_GLOW);
  const button = at(WELCOME_BUTTON);
  const ring = {
    left: art.x + (WELCOME_ORBIT_RING.cx - WELCOME_ORBIT_RING.radius - WELCOME_ORBIT_RING.chip / 2) * s,
    top: art.y + (WELCOME_ORBIT_RING.cy - WELCOME_ORBIT_RING.radius - WELCOME_ORBIT_RING.chip / 2) * s,
    size: (WELCOME_ORBIT_RING.radius + WELCOME_ORBIT_RING.chip / 2) * 2 * s,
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

      {/* The corner blooms sit under everything: rotated roundings, not pics. */}
      {WELCOME_BLOOMS.map((bloom, index) => (
        <View
          key={index}
          pointerEvents="none"
          style={{
            position: "absolute",
            left: art.x + bloom.x * s,
            top: art.y + bloom.y * s,
            width: bloom.size * s,
            height: bloom.size * s,
            borderRadius: (bloom.size / 2) * s,
            backgroundColor: bloom.color,
            transform: [{ rotate: bloom.rotate }],
          }}
        />
      ))}

      {/* The people orbit: hairline guides stay still, seats and dots turn. */}
      <Svg
        pointerEvents="none"
        width={art.width}
        height={art.height}
        viewBox={`0 0 ${WELCOME_ART.width} ${WELCOME_ART.height}`}
        style={[styles.scene, { left: art.x, top: art.y }]}
      >
        {WELCOME_ORBIT_GUIDES.map((radius) => (
          <Circle
            key={radius}
            cx={WELCOME_ORBIT_RING.cx}
            cy={WELCOME_ORBIT_RING.cy}
            r={radius}
            stroke={WELCOME_ORBIT_GUIDE_INK}
            strokeWidth={2}
            fill="none"
          />
        ))}
        <Defs>
          <SvgRamp id="welcome-wordmark" x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0" stopColor={WELCOME_WORDMARK_RAMP[0]} />
            <Stop offset="1" stopColor={WELCOME_WORDMARK_RAMP[1]} />
          </SvgRamp>
        </Defs>
        <SvgText
          x={WELCOME_ART.width / 2}
          y={WELCOME_WORDMARK.baseline}
          textAnchor="middle"
          fontSize={WELCOME_WORDMARK.fontSize}
          fontWeight="800"
          fill="url(#welcome-wordmark)"
        >
          Whisper
        </SvgText>
      </Svg>

      <Animated.View pointerEvents="none" style={[styles.orbit, orbitStyle, { left: ring.left, top: ring.top, width: ring.size, height: ring.size }]}>
        {WELCOME_ORBIT_SEATS.map((seat) => {
          const rad = (seat.angle * Math.PI) / 180;
          const half = ring.size / 2;
          const radius = WELCOME_ORBIT_RING.radius * s;
          const chip = WELCOME_ORBIT_RING.chip * s;
          return (
            <View
              key={seat.angle}
              style={[
                styles.chip,
                {
                  left: half + radius * Math.cos(rad) - chip / 2,
                  top: half - radius * Math.sin(rad) - chip / 2,
                  width: chip,
                  height: chip,
                  borderRadius: WELCOME_ORBIT_RING.chipRadius * s,
                },
              ]}
            >
              <LinearGradient colors={[...seat.tint]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill}>
                <Image
                  source={GHOSTS[seat.ghost]}
                  contentFit="contain"
                  cachePolicy="memory-disk"
                  accessible={false}
                  style={styles.chipGhost}
                />
              </LinearGradient>
            </View>
          );
        })}
        {WELCOME_ORBIT_DOTS.map((dot) => {
          const rad = (dot.angle * Math.PI) / 180;
          const half = ring.size / 2;
          const radius = dot.radius * s;
          const size = dot.size * s;
          return (
            <View
              key={`${dot.angle}-${dot.color}`}
              style={[
                styles.dot,
                {
                  left: half + radius * Math.cos(rad) - size / 2,
                  top: half - radius * Math.sin(rad) - size / 2,
                  width: size,
                  height: size,
                  borderRadius: size / 2,
                  backgroundColor: dot.color,
                },
              ]}
            />
          );
        })}
      </Animated.View>

      {/* The icon tile: the app's own mark, downsampled to its drawn size. */}
      <View
        pointerEvents="none"
        style={[
          styles.glow,
          { left: glow.left, top: glow.top, width: glow.width, height: glow.height, borderRadius: glow.width / 2 },
        ]}
      />
      <Image
        source={require("../../assets/icon.png")}
        contentFit="contain"
        cachePolicy="memory-disk"
        style={[styles.icon, { left: icon.left, top: icon.top, width: icon.width, height: icon.height }]}
        accessible
        accessibilityLabel="Whisper. Welcome to Whisper. Stay Anonymous. Stay Connected, real people honest conversations, zero pressure. Whisper your thoughts discover people create connections."
      />

      {/* Heading and tagline: real text, so they follow the device's font. */}
      <Text
        pointerEvents="none"
        style={[
          styles.heading,
          {
            top: art.y + WELCOME_HEADING.y * s,
            fontSize: WELCOME_HEADING.fontSize * s,
            color: WELCOME_HEADING_INK,
          },
        ]}
      >
        Welcome to Whisper
      </Text>
      <Text
        pointerEvents="none"
        style={[
          styles.tagline,
          {
            left: art.x + WELCOME_TAGLINE.x * s,
            top: art.y + WELCOME_TAGLINE.y * s,
            width: WELCOME_TAGLINE.width * s,
            fontSize: WELCOME_TAGLINE.fontSize * s,
            lineHeight: WELCOME_TAGLINE.lineHeight * s,
            color: WELCOME_TAGLINE_INK,
          },
        ]}
      >
        {WELCOME_TAGLINE_COPY}
      </Text>

      {/* The Start pill, painted: same region the comp's button occupied, same
          opacity-only press feedback, same labels for the screen reader. */}
      <LinearGradient
        colors={[...WELCOME_BUTTON_RAMP]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={[
          styles.pill,
          { left: button.left, top: button.top, width: button.width, height: button.height, borderRadius: button.height / 2 },
        ]}
        pointerEvents="none"
      >
        <Text style={[styles.pillLabel, { fontSize: WELCOME_BUTTON_TYPE.fontSize * s }]}>Start</Text>
        <Ionicons name="chevron-forward" size={WELCOME_BUTTON_TYPE.chevron * s} color="#FFFFFF" />
      </LinearGradient>
      <TouchableOpacity
        activeOpacity={0.85}
        style={[styles.start, {
          left: button.left,
          top: button.top,
          width: button.width,
          height: button.height,
          borderRadius: button.height / 2,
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
  root: { flex: 1, overflow: "hidden", backgroundColor: WELCOME_PAPER },
  scene: { position: "absolute" },
  orbit: { position: "absolute" },
  chip: { position: "absolute", overflow: "hidden" },
  chipGhost: { flex: 1, margin: "12%" },
  dot: { position: "absolute" },
  glow: { position: "absolute", backgroundColor: "#EFECFD", opacity: 0.55 },
  icon: { position: "absolute" },
  heading: { position: "absolute", left: 0, right: 0, textAlign: "center", fontWeight: "800" },
  tagline: { position: "absolute", textAlign: "center" },
  pill: {
    position: "absolute",
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 6,
  },
  pillLabel: { color: "#FFFFFF", fontWeight: "800" },
  start: { position: "absolute", overflow: "hidden" },
});
