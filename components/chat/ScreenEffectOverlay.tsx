"use client";

import { useEffect, useRef, useState } from "react";

import { isAnimatedEmojisEnabled } from "@/lib/animatedEmojiPreference";
import {
  SCREEN_EFFECT_COOLDOWN_MS,
  SCREEN_EFFECT_DURATION_MS,
  screenEffectParticles,
  shouldPlayScreenEffect,
  type ScreenEffectType,
} from "@/shared/screenEffects";

/**
 * FULL-SCREEN SCREEN EFFECTS — one overlay, one clock, nothing on the JS thread.
 *
 * THE CONTRACT
 *
 *  - `playScreenEffectForMessage(text, { isNew })` is the only entry point. It is
 *    a module function, not a prop and not context, so a message arriving over
 *    realtime can fire an effect **without re-rendering the chat list**. The
 *    overlay subscribes; the transcript never hears about it.
 *  - Exactly one overlay is mounted (by the chat page). It is
 *    `pointer-events-none`, `aria-hidden`, and it renders nothing at all between
 *    effects: the particles are created on trigger and removed on finish, so an
 *    idle chat carries no composited layer, no decoded glyph set, no listeners.
 *  - Every particle animates `transform` and `opacity` only, through the Web
 *    Animations API — the browser keeps those on its own compositor thread.
 *    There is no `requestAnimationFrame` in this file and no React state per
 *    frame; the single `setState` is "an effect is playing" and the single
 *    `setState` after it is "it is over".
 *  - History never fires: `shouldPlayScreenEffect` requires `isNew`, so
 *    re-opening a conversation in the morning does not replay last night's
 *    "congrats".
 *  - A cooldown (`SCREEN_EFFECT_COOLDOWN_MS`) swallows spam: five hearts in two
 *    seconds is one gesture, not five overlays.
 */

type Subscriber = (effect: ScreenEffectType) => void;

const subscribers = new Set<Subscriber>();
let lastTriggeredAt = 0;

/**
 * Fire an effect for a message that has just arrived or been sent.
 *
 * Returns the effect it started (or `null`), which is useful in tests and in
 * telemetry; callers do not need it.
 */
export function playScreenEffectForMessage(
  text: string | null | undefined,
  options: { isNew: boolean; reducedMotion?: boolean; now?: number } = { isNew: false },
): ScreenEffectType | null {
  if (typeof window === "undefined") return null;
  const reduced = options.reducedMotion
    ?? (typeof window.matchMedia === "function"
      && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const effect = shouldPlayScreenEffect(text, {
    isNew: options.isNew,
    enabled: isAnimatedEmojisEnabled(),
    reducedMotion: reduced,
  });
  if (!effect) return null;

  const now = options.now ?? Date.now();
  if (now - lastTriggeredAt < SCREEN_EFFECT_COOLDOWN_MS) return null;
  lastTriggeredAt = now;

  for (const subscriber of subscribers) subscriber(effect);
  return effect;
}

/** For tests and for a future "preview this effect" control. */
export function resetScreenEffectCooldown() {
  lastTriggeredAt = 0;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined"
    && typeof window.matchMedia === "function"
    && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export default function ScreenEffectOverlay() {
  const [effect, setEffect] = useState<{ type: ScreenEffectType; token: number } | null>(null);
  const layerRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tokenRef = useRef(0);

  useEffect(() => {
    const subscriber: Subscriber = (type) => {
      /* Reduced motion can be switched on between the trigger and the paint. */
      if (prefersReducedMotion() || !isAnimatedEmojisEnabled()) return;
      tokenRef.current += 1;
      setEffect({ type, token: tokenRef.current });
    };
    subscribers.add(subscriber);
    return () => {
      subscribers.delete(subscriber);
    };
  }, []);

  useEffect(() => {
    if (!effect) return;
    const layer = layerRef.current;
    if (!layer) return;

    const width = window.innerWidth;
    const height = window.innerHeight;
    const particles = screenEffectParticles(effect.type);
    const animations: Animation[] = [];

    for (const particle of particles) {
      const node = document.createElement("span");
      node.textContent = particle.glyph;
      node.setAttribute("aria-hidden", "true");
      node.style.cssText = [
        "position:absolute",
        "left:0",
        "top:0",
        "will-change:transform,opacity",
        /* 34px, the same base the native burst draws at — `scale` then carries
           the per-particle size, so both platforms land on identical glyph
           sizes. A 1px base (an earlier slip) made the confetti invisible. */
        "font-size:34px",
        "line-height:1",
        "user-select:none",
        `transform:translate3d(${particle.x * width}px, ${particle.y * height}px, 0) scale(${particle.scale})`,
      ].join(";");
      layer.appendChild(node);
      if (typeof node.animate !== "function") {
        /* No WAAPI (very old engine): leave no half-placed glyph behind. */
        node.remove();
        continue;
      }

      const fromX = particle.x * width;
      const fromY = particle.y * height;
      animations.push(
        node.animate(
          [
            { transform: `translate3d(${fromX}px, ${fromY}px, 0) rotate(0deg) scale(${particle.scale * 0.5})`, opacity: 0 },
            { transform: `translate3d(${fromX}px, ${fromY}px, 0) rotate(${particle.rotate * 0.4}deg) scale(${particle.scale})`, opacity: 1, offset: 0.12 },
            {
              transform: `translate3d(${fromX + particle.driftX * width}px, ${fromY + particle.driftY * height}px, 0) rotate(${particle.rotate}deg) scale(${particle.scale * 0.85})`,
              opacity: 0,
              offset: 1,
            },
          ],
          {
            duration: SCREEN_EFFECT_DURATION_MS * particle.life,
            delay: SCREEN_EFFECT_DURATION_MS * particle.delay,
            easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
            fill: "forwards",
          },
        ),
      );
    }

    const finish = () => {
      layer.replaceChildren();
      setEffect((current) => (current && current.token === effect.token ? null : current));
    };
    timerRef.current = setTimeout(finish, SCREEN_EFFECT_DURATION_MS + 80);

    return () => {
      for (const animation of animations) animation.cancel();
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      layer.replaceChildren();
    };
  }, [effect]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  if (!effect) return null;

  return (
    <div
      ref={layerRef}
      className="screen-effect-layer pointer-events-none fixed inset-0 overflow-hidden"
      style={{ zIndex: 999, contain: "layout paint style" }}
      aria-hidden="true"
      data-screen-effect={effect.type}
    />
  );
}
