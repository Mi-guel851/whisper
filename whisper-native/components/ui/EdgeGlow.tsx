import { useFocusEffect } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useMemo, useRef, useState } from "react";
import {
  Animated,
  AppState,
  Easing,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { BRAND_GRADIENT, GLASS, useStyles } from "@/lib/theme";
import { AUTH } from "./tokens";
import { useReducedMotion } from "./useReducedMotion";

/**
 * EDGE GLOW — the travelling rim light the auth cards wear.
 *
 * THE RIM, AND NOTHING ELSE. The effect's two halves were split apart:
 *
 *   - the **moving rim light** (this file) is kept — the user asked for it
 *     by name, and it is the house signature on the auth screens;
 *   - the **bloom** — the two dimmer, wider copies that spilled behind the
 *     card, plus every drop shadow — stays retired. No glow bloom, no card
 *     shadow, anywhere. A crisp 1px lit line travelling the perimeter is the
 *     whole effect now.
 *
 * HOW THE LIGHT MOVES. The web draws `.auth-card` with an animated
 * conic-gradient masked to a 1px ring. React Native has no conic gradient
 * and no mask-composite, so a **linear** gradient (cyan → purple →
 * transparent → cyan) is painted on a square as large as the card's diagonal
 * and **rotated continuously** inside a container clipped to the card's
 * rounded rect: a linear gradient swept in a circle reads as a conic one.
 * One transform on the UI thread (`useNativeDriver: true`) — no blur, no
 * per-frame layout, no re-renders.
 *
 * MANNERS
 *
 *   - **Reduced motion** parks the light at a fixed angle instead of removing
 *     it — a rim that vanishes reads as a broken border.
 *   - **Backgrounded app** stops the loop and resumes from the angle it
 *     stopped at: no frames rendered to nobody, no jump on return.
 *
 * USAGE — the glow wraps *outside* the glass card:
 *
 * ```tsx
 * <EdgeGlow>
 *   <GlassCard>{children}</GlassCard>
 * </EdgeGlow>
 * ```
 */

type EdgeGlowProps = {
  children: React.ReactNode;
  /** Opt in only on auth pages; ordinary app cards keep their static borders. */
  animated?: boolean;
  /** Corner radius of the card the light travels around. */
  radius?: number;
  /** How thick the travelling rim is. 1 reads as light; 3 reads as a border. */
  thickness?: number;
  /** Milliseconds for one full revolution. */
  duration?: number;
  /** Rim brightness, 0–1. Lower it when several lit cards share a screen. */
  intensity?: number;
  /** @deprecated The bloom copy of the rim is retired — accepted, ignored. */
  bloom?: boolean;
  /** Stops the sweep (still lit, just parked) — e.g. while a sheet is open. */
  active?: boolean;
  colors?: readonly [string, string, ...string[]];
  /** What keeps the sweep out of the card's interior. Defaults to the spec's
      near-opaque auth panel. */
  cardBackground?: string;
  style?: StyleProp<ViewStyle>;
  /** Applied to the panel the children sit in. */
  contentStyle?: StyleProp<ViewStyle>;
  testID?: string;
};

/** One rotating sweep, clipped to a rounded rect at `inset` from the card box. */
function Sweep({
  width,
  height,
  inset,
  radius,
  spin,
  colors,
  opacity,
}: {
  width: number;
  height: number;
  inset: number;
  radius: number;
  spin: Animated.Value;
  colors: readonly [string, string, ...string[]];
  opacity: number;
}) {
  const rotate = useMemo(
    () => spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }),
    [spin],
  );
  /* The square has to cover the box at every angle, so it is the diagonal. */
  const side = Math.ceil(Math.sqrt(width * width + height * height)) + 4;

  return (
    <View
      pointerEvents="none"
      style={{
        position: "absolute",
        top: inset,
        left: inset,
        right: inset,
        bottom: inset,
        borderRadius: radius,
        overflow: "hidden",
        opacity,
      }}
    >
      <Animated.View
        style={{
          position: "absolute",
          width: side,
          height: side,
          left: width / 2 - side / 2,
          top: height / 2 - side / 2,
          transform: [{ rotate }],
        }}
      >
        <LinearGradient
          colors={colors}
          locations={colors.map((_, index) => index / (colors.length - 1)) as [number, number, ...number[]]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

function AnimatedAuthEdgeGlow({
  children,
  radius = AUTH.radius,
  thickness = AUTH.glowThickness,
  duration = AUTH.glowDuration,
  /* A restrained travelling glint: a 1px rim should never read as a second
     bright border around every card. */
  intensity = 0.72,
  active = true,
  colors = [...BRAND_GRADIENT, "rgba(168,85,247,0)", BRAND_GRADIENT[0]],
  cardBackground,
  style,
  contentStyle,
  testID,
}: EdgeGlowProps) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const isDark = GLASS.tint === "dark";

  const backdrop = cardBackground ?? (isDark ? AUTH.rimBackdrop : "rgba(255,255,255,0.9)");
  const spin = useRef(new Animated.Value(0)).current;
  const [box, setBox] = useState({ width: 0, height: 0 });
  const resumeFrom = useRef(0);
  const running = active && !reduced;

  useFocusEffect(useCallback(() => {
    if (!running) {
      /* Parked, not hidden: the rim stays lit at a fixed angle. */
      resumeFrom.current = 0.12;
      spin.stopAnimation();
      spin.setValue(0.12);
      return;
    }

    let loop: Animated.CompositeAnimation | null = null;
    let tail: Animated.CompositeAnimation | null = null;
    let stopped = false;

    const park = () => {
      stopped = true;
      /* Remember the angle: `stopAnimation` hands back the value the native
         side last reported, which is where the light actually was. */
      spin.stopAnimation((value) => {
        const next = typeof value === "number" ? value : Number(value);
        if (Number.isFinite(next)) resumeFrom.current = Math.min(Math.max(next, 0), 1);
      });
      loop?.stop();
      loop = null;
      tail?.stop();
      tail = null;
    };

    const fullRevolutions = () => {
      loop = Animated.loop(
        Animated.timing(spin, {
          toValue: 1,
          duration,
          easing: Easing.linear,
          useNativeDriver: true,
          isInteraction: false,
        }),
      );
      loop.start();
    };

    const start = () => {
      park();
      stopped = false;
      const from = resumeFrom.current;
      spin.setValue(from);

      if (from <= 0.001) {
        fullRevolutions();
        return;
      }

      /* Mid-revolution: finish the arc that was in progress at the same
         angular speed, then hand over to the loop. */
      tail = Animated.timing(spin, {
        toValue: 1,
        duration: Math.max(120, duration * (1 - from)),
        easing: Easing.linear,
        useNativeDriver: true,
          isInteraction: false,
      });
      tail.start(({ finished }) => {
        tail = null;
        if (!finished || stopped) return;
        resumeFrom.current = 0;
        spin.setValue(0);
        fullRevolutions();
      });
    };

    if (AppState.currentState === "active") start();

    /* Nothing is on screen while the app is away — stop the loop and pick the
       sweep up where it left off. */
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") start();
      else park();
    });

    return () => {
      subscription.remove();
      park();
    };
  }, [duration, running, spin]));

  const onLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (Math.abs(width - box.width) > 0.5 || Math.abs(height - box.height) > 0.5) {
      setBox({ width, height });
    }
  };

  const measured = box.width > 1 && box.height > 1;
  const innerRadius = Math.max(0, radius - thickness);

  return (
    <View
      testID={testID}
      style={[styles.host, { borderRadius: radius, backgroundColor: backdrop }, style]}
    >
      {/* The rim: clipped to the card's shape, so the light can only travel
          the perimeter. No bloom copy, no shadow — the crisp line is all. */}
      <View style={[styles.frame, { borderRadius: radius }]} onLayout={onLayout}>
        {measured ? (
          <Sweep
            width={box.width}
            height={box.height}
            inset={0}
            radius={radius}
            spin={spin}
            colors={colors}
            opacity={intensity}
          />
        ) : null}

        {/* Keeps the sweep out of the card's interior while letting a faint
            trace through the glass — the same read as the site's 0.92-alpha
            inner panel over its masked rim. */}
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: thickness,
            left: thickness,
            right: thickness,
            bottom: thickness,
            borderRadius: innerRadius,
            backgroundColor: backdrop,
          }}
        />

        <View style={[styles.content, { borderRadius: innerRadius, margin: thickness }, contentStyle]}>
          {children}
        </View>
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    host: {
      /* No shadows — glow bloom and card shadows are retired app-wide. */
    },
    frame: {
      overflow: "hidden",
      zIndex: 1,
    },
    content: {
      /* The margin is the rim: whatever is left over is the card. */
      overflow: "hidden",
    },
  });


/** Only auth entry points explicitly opt in to a travelling rim. */
export function EdgeGlow(props: EdgeGlowProps) {
  return props.animated ? <AnimatedAuthEdgeGlow {...props} /> : <StaticEdgeGlow {...props} />;
}

function StaticEdgeGlow({
  children,
  radius = AUTH.radius,
  cardBackground,
  style,
  contentStyle,
  testID,
}: EdgeGlowProps) {
  const styles = useStyles(makeStaticStyles);
  const isDark = GLASS.tint === "dark";
  const backdrop = cardBackground ?? (isDark ? AUTH.rimBackdrop : "rgba(255,255,255,0.9)");
  const innerRadius = Math.max(0, radius - 1);

  return (
    <View
      testID={testID}
      style={[
        styles.host,
        {
          borderRadius: radius,
          backgroundColor: backdrop,
          borderWidth: 1,
          borderColor: GLASS.card.border,
        },
        style,
      ]}
    >
      <View style={[styles.content, { borderRadius: innerRadius }, contentStyle]}>
        {children}
      </View>
    </View>
  );
}


const makeStaticStyles = () =>
  StyleSheet.create({
    host: {
      overflow: "hidden",
    },
    content: {
      overflow: "hidden",
    },
  });

