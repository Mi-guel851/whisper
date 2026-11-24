import { cancelAnimation } from "react-native-reanimated";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Animated, {
  Easing,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { hapticsEnabled, vibrate } from "@/lib/haptics";
import { isAnimatedEmojisEnabled } from "@/lib/animatedEmojiPreference";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import {
  SCREEN_EFFECT_COOLDOWN_MS,
  SCREEN_EFFECT_DURATION_MS,
  screenEffectParticles,
  shouldPlayScreenEffect,
  type ScreenEffectParticle,
  type ScreenEffectType,
} from "../../../shared/screenEffects";

/**
 * FULL-SCREEN SCREEN EFFECTS — one pooled overlay, driven entirely on the UI
 * thread.
 *
 * THE SHAPE OF IT
 *
 *  - **One shared clock.** Every particle of a burst reads a single Reanimated
 *    `SharedValue` that runs `0 → 1` once. Each particle's transform is computed
 *    from that value in a worklet, so the whole effect costs one animation and
 *    N `useAnimatedStyle` hooks — not N animations on the JS thread, and not one
 *    `requestAnimationFrame` anywhere in the app.
 *  - **One overlay, mounted once** (in the conversation screen) with
 *    `pointerEvents="none"`. Between effects it renders `null`: no layer above
 *    the list, no decoded glyphs, no GPU work when idle.
 *  - **Triggers never re-render the list.** `playScreenEffectForMessage` is a
 *    module function; the overlay subscribes to it. A realtime message arriving
 *    or a message being sent fires the effect without touching message state.
 *  - **History never fires.** `shouldPlayScreenEffect` requires `isNew`.
 *  - **Cooldown.** Two "congrats" in a second is one burst, not two, and rapid
 *    spam can never stack overlays.
 *  - **Reduced motion is a refusal, not a slower effect** — the same contract the
 *    bespoke emoji engine uses (`shared/animatedEmoji.ts`).
 *
 * The particle recipe itself lives in `shared/screenEffects.ts`, which is also
 * what the web overlay draws, so the two apps produce the same burst.
 */

type Subscriber = (effect: ScreenEffectType) => void;

const subscribers = new Set<Subscriber>();
let lastTriggeredAt = 0;

/**
 * Fire an effect for a message that has just arrived or been sent. Returns what,
 * if anything, it started.
 */
export function playScreenEffectForMessage(
  text: string | null | undefined,
  options: { isNew: boolean; reducedMotion?: boolean; now?: number } = { isNew: false },
): ScreenEffectType | null {
  const effect = shouldPlayScreenEffect(text, {
    isNew: options.isNew,
    enabled: isAnimatedEmojisEnabled(),
    reducedMotion: options.reducedMotion,
  });
  if (!effect) return null;

  const now = options.now ?? Date.now();
  if (now - lastTriggeredAt < SCREEN_EFFECT_COOLDOWN_MS) return null;
  lastTriggeredAt = now;

  for (const subscriber of subscribers) subscriber(effect);
  return effect;
}

/** For tests, and for a future "preview" control in settings. */
export function resetScreenEffectCooldown() {
  lastTriggeredAt = 0;
}

function Particle({
  particle,
  progress,
  width,
  height,
}: {
  particle: ScreenEffectParticle;
  progress: SharedValue<number>;
  width: number;
  height: number;
}) {
  const fromX = particle.x * width;
  const fromY = particle.y * height;
  const toX = fromX + particle.driftX * width;
  const toY = fromY + particle.driftY * height;
  const inAt = Math.max(0.001, particle.delay);
  const outAt = Math.min(1, Math.max(inAt + 0.05, inAt + particle.life * (1 - particle.delay)));
  const size = 34 * particle.scale;

  const style = useAnimatedStyle(() => {
    const p = progress.value;
    const x = interpolate(p, [inAt, outAt], [fromX, toX], "clamp");
    const y = interpolate(p, [inAt, outAt], [fromY, toY], "clamp");
    const rotate = interpolate(p, [inAt, outAt], [0, particle.rotate], "clamp");
    const scale = interpolate(p, [inAt, inAt + (outAt - inAt) * 0.15, outAt], [0.5, 1, 0.85], "clamp");
    const opacity = interpolate(p, [inAt, inAt + (outAt - inAt) * 0.12, outAt], [0, 1, 0], "clamp");
    return {
      opacity,
      transform: [{ translateX: x }, { translateY: y }, { rotate: `${rotate}deg` }, { scale }],
    };
  }, [fromX, fromY, toX, toY, inAt, outAt, particle.rotate]);

  return (
    <Animated.View style={[styles.particle, { width: size, height: size }, style]} pointerEvents="none">
      {/* The burst square is the clip. A shrink-wrapped glyph is wider than its
          advance on a high-density face and gets shaved. Keep the font inside. */}
      <Text
        allowFontScaling={false}
        style={{ width: size, height: size, fontSize: size * 0.7, lineHeight: size, textAlign: "center", textAlignVertical: "center", includeFontPadding: false }}
      >
        {particle.glyph}
      </Text>
    </Animated.View>
  );
}

export default function ScreenEffectOverlay() {
  const [burst, setBurst] = useState<{ type: ScreenEffectType; token: number } | null>(null);
  const progress = useSharedValue(0);
  const tokenRef = useRef(0);
  const { width, height } = useWindowDimensions();
  const reducedMotion = useReducedMotion();

  const clear = useCallback(() => setBurst(null), []);

  useEffect(() => {
    const subscriber: Subscriber = (type) => {
      tokenRef.current += 1;
      setBurst({ type, token: tokenRef.current });
    };
    subscribers.add(subscriber);
    return () => {
      subscribers.delete(subscriber);
    };
  }, []);

  useEffect(() => {
    if (!burst) return;
    /* One clock for the whole burst. `Easing.linear` because each particle
       applies its own arc inside its own window from this value. */
    progress.value = 0;
    progress.value = withTiming(
      1,
      { duration: SCREEN_EFFECT_DURATION_MS, easing: Easing.linear },
      (finished) => {
        if (finished) runOnJS(clear)();
      },
    );
  
return () => { cancelAnimation(progress); };
}, [burst, clear, progress]);

  if (!burst || reducedMotion) return null;

  const particles = screenEffectParticles(burst.type);

  return (
    <View style={styles.layer} pointerEvents="none" aria-hidden>
      {particles.map((particle) => (
        <Particle
          key={`${burst.token}-${particle.key}`}
          particle={particle}
          progress={progress}
          width={width}
          height={height}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  /* Above the chat list, below every sheet and popup. Transparent to touches:
     an effect must never eat a tap. */
  layer: { ...StyleSheet.absoluteFill, zIndex: 999, overflow: "hidden" },
  particle: { position: "absolute", left: 0, top: 0, alignItems: "center", justifyContent: "center" },
});
