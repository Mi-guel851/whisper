import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { Image } from "expo-image";
import Animated, {
  cancelAnimation,
  interpolate,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Circle, Ellipse, G, Line, Path, Rect } from "react-native-svg";
import {
  analyzeAnimatedEmoji,
  animatedEmojiController,
  particleTrajectory,
  resolveAnimatedEmojiPlayback,
  type EmojiEffectSpec,
  type EmojiKeyframe,
} from "../../../shared/animatedEmoji";
import { animatedEmojiReducedMotion, animatedEmojisEnabled } from "@/lib/animatedEmojiPreference";
import { ChatEmojiContext } from "./EmojiPulse";
import { NOTO_EMOJI_PLAY_MS, emojiOnlyRuns, notoEmojiGifUrl } from "../../../shared/notoEmoji";

/**
 * An animated emoji: the same glyph the thread already shows, driven by
 * per-emoji kinematics (squash-and-stretch, pivot, travel) plus an original
 * Whisper SVG particle layer that exists only for the length of the playback.
 *
 * WHY THIS EXISTS INSTEAD OF AN ANIMATION FILE
 * No Lottie JSON, no Rive `.riv`, no downloaded asset, no new native module.
 * `react-native-svg` is already in the app and every frame is a Reanimated
 * worklet, so the whole engine ships inside the JS bundle: 100% Expo OTA
 * (EAS Update) compatible, and a spec change is an update, not a store release.
 *
 * WHY IT IS BUILT FOR A RECYCLING LIST
 * FlatList recycles its cells, so playback has to be *reactive* rather than
 * imperative — "start on mount" would re-fire on every recycle and on every
 * realtime echo. Each row therefore reports its own visibility to one shared
 * controller, which keys playback by message id, refuses a replay unless the
 * row actually left the viewport, caps how many bursts run at once, and frees
 * its slot when the burst settles. Frames stay on the UI thread: no `setState`
 * per frame, nothing added to the transcript's render path.
 */

/** Harnesses may stub Reanimated without `createAnimatedComponent`/
 * `useAnimatedProps`. When either is missing the particle layer keeps its
 * resting frame instead of throwing, so previews still render the bubble. */
const AnimatedG =
  typeof Animated.createAnimatedComponent === "function" ? Animated.createAnimatedComponent(G) : G;
const canAnimateSvgProps = typeof useAnimatedProps === "function" && AnimatedG !== G;
const LAYER = 200;
const HALF = LAYER / 2;

/** Keyframe channels, pre-transposed so the worklet only interpolates. */
function channelsOf(keyframes: EmojiKeyframe[]) {
  return {
    offsets: keyframes.map((frame) => frame.offset),
    x: keyframes.map((frame) => frame.x),
    y: keyframes.map((frame) => frame.y),
    rotate: keyframes.map((frame) => frame.rotate),
    scaleX: keyframes.map((frame) => frame.scaleX),
    scaleY: keyframes.map((frame) => frame.scaleY),
  };
}

function Glyph({
  emoji,
  progress,
  keyframes,
  size,
  lineHeight,
  color,
}: {
  emoji: string;
  progress: SharedValue<number>;
  keyframes: EmojiKeyframe[];
  size: number;
  lineHeight: number;
  color?: string;
}) {
  const channels = useMemo(() => channelsOf(keyframes), [keyframes]);
  const style = useAnimatedStyle(() => {
    const p = progress.value;
    const { offsets, x, y, rotate, scaleX, scaleY } = channels;
    return {
      transform: [
        { translateX: interpolate(p, offsets, x, { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) },
        { translateY: interpolate(p, offsets, y, { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) },
        { rotate: `${interpolate(p, offsets, rotate, { extrapolateLeft: "clamp", extrapolateRight: "clamp" })}deg` },
        { scaleX: interpolate(p, offsets, scaleX, { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) },
        { scaleY: interpolate(p, offsets, scaleY, { extrapolateLeft: "clamp", extrapolateRight: "clamp" }) },
      ],
    };
  }, [channels]);
  return (
    <Animated.View style={[styles.glyph, style]} pointerEvents="none">
      {/* The payload itself, in a real <Text>: selectable, searchable, and
          read by screen readers exactly as sent. */}
      <Text style={[styles.text, { fontSize: size, lineHeight, color }]}>{emoji}</Text>
    </Animated.View>
  );
}

function Particle({
  effect,
  index,
  count,
  progress,
}: {
  effect: EmojiEffectSpec;
  index: number;
  count: number;
  progress: SharedValue<number>;
}) {
  const path = useMemo(() => particleTrajectory(effect, index, count), [effect, index, count]);
  const props = useAnimatedProps(() => {
    const p = progress.value;
    const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
    return {
      opacity: interpolate(p, [0, 0.2, 0.7, 1], [0, 1, 1, 0], clamp),
      transform: [
        { translateX: interpolate(p, [0, 0.25, 1], [0, path.midX, path.endX], clamp) },
        { translateY: interpolate(p, [0, 0.25, 1], [0, path.midY, path.endY], clamp) },
        { rotate: `${interpolate(p, [0, 0.25, 1], [0, path.spinDeg * 0.5, path.spinDeg], clamp)}deg` },
        { scale: interpolate(p, [0, 0.25, 1], [0.4, 1, 0.7], clamp) },
      ],
    };
  }, [path, progress]);
  return (
    <AnimatedG animatedProps={props}>
      <ParticleShape kind={effect.kind} size={effect.size} color={effect.color} />
    </AnimatedG>
  );
}

/** Original shapes drawn from the spec — no filters, because a blur filter is
 * the one thing that reliably costs a frame on a mid-range Android. */
function ParticleShape({ kind, size, color }: { kind: EmojiEffectSpec["kind"]; size: number; color: string }) {
  const s = size;
  switch (kind) {
    case "tear":
    case "sweat":
      return <Path d={`M0 ${-s} C ${s * 0.7} ${-s * 0.2} ${s * 0.7} ${s * 0.6} 0 ${s} C ${-s * 0.7} ${s * 0.6} ${-s * 0.7} ${-s * 0.2} 0 ${-s} Z`} fill={color} />;
    case "drop":
      return <Path d={`M0 ${-s} C ${s * 0.6} ${-s * 0.1} ${s * 0.6} ${s * 0.5} 0 ${s} C ${-s * 0.6} ${s * 0.5} ${-s * 0.6} ${-s * 0.1} 0 ${-s} Z`} fill={color} />;
    case "heart":
      return <Path d={`M0 ${s * 0.8} C ${-s * 1.4} ${-s * 0.1} ${-s * 0.6} ${-s * 1.1} 0 ${-s * 0.4} C ${s * 0.6} ${-s * 1.1} ${s * 1.4} ${-s * 0.1} 0 ${s * 0.8} Z`} fill={color} />;
    case "spark":
    case "star":
      return <Path d={`M0 ${-s} L ${s * 0.25} ${-s * 0.25} L ${s} 0 L ${s * 0.25} ${s * 0.25} L 0 ${s} L ${-s * 0.25} ${s * 0.25} L ${-s} 0 L ${-s * 0.25} ${-s * 0.25} Z`} fill={color} />;
    case "confetti":
      return <Rect x={-s / 2} y={-s / 4} width={s} height={s / 2} rx={1} fill={color} />;
    case "ring":
    case "halo":
      return <Circle cx={0} cy={0} r={s} fill="none" stroke={color} strokeWidth={2} />;
    case "steam":
    case "wisp":
      return <Ellipse cx={0} cy={0} rx={s * 0.6} ry={s} fill={color} opacity={0.75} />;
    case "z":
      /* A stroked path, not SVG <text>: the letter "Z" then scales and
         rotates with the layer instead of depending on a font being measured,
         and it is the identical geometry the web renderer draws. */
      return <Path d={`M${-s * 0.6} ${-s * 0.7} L ${s * 0.6} ${-s * 0.7} L ${-s * 0.6} ${s * 0.7} L ${s * 0.6} ${s * 0.7}`} fill="none" stroke={color} strokeWidth={s * 0.3} strokeLinecap="round" strokeLinejoin="round" />;
    case "clap":
    case "wave":
    case "line":
      return <Line x1={-s} y1={0} x2={s} y2={0} stroke={color} strokeWidth={2} strokeLinecap="round" />;
    case "bubble":
      return <Circle cx={0} cy={0} r={s * 0.7} fill="none" stroke={color} strokeWidth={1.5} />;
    case "crown":
      return <Path d={`M${-s} ${s * 0.6} L${-s} ${-s * 0.4} L${-s * 0.4} ${s * 0.1} L0 ${-s * 0.7} L${s * 0.4} ${s * 0.1} L${s} ${-s * 0.4} L${s} ${s * 0.6} Z`} fill={color} />;
    case "ember":
      return <Circle cx={0} cy={0} r={s * 0.55} fill={color} />;
    case "glow":
      return <Circle cx={0} cy={0} r={s} fill={color} opacity={0.35} />;
    default:
      return <Circle cx={0} cy={0} r={s * 0.5} fill={color} />;
  }
}

export default function AnimatedEmojiMessage({
  text,
  messageKey,
  glyphSize = 52,
  glyphLineHeight = 72,
  color,
  animate = true,
}: {
  /** The exact message payload. Read, never rewritten. */
  text: string | null;
  /** Stable row identity: the server id, or the client id while a send is
   * still being reconciled. Never sent, never persisted. */
  messageKey: string;
  /** Font metrics of the row this emoji sits in, so the bubble never resizes
   * when the engine takes over its rendering. */
  glyphSize?: number;
  glyphLineHeight?: number;
  color?: string;
  /** False for the presentational (menu preview) row: it must stay still. */
  animate?: boolean;
}) {
  const { visibility, active } = useContext(ChatEmojiContext);
  const reduced = useReducedMotion() || animatedEmojiReducedMotion();
  const analysis = useMemo(() => analyzeAnimatedEmoji(text), [text]);
  const spec = analysis.spec;
  const playable = animate && animatedEmojisEnabled() && analysis.kind !== "static" && spec !== null;
  const playback = useMemo(() => (spec ? resolveAnimatedEmojiPlayback(spec, reduced) : null), [spec, reduced]);

  /* THE ARTWORK LAYER — AND WHY IT NOW OWNS THE ANIMATION.
   *
   * It used to be drawn over the glyph, gated by the bespoke controller's
   * `plays` (three concurrent rows, a 12-second cooldown, and no spec at all for
   * most emoji). So on a phone the row usually showed only the bespoke keyframes
   * — ±1.5pt of travel and ±2° of rotation — which the user correctly called
   * "just shaking subtly".
   *
   * Now the artwork decides: any emoji-only message renders Noto's own clip
   * (😭 cries, 😂 laughs, 🥹 wells up), decoded by `expo-image` off the JS
   * thread straight from the disk cache. The Reanimated engine stays as the
   * offline fallback and keeps its pinned tests; it just stops being what you
   * see when the artwork has painted.
   */
  const runs = useMemo(() => emojiOnlyRuns(text), [text]);
  /* THE SWITCH IS THE ONLY GATE.
     `animatedEmojisEnabled()` already resolves "the OS asked for less motion"
     into its default, so re-checking the media query here was a second veto: a
     person who turned Animated Emojis ON still got no clip, only the engine's
     softened pulse. On, it plays. */
  const artworkWanted =
    animate && animatedEmojisEnabled() && runs.length > 0 &&
    runs.some((glyph) => notoEmojiGifUrl(glyph, 512));
  const artworkUrls = useMemo(
    () => (artworkWanted ? runs.map((glyph) => notoEmojiGifUrl(glyph, 512)) : []),
    [artworkWanted, runs],
  );
  const [artworkPlaying, setArtworkPlaying] = useState(false);
  /** Glyph indexes whose image has painted — those replace their character. */
  const [painted, setPainted] = useState<ReadonlySet<number>>(() => new Set<number>());
  /** Glyphs whose file 404'd: those keep their character and stay still. */
  const [missing, setMissing] = useState<ReadonlySet<string>>(() => new Set<string>());
  const artworkPainted = painted.size > 0;

  useEffect(() => {
    setPainted(new Set());
    setMissing(new Set());
  }, [text]);

  useEffect(() => {
    if (!artworkWanted || !active || missing.size === runs.length) return;
    setArtworkPlaying(true);
    /* One bounded window, then the row rests — the same ending Google's clips
       have. A timer that releases the decoder, not a frame loop. */
    const timer = setTimeout(() => setArtworkPlaying(false), NOTO_EMOJI_PLAY_MS);
    return () => clearTimeout(timer);
  }, [active, artworkUrls, artworkWanted, missing.size, runs.length]);

  const revealArtwork = (index: number) => {
    setPainted((current) => {
      if (current.has(index)) return current;
      const next = new Set(current);
      next.add(index);
      return next;
    });
  };
  const dropArtwork = (glyph: string) => {
    setMissing((current) => {
      if (current.has(glyph)) return current;
      const next = new Set(current);
      next.add(glyph);
      return next;
    });
  };

  useEffect(() => {
    /* Artwork painted: the glyph is hidden, so driving worklets behind it is
       pure heat. The harnesses never paint an image, so the engine keeps its
       pinned behaviour in tests and its real job when the network is down. */
    if (!playable || !playback || !playback.plays || !active || artworkPainted) return;
    let attempts = 0;
    let cancelled = false;
    /* One bounded retry: a burst that was refused because three other emojis
     * were already animating gets another chance when a slot frees, instead of
     * a second observer or a polling loop. */
    const claim = () => {
      if (cancelled || attempts > 2) return;
      attempts++;
      if (!animatedEmojiController.setVisible(messageKey, visibility.has(messageKey), 1)) {
        if (visibility.has(messageKey)) timerRef.current = setTimeout(claim, playback.durationMs + 120);
        return;
      }
      if (timerRef.current) clearTimeout(timerRef.current);
      progress.value = withTiming(1, { duration: playback.durationMs });
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        progress.value = 0;
        animatedEmojiController.finish(messageKey);
      }, playback.durationMs + 40);
    };
    const unsubscribe = visibility.subscribe(messageKey, () => {
      if (!visibility.has(messageKey)) {
        /* Offscreen: stop and hand the slot back. The row is still mounted
         * (FlatList keeps it), so this is also what marks the message as
         * "left the viewport" and lets a deliberate scroll-back replay it. */
        animatedEmojiController.setVisible(messageKey, false);
        if (timerRef.current) {
          clearTimeout(timerRef.current);
          timerRef.current = null;
        }
        cancelAnimation(progress);
        progress.value = 0;
        return;
      }
      claim();
    });
    claim();
    return () => {
      cancelled = true;
      unsubscribe();
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      cancelAnimation(progress);
      progress.value = 0;
      animatedEmojiController.release(messageKey);
    };
  }, [active, artworkPainted, messageKey, playback, playable, progress, visibility]);

  /* Backgrounded mid-burst: nothing keeps animating off-screen. */
  useEffect(() => {
    if (!playable) return;
    const sub = AppState.addEventListener("change", (state) => {
      if (state !== "active") animatedEmojiController.stopAll();
    });
    return () => sub.remove();
  }, [playable]);

  if ((!playable || !playback || !playback.plays) && !artworkWanted) {
    /* OFF MEANS STILL. This used to wrap the row in `EmojiPulse`, whose pop is a
       scale-and-rotate wiggle — so "animations off", or an emoji the engine
       declines, produced a shake and nothing else. That is the report this work
       started from: a still emoji is the honest off state. */
    return (
      <View style={styles.stage} pointerEvents="box-none">
        <Text
          style={[styles.text, { fontSize: glyphSize, lineHeight: glyphLineHeight, paddingHorizontal: 5, color }]}
        >
          {text}
        </Text>
      </View>
    );
  }

  const effects = canAnimateSvgProps && playback ? playback.effects : [];
  const glyphs = runs.length > 0 ? runs : analysis.emojis;
  const keyframes = playback?.keyframes ?? [];
  /* The window, not the paint count: requiring `painted.size < glyphs.length`
     un-hid every character the moment the last frame loaded, so the clip played
     underneath a glyph that covered it. */
  const playingArtwork = artworkPlaying && artworkWanted;
  return (
    <View style={styles.stage} pointerEvents="box-none">
      <View style={styles.glyphRow} pointerEvents="none">
        {glyphs.map((emoji, index) => {
          const source = playingArtwork && !missing.has(emoji) ? artworkUrls[index] ?? null : null;
          return (
            <View key={`${emoji}-${index}`} style={{ width: glyphSize, height: glyphLineHeight }}>
              {/* The character owns the box; the artwork is absolute inside it,
                  so painting, playing or failing moves nothing. */}
              {painted.has(index) && playingArtwork ? null : (
                <Glyph
                  emoji={emoji}
                  progress={progress}
                  keyframes={keyframes}
                  size={glyphSize}
                  lineHeight={glyphLineHeight}
                  color={color}
                />
              )}
              {source ? (
                <Image
                  source={{ uri: source }}
                  style={styles.artwork}
                  contentFit="contain"
                  cachePolicy="disk"
                  transition={80}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                  onLoad={() => revealArtwork(index)}
                  onError={() => dropArtwork(emoji)}
                />
              ) : null}
            </View>
          );
        })}
      </View>
      {effects.length > 0 ? (
        <View style={styles.layer} pointerEvents="none">
          <Svg width={LAYER} height={LAYER} viewBox={`${-HALF} ${-HALF} ${LAYER} ${LAYER}`}>
            {effects.flatMap((effect, effectIndex) =>
              Array.from({ length: effect.count }, (_, i) => (
                <Particle
                  key={`${effect.kind}-${effectIndex}-${i}`}
                  effect={effect}
                  index={i}
                  count={effect.count}
                  progress={progress}
                />
              )),
            )}
          </Svg>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  stage: { alignSelf: "flex-start", overflow: "visible", position: "relative" },
  /* Over the glyph, inside the stage it already sized — the layer cannot add a
     single pixel of layout. */
  /* Overscan: Noto's 512 canvas carries ~7% padding, so a 1:1 draw reads
     smaller than the character it replaced. */
  artwork: { position: "absolute", top: "-7%", left: "-7%", right: "-7%", bottom: "-7%", zIndex: 2 },
  glyphRow: { flexDirection: "row", alignItems: "center", overflow: "visible", paddingVertical: 2 },
  glyph: { overflow: "visible" },
  text: { overflow: "visible" },
  layer: {
    position: "absolute",
    left: "50%",
    top: "50%",
    width: LAYER,
    height: LAYER,
    marginLeft: -HALF,
    marginTop: -HALF,
    zIndex: -1,
    overflow: "visible",
  },
});
