import React, { memo, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";

import { LucideIcon } from "@/components/icons/Lucide";
import { shareExcerpt } from "@/lib/feed";
import { formatCount } from "@/lib/formatCount";
import { GRADIENT_COLORS, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

import { SkeletonBox } from "@/components/skeleton/primitives";

import { CssBoxShadow, CssLinearGradient, InsetRim, cssGradientLine, useBoxSize, useSvgId } from "./cssPaint";
import { DrawerText, PressFeedback } from "./drawerPrimitives";
import { BORDER, drawerTokens, type DrawerTokens } from "./drawerTokens";
import { FeedQuestionSparks } from "./FeedQuestionSparks";
import { BalancedText, ClampedText } from "./textLayout";

/**
 * "Today's question" — a port of the web `components/feed/FeedDiscovery.tsx`
 * as the drawer shows it (`.feed-drawer-discovery .feed-discovery`): the
 * question with its live dot and sparks, the two actions, and the Whisper of
 * the day. Geometry, type and colour follow globals.css line for line; the
 * comments name the rule each value comes from.
 */

type FeedDiscoveryProps = {
  /**
   * Whether the drawer is up. The card's clock is a per-frame callback; the
   * panel is always mounted, so without this gate the sparks and the live dot
   * ticked on the JS thread for the whole app lifetime — every frame of every
   * feed fling paid for a card nobody could see.
   */
  active: boolean;
  /**
   * Which open this is (the store's counter). The card no longer remounts
   * per open — a remount rebuilt the whole subtree mid-slide, which read as
   * the card blinking before it appeared. The cycle now only resets the
   * frame clock, so the sparks and the live dot start from zero on every
   * open exactly like the CSS animations they mirror.
   */
  openCycle: number;
  /**
   * The card is fetching/confirming its real-time data for THIS open: it
   * renders the skeleton until the feed republishes a fresh spotlight or
   * the drawer's short cap decides the cached card is the newest data.
   * Every other drawer block is static local content and never skeletons.
   */
  loading: boolean;
  question: string;
  spotlight: FeedPost | null;
  surprising: boolean;
  reducedMotion: boolean;
  /** The `max-width: 24rem` layout: actions stack full-width. */
  compact: boolean;
  onAnswerQuestion: () => void;
  onSurprise: () => void;
  onOpenSpotlight: (post: FeedPost) => void;
};

/* One quick turn on press — no spring. The bounce overshot the quarter turn
   and read as the whole pill rattling in the header. */
const DICE_TURN_MS = 170;

/** `--radius-3xl` (2rem) inside the card's border. */
const CARD_INNER_RADIUS = 32 - BORDER;

/** `--ease-soft`. */
const EASE_SOFT = Easing.bezierFn(0.65, 0, 0.35, 1);

/** `feedLivePulse`: 2.6s, a ring growing to 4px as it fades from 45%, then back. */
const PULSE_S = 2.6;

function FeedDiscoveryBase({
  active,
  openCycle,
  loading,
  question,
  spotlight,
  surprising,
  reducedMotion,
  compact,
  onAnswerQuestion,
  onSurprise,
  onOpenSpotlight,
}: FeedDiscoveryProps) {
  const styles = useStyles(makeStyles);
  const t = drawerTokens();

  // Seconds since the card appeared — the clock behind the sparks and the live
  // dot. CSS animations start when their element renders, and this card
  // renders when the drawer opens, so both start from zero on every open.
  const clock = useSharedValue(0);
  /* `timeSinceFirstFrame` is app-lifetime time; the CSS animations this card
     mirrors start when their element renders. Subtracting the base captured
     on the callback's first frame of each open gives the same zero, without
     the per-open remount that made the card blink. */
  const clockBase = useSharedValue<number | null>(null);
  const frames = useFrameCallback((frame) => {
    if (clockBase.value === null) clockBase.value = frame.timeSinceFirstFrame;
    clock.value = (frame.timeSinceFirstFrame - clockBase.value) / 1000;
  }, false);
  useEffect(() => {
    frames.setActive(active && !reducedMotion);
    return () => frames.setActive(false);
  }, [frames, reducedMotion, active]);
  useEffect(() => {
    clockBase.value = null;
    clock.value = 0;
  }, [openCycle, clockBase, clock]);

  const [card, onCardLayout] = useBoxSize();
  const heat = spotlight ? (spotlight.like_count ?? 0) + (spotlight.reply_count ?? 0) : 0;

  return (
    <View onLayout={onCardLayout}>
      {/* `box-shadow: var(--elev-2)` */}
      {card ? <CssBoxShadow shadows={t.elev2} width={card.width} height={card.height} radius={32} /> : null}
      <View style={[styles.card, compact && compactStyles.card]} testID="card">
        <DiscoveryWash tokens={t} />
        {/* `var(--elev-rim)`, inside the 1px border */}
        <InsetRim color={t.rim} radius={CARD_INNER_RADIUS} />

        <View style={styles.head} testID="cardHead">
          <DrawerText style={styles.eyebrow} testID="eyebrow">
            Today&apos;s question
          </DrawerText>
          <LiveDot color={t.pink} clock={clock} reducedMotion={reducedMotion} />
        </View>

        {loading ? (
          /* SKELETON-ON-OPEN (2026-10-27): the card's data — today's
             question and the live Whisper of the day — arrives from the
             feed's real-time stream. Instead of blinking from cache to
             fresh content mid-slide, the card shows this placeholder
             layout from its first frame and swaps once, when the data for
             this open has settled. The eyebrow and the live dot stay real:
             they are the card's identity, not its data. */
          <View testID="cardSkeleton" accessible accessibilityLabel="Loading today's question">
            <View style={styles.skelQuestion}>
              <SkeletonBox height={16} radius={8} width="100%" />
              <SkeletonBox height={16} radius={8} width="92%" />
              <SkeletonBox height={16} radius={8} width="64%" />
            </View>
            <View style={styles.skelActions}>
              <SkeletonBox height={40} radius={20} style={styles.skelAction} />
              <SkeletonBox height={40} radius={20} style={styles.skelAction} />
            </View>
            <SkeletonBox height={72} radius={16} width="100%" />
          </View>
        ) : (
        <>
        <BalancedText
          text={question}
          style={styles.question}
          containerStyle={styles.questionBox}
          maxWidthCh={30}
          testID="question"
        />

        <View style={[styles.actions, compact && compactStyles.actions]} testID="actions">
          <AnswerButton tokens={t} compact={compact} onPress={onAnswerQuestion} />
          <SurpriseButton
            tokens={t}
            compact={compact}
            surprising={surprising}
            reducedMotion={reducedMotion}
            onPress={onSurprise}
          />
        </View>

        {spotlight ? (
          <PressFeedback
            accessibilityRole="button"
            accessibilityLabel="Open the Whisper of the day"
            pressedScale={0.99}
            onPress={() => onOpenSpotlight(spotlight)}
            style={styles.spotlight}
            testID="spotlight"
          >
            <View style={styles.spotBadge} testID="spotBadge">
              <View testID="spotIcon">
                <LucideIcon name="crown" size={12} color={t.pink} />
              </View>
              <DrawerText style={styles.spotBadgeText}>Whisper of the day</DrawerText>
            </View>
            <ClampedText text={shareExcerpt(spotlight.body, 120)} style={styles.spotBody} lines={2} testID="spotBody" />
            {heat > 0 ? (
              <DrawerText style={styles.spotHeat} testID="spotHeat">
                {formatCount(heat)} reactions
              </DrawerText>
            ) : null}
          </PressFeedback>
        ) : null}
        </>
        )}

        {/* Positioned, so it paints over the in-flow content as on the web. */}
        <FeedQuestionSparks tokens={t} clock={clock} reducedMotion={reducedMotion} />
      </View>
    </View>
  );
}

export const FeedDiscovery = memo(FeedDiscoveryBase);

/**
 * The card's two washes over `--theme-card`, top layer first in CSS:
 * `radial-gradient(118% 132% at 100% 0%, purple 22%, transparent 62%)` and
 * `linear-gradient(152deg, pink 9%, transparent 58%)`, both sized to the
 * padding box.
 */
function DiscoveryWash({ tokens }: { tokens: DrawerTokens }) {
  const [size, onLayout] = useBoxSize();
  const id = useSvgId("wash");
  const w = size?.width ?? 0;
  const h = size?.height ?? 0;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill} onLayout={onLayout}>
      {size ? (
        <Svg width={w} height={h}>
          <Defs>
            <LinearGradient id={`${id}l`} gradientUnits="userSpaceOnUse" {...cssGradientLine(152, w, h)}>
              <Stop offset={0} stopColor={tokens.pink} stopOpacity={0.09} />
              <Stop offset={0.58} stopColor={tokens.pink} stopOpacity={0} />
            </LinearGradient>
            {/* A unit circle stretched to the CSS ellipse (118% × 132%) at the top-right corner. */}
            <RadialGradient
              id={`${id}r`}
              gradientUnits="userSpaceOnUse"
              cx={0}
              cy={0}
              fx={0}
              fy={0}
              r={1}
              gradientTransform={`translate(${w} 0) scale(${1.18 * w} ${1.32 * h})`}
            >
              <Stop offset={0} stopColor={tokens.purple} stopOpacity={0.22} />
              <Stop offset={0.62} stopColor={tokens.purple} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={w} height={h} rx={CARD_INNER_RADIUS} ry={CARD_INNER_RADIUS} fill={`url(#${id}l)`} />
          <Rect x={0} y={0} width={w} height={h} rx={CARD_INNER_RADIUS} ry={CARD_INNER_RADIUS} fill={`url(#${id}r)`} />
        </Svg>
      ) : null}
    </View>
  );
}

/** `.feed-discovery-live`: a 6px pink dot with the `feedLivePulse` ring. */
function LiveDot({
  color,
  clock,
  reducedMotion,
}: {
  color: string;
  clock: SharedValue<number>;
  reducedMotion: boolean;
}) {
  const ring = useAnimatedStyle(() => {
    if (reducedMotion) return { opacity: 0, transform: [{ scale: 1 }] };
    const phase = (clock.value % PULSE_S) / PULSE_S;
    const growing = phase < 0.5;
    const eased = EASE_SOFT(growing ? phase * 2 : phase * 2 - 1);
    const spread = growing ? 4 * eased : 4 * (1 - eased);
    return {
      opacity: growing ? 0.45 * (1 - eased) : 0.45 * eased,
      // The ring is a 14px disc: the 6px dot plus the 4px maximum spread.
      transform: [{ scale: (6 + 2 * spread) / 14 }],
    };
  }, [reducedMotion]);

  return (
    <View style={dotStyles.live} testID="live">
      <Animated.View style={[dotStyles.ring, { backgroundColor: color }, ring]} />
      <View style={[dotStyles.dot, { backgroundColor: color }]} />
    </View>
  );
}

function AnswerButton({ tokens, compact, onPress }: { tokens: DrawerTokens; compact: boolean; onPress: () => void }) {
  const styles = useStyles(makeStyles);
  return (
    <PressFeedback
      accessibilityRole="button"
      accessibilityLabel="Answer anonymously"
      pressedScale={0.96}
      onPress={onPress}
      style={[styles.pill, styles.answer, compact && compactStyles.pill]}
      testID="answer"
    >
      <CssLinearGradient
        angle={135}
        radius="pill"
        tileInset={BORDER}
        stops={[
          { offset: 0, color: GRADIENT_COLORS[0] },
          { offset: 0.5, color: GRADIENT_COLORS[1] },
          { offset: 1, color: GRADIENT_COLORS[1] },
        ]}
      />
      <View testID="answerIcon">
        <LucideIcon name="pen-line" size={14} color={tokens.contrast} />
      </View>
      <DrawerText style={styles.answerLabel} testID="answerLabel">
        Answer anonymously
      </DrawerText>
    </PressFeedback>
  );
}

/** `.feed-discovery-surprise { color: var(--theme-text-secondary) }` — glyph and label. */
function SurpriseButton({
  tokens,
  compact,
  surprising,
  reducedMotion,
  onPress,
}: {
  tokens: DrawerTokens;
  compact: boolean;
  surprising: boolean;
  reducedMotion: boolean;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  // One half-turn of the die while pressed, sprung back on release — the web
  // `whileTap={{ rotate: 180 }}` with `spring.bouncy`. Not a loop: a die that
  // keeps spinning reads as a loading state.
  const dice = useSharedValue(0);
  const diceStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${dice.value}deg` }] }));

  // Tailwind `animate-spin` on the loader: one turn per second, linear.
  const spin = useSharedValue(0);
  useEffect(() => {
    if (!surprising) return;
    spin.value = 0;
    spin.value = withRepeat(withTiming(360, { duration: 1000, easing: Easing.linear }), -1, false);
    return () => cancelAnimation(spin);
  }, [surprising, spin]);
  const spinStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value}deg` }] }));

  return (
    <PressFeedback
      accessibilityRole="button"
      accessibilityLabel="Show me a random whisper"
      accessibilityState={{ disabled: surprising, busy: surprising }}
      disabled={surprising}
      pressedScale={0.96}
      onPressIn={() => {
        if (!reducedMotion) dice.value = withTiming(180, { duration: DICE_TURN_MS, easing: Easing.out(Easing.quad) });
      }}
      onPressOut={() => {
        if (!reducedMotion) dice.value = withTiming(0, { duration: DICE_TURN_MS, easing: Easing.out(Easing.quad) });
      }}
      onPress={onPress}
      style={[styles.pill, styles.surprise, compact && compactStyles.pill, surprising && styles.disabled]}
      testID="surprise"
    >
      {surprising ? (
        <Animated.View style={spinStyle} testID="surpriseIcon">
          <LucideIcon name="loader-2" size={14} color={tokens.textSecondary} />
        </Animated.View>
      ) : (
        <Animated.View style={diceStyle} testID="surpriseIcon">
          <LucideIcon name="dices" size={14} color={tokens.textSecondary} />
        </Animated.View>
      )}
      <DrawerText style={styles.surpriseLabel} testID="surpriseLabel">
        Surprise me
      </DrawerText>
    </PressFeedback>
  );
}

/**
 * Every text node inherits the body's `line-height: 1.45` at 16px (23.2px)
 * unless its rule sets one, and React Native has no inheritance — so each
 * style states it. A different line height would move every baseline below.
 */
const BODY_LINE = 23.2;

const makeStyles = () => {
  const t = drawerTokens();
  return StyleSheet.create({
    // `.feed-discovery`: 2rem radius, a purple-tinted border, 1rem 1.0625rem 1.0625rem padding.
    card: {
      borderRadius: 32,
      borderWidth: BORDER,
      borderColor: t.discoveryBorder,
      backgroundColor: t.card,
      overflow: "hidden",
      paddingTop: 16,
      paddingHorizontal: 17,
      paddingBottom: 17,
    },
    // `.feed-discovery-head`
    head: { flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 8 },
    // `.feed-discovery-eyebrow`: 0.6875rem / 800, 0.09em tracking, uppercase.
    eyebrow: {
      fontSize: 11,
      lineHeight: BODY_LINE,
      fontWeight: "800",
      letterSpacing: 0.99,
      textTransform: "uppercase",
      color: t.purple,
    },
    // `.feed-discovery-question`: 1.0625rem / 1.32, 800, −0.015em, 30ch, balanced.
    question: {
      fontSize: 17,
      lineHeight: 22.44,
      fontWeight: "800",
      letterSpacing: -0.255,
      color: t.text,
    },
    questionBox: { marginBottom: 15 },
    /* The loading placeholder keeps the real content's vertical rhythm, so
       the swap when the data settles moves nothing below the card. */
    skelQuestion: { gap: 8, marginBottom: 15 },
    skelActions: { flexDirection: "row", gap: 8, marginBottom: 14 },
    skelAction: { flex: 1 },
    // `.feed-discovery-actions`: wrapping row, 0.5rem gap.
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    // `.feed-discovery-answer, .feed-discovery-surprise`: 0.5rem 0.875rem inside a 1px border.
    pill: {
      flexDirection: "row",
      alignItems: "center",
      gap: 7,
      borderRadius: 9999,
    },
    // The answer's border is transparent: folded into the padding, and painted
    // over by its own gradient (see AnswerButton).
    answer: { paddingVertical: 8 + BORDER, paddingHorizontal: 14 + BORDER },
    answerLabel: { fontSize: 13, lineHeight: BODY_LINE, fontWeight: "800", color: t.contrast },
    surprise: {
      paddingVertical: 8,
      paddingHorizontal: 14,
      borderWidth: BORDER,
      borderColor: t.hairline,
      backgroundColor: t.fill1,
    },
    surpriseLabel: { fontSize: 13, lineHeight: BODY_LINE, fontWeight: "800", color: t.textSecondary },
    disabled: { opacity: 0.6 },
    // `.feed-spotlight`
    spotlight: {
      marginTop: 15,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 24,
      borderWidth: BORDER,
      borderColor: t.hairline,
      backgroundColor: t.fill1,
    },
    // `.feed-spotlight-badge`: inline-flex, so it hugs its content.
    spotBadge: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 7 },
    spotBadgeText: {
      fontSize: 11,
      lineHeight: BODY_LINE,
      fontWeight: "800",
      letterSpacing: 0.66,
      textTransform: "uppercase",
      color: t.pink,
    },
    // `.feed-spotlight-body`: 0.8125rem / 1.45, two lines.
    spotBody: { fontSize: 13, lineHeight: 18.85, color: t.textSecondary },
    // `.feed-spotlight-heat`
    spotHeat: {
      marginTop: 7,
      fontSize: 11,
      lineHeight: BODY_LINE,
      fontWeight: "700",
      color: t.textMuted,
      fontVariant: ["tabular-nums"],
    },
  });
};

/** `@media (max-width: 24rem)`: tighter card padding, actions stacked full-width. */
const compactStyles = StyleSheet.create({
  card: { paddingHorizontal: 14 },
  actions: { flexDirection: "column" },
  // `width: 100%`, not a stretch: the actions still wrap, and a wrapped line is only as wide as its widest item.
  pill: { width: "100%", justifyContent: "center", minHeight: 44 },
});

const dotStyles = StyleSheet.create({
  live: { width: 6, height: 6 },
  ring: { position: "absolute", left: -4, top: -4, width: 14, height: 14, borderRadius: 7 },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
