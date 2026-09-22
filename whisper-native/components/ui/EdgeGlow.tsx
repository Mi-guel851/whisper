import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Animated,
  AppState,
  Easing,
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { GLASS, useStyles } from "@/lib/theme";
import { AUTH, AUTH_SHADOW } from "./tokens";
import { useReducedMotion } from "./useReducedMotion";

/**
 * EDGE GLOW — the moving rim light every auth screen is wrapped in.
 *
 * THE WEB EFFECT, AND HOW IT TRANSLATES
 *
 * `globals.css` draws `.auth-card` with a `conic-gradient` whose angle is an
 * animated registered custom property (`@keyframes edgeSpin`), masked down to a
 * 1px ring, plus a second blurred copy behind it for bloom. React Native has no
 * conic gradient and no `mask-composite`, so the same read is built from what
 * the platform does have:
 *
 *   1. a **linear** gradient (cyan-400 → purple-500 → transparent → cyan-400)
 *      painted on a square as large as the card's diagonal;
 *   2. that square **rotated continuously** (`Animated.loop`, 4s, linear) inside
 *      a container clipped to the card's rounded rect. Because the square covers
 *      the card at every angle, the bright band of the gradient travels around
 *      the perimeter — a linear gradient swept in a circle reads as a conic one;
 *   3. a **backdrop panel** inset by the rim width, so the sweep shows at full
 *      strength in the 1.5px ring and only faintly through the card's own
 *      translucent glass — the same ratio the site's 0.92-alpha inner panel
 *      produces;
 *   4. two **bloom** copies of the sweep, wider and dimmer, drawn behind the
 *      card and deliberately not clipped, standing in for `filter: blur(16px)`.
 *
 * Built on React Native's own `Animated`, because the entire effect is one
 * transform: `useNativeDriver: true` keeps the rotation on the UI thread, so it
 * stays smooth while a signup request is in flight and costs no JS frames. Three
 * rotating layers is three native views — no blur, no per-frame layout, no
 * re-render.
 *
 * MANNERS
 *
 *   - **Reduced motion** parks the light at a fixed angle instead of removing
 *     it — the site's `prefers-reduced-motion` rule does exactly this, because a
 *     card that loses its rim looks broken next to the one on the web.
 *   - **Backgrounded app** stops the loop and resumes from the angle it stopped
 *     at: no frames rendered to nobody, and no jump on return.
 *
 * USAGE — the glow wraps *outside* the glass card, so it animates around the
 * glass container rather than inside it:
 *
 * ```tsx
 * <EdgeGlow>
 *   <GlassCard>{children}</GlassCard>
 * </EdgeGlow>
 * ```
 *
 * NOT THE OTHER `EdgeGlow`
 *
 * `components/profile/CoverBanner.tsx` exports a component by the same name: a
 * static two-pixel cyan→purple **seam** with a bloom under it, drawn along the
 * bottom edge of the profile's cover banner, whose comment says it was exported
 * "for the auth screens' header treatment". That intention is what this file
 * answers — a seam is a rule, and the brief's edge lighting moves around the
 * whole card. The two are unrelated in code and in what they draw, they live in
 * different modules, and the profile's is used only inside its own banner. The
 * seam would read better as `HeaderSeam`; renaming it belongs in a change that
 * touches the profile screen, not in this one.
 */

type EdgeGlowProps = {
  children: React.ReactNode;
  /** Corner radius of the card the light travels around. */
  radius?: number;
  /** How thick the travelling rim is. 1.5 reads as light; 3 reads as a border. */
  thickness?: number;
  /** Milliseconds for one full revolution. */
  duration?: number;
  /** Rim brightness, 0–1. Lower it when several lit cards share a screen. */
  intensity?: number;
  /** The soft halo behind the card — the site's blurred second copy. */
  bloom?: boolean;
  /** Stops the sweep (still lit, just parked) — e.g. while a sheet is open. */
  active?: boolean;
  colors?: readonly [string, string, ...string[]];
  /** What the light travels around, and what keeps it out of the card's
      interior. Defaults to the spec's `rgba(15,10,30,0.85)` in dark. */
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
  layer,
}: {
  width: number;
  height: number;
  inset: number;
  radius: number;
  spin: Animated.Value;
  colors: readonly [string, string, ...string[]];
  opacity: number;
  layer?: StyleProp<ViewStyle>;
}) {
  /* Every layer shares the one driving value; each needs its own interpolation
     node only because the sizes differ. */
  const rotate = useMemo(
    () => spin.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] }),
    [spin],
  );
  /* The square has to cover the box at every angle, so it is the diagonal. */
  const side = Math.ceil(Math.sqrt(width * width + height * height)) + 4;

  return (
    <View
      pointerEvents="none"
      style={[
        {
          position: "absolute",
          top: inset,
          left: inset,
          right: inset,
          bottom: inset,
          borderRadius: radius,
          overflow: "hidden",
          opacity,
        },
        layer,
      ]}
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
          locations={[...AUTH.glowLocations]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

export function EdgeGlow({
  children,
  radius = AUTH.radius,
  thickness = AUTH.glowThickness,
  duration = AUTH.glowDuration,
  /* A restrained travelling glint: the web's 1px rim should never read as a
     second bright border around every native card. */
  intensity = 0.72,
  bloom = true,
  active = true,
  colors = AUTH.glow,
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

  useEffect(() => {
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
      /* Remember the angle: `stopAnimation` hands back the value the native side
         last reported, which is where the light actually was. */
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

      /* Mid-revolution: finish the arc that was in progress at the same angular
         speed, then hand over to the loop. Looping the shortened timing instead
         would leave the light permanently faster after every app switch. */
      tail = Animated.timing(spin, {
        toValue: 1,
        duration: Math.max(120, duration * (1 - from)),
        easing: Easing.linear,
        useNativeDriver: true,
      });
      tail.start(({ finished }) => {
        tail = null;
        if (!finished || stopped) return;
        resumeFrom.current = 0;
        spin.setValue(0);
        fullRevolutions();
      });
    };

    start();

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
  }, [duration, running, spin]);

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
      style={[
        styles.host,
        { borderRadius: radius, backgroundColor: backdrop },
        isDark ? AUTH_SHADOW : styles.hostShadowLight,
        style,
      ]}
    >
      {/* Bloom — two dimmer, wider copies of the same sweep. Drawn first so the
          card sits on top of them, and outside the clipped frame so they spill. */}
      {bloom && measured ? (
        <>
          <Sweep
            layer={styles.bloom}
            width={box.width + 10}
            height={box.height + 10}
            inset={-5}
            radius={radius + 5}
            spin={spin}
            colors={colors}
            opacity={0.12 * intensity}
          />
          <Sweep
            layer={styles.bloom}
            width={box.width + 24}
            height={box.height + 24}
            inset={-12}
            radius={radius + 12}
            spin={spin}
            colors={colors}
            opacity={0.045 * intensity}
          />
        </>
      ) : null}

      {/* The rim itself: clipped to the card's shape, so the light can only
          travel the perimeter. */}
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
            trace through the glass, the way the site's inner panel does. */}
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

        <View
          style={[
            styles.content,
            { borderRadius: innerRadius, margin: thickness },
            contentStyle,
          ]}
        >
          {children}
        </View>
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    host: {
      /* No `overflow: hidden` here on purpose: the bloom has to spill, and an
         iOS shadow needs an unclipped layer to be drawn from. */
    },
    hostShadowLight:
      Platform.OS === "ios"
        ? {
            shadowColor: AUTH.violet,
            shadowOffset: { width: 0, height: 8 },
            shadowOpacity: 0.16,
            shadowRadius: 22,
          }
        : { elevation: 4 },
    frame: {
      overflow: "hidden",
      /* Above the bloom on both platforms, explicitly: paint order between an
         absolutely positioned sibling and an in-flow one is not something to
         leave to the renderer. */
      zIndex: 1,
    },
    bloom: {
      zIndex: 0,
    },
    content: {
      /* The margin is the rim: whatever is left over is the card. */
      overflow: "hidden",
    },
  });
