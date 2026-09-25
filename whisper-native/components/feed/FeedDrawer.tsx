import { router } from "expo-router";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView, ScrollView } from "react-native-gesture-handler";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LucideIcon, type LucideName } from "@/components/icons/Lucide";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { WhisperCoinIcon } from "@/components/WhisperCoinIcon";
import { fetchWallet } from "@/lib/coins";
import { checkCreatorAccess } from "@/lib/creator";
import { fetchRandomPost } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { fetchProfile } from "@/lib/profile";
import { useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import type { FeedPost } from "@/lib/types";

import { CssLinearGradient, InsetRim } from "./cssPaint";
import { DrawerText, PressFeedback } from "./drawerPrimitives";
import {
  BORDER,
  COMPACT_MAX_WIDTH,
  DRAWER_SCRIM,
  EASE_OUT_QUINT,
  drawerTokens,
  type DrawerTokens,
} from "./drawerTokens";
import { GradientText } from "@/components/GradientText";
import { GRADIENT_COLORS } from "@/lib/theme";
import { FeedAvatar } from "./FeedAvatar";
import { FeedDiscovery } from "./FeedDiscovery";

/**
 * The feed's side drawer — a port of the web `components/feed/FeedDrawer.tsx`.
 *
 * The web's content and order remain: the identity row and coin balance,
 * "Today's question" (FeedDiscovery), poll and creator cards, six destinations
 * and two quiet account rows. Their non-interactive paint and spacing follow
 * globals.css via drawerTokens; native controls use matte blue→purple ink.
 *
 * Native-specific geometry/motion: a compact 232pt rail keeps a tappable scrim
 * visible even on a 320pt phone, and the 140ms slide begins on the opening tap
 * rather than waiting for the modal's onShow. Swipe-to-dismiss and reduced-motion
 * behaviour are retained; the web drawer's dimensions and styling stay intact.
 *
 * Deliberately absent, as on the web: a title, a close button, and the
 * compose button (the feed hides its own while the drawer is open).
 */

type Route = Parameters<typeof router.push>[0];

type NavRow = { label: string; icon: LucideName; route: Route };

/** The web `PRIMARY_ROWS` — Saved posts goes to `/saved`, the app's canonical route. */
const PRIMARY_ROWS: readonly NavRow[] = [
  { label: "Profile", icon: "user", route: "/profile" },
  { label: "Friends", icon: "users", route: "/friends" },
  { label: "Discover", icon: "compass", route: "/discover" },
  { label: "Saved posts", icon: "bookmark", route: "/saved" },
  { label: "Your stats", icon: "bar-chart-3", route: "/analytics" },
  { label: "Games", icon: "gamepad-2", route: "/games" },
];

/** The web `FOOTER_ROWS`: the quieter account group. */
const FOOTER_ROWS: readonly NavRow[] = [
  { label: "Whisper+", icon: "crown", route: "/premium" },
  { label: "Settings and privacy", icon: "settings", route: "/settings" },
];

/** `CREATOR_ROUTE` in the web lib/creator.ts. */
const CREATOR_ROUTE: Route = "/creator";

const ENTER = { duration: 140, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.Never };
const EXIT = { duration: 150, easing: Easing.in(Easing.quad), reduceMotion: ReduceMotion.Never };
const SCRIM_FADE = { duration: 150, easing: Easing.bezier(...EASE_OUT_QUINT), reduceMotion: ReduceMotion.Never };

// The compose FAB is hidden while the drawer is open; its old seat still sets
// the minimum visible scrim so a thumb can dismiss the drawer on small phones.
const FAB_RIGHT = 18;
const FAB_SIZE = 56;
const DRAWER_MAX_WIDTH = 232;
const DRAWER_EDGE_GAP = FAB_RIGHT + FAB_SIZE + 36;

/**
 * A drag released short of the threshold settles back the way Framer returns
 * an elastic drag to its constraint: `bounceStiffness: 200, bounceDamping: 40`.
 */
const SNAP_BACK = {
  stiffness: 200,
  damping: 40,
  mass: 1,
  restDisplacementThreshold: 1,
  restSpeedThreshold: 10,
  reduceMotion: ReduceMotion.Never,
};

/** `dragElastic={{ left: 0.35, right: 0 }}` and the `onDragEnd` thresholds. */
const DRAG_ELASTIC = 0.35;
const DISMISS_DISTANCE = 80;
const DISMISS_VELOCITY = 420;

/**
 * The creator badge sits `vertical-align: middle` in the name's line, which
 * puts its centre on the baseline plus half an x-height — a little below the
 * line's centre, where a flex row would put it.
 */
const BADGE_BASELINE_NUDGE = Platform.select({ ios: 1.5, default: 1.2 });

export function FeedDrawer({
  visible,
  onClose,
  userId,
  question,
  spotlight,
  onOpenPost,
}: {
  visible: boolean;
  onClose: () => void;
  userId: string | null;
  question: string;
  spotlight: FeedPost | null;
  /**
   * Whisper of the day and Surprise me hand their post here — the web's
   * `focusPost`, which scrolls the feed to it and marks it. Without one, the
   * post opens on its own screen.
   */
  onOpenPost?: (post: FeedPost) => void;
}) {
  const styles = useStyles(makeStyles);
  const t = drawerTokens();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const { showToast } = useToast();

  // Native-only rail: never cover the compose button's seat / dismissal strip.
  const panelWidth = Math.max(0, Math.min(DRAWER_MAX_WIDTH, windowWidth - DRAWER_EDGE_GAP));
  // The discovery CTA needs the web's stacked compact layout even on tablets:
  // this native rail never has the web panel's 384pt for two pills in one row.
  const compact = panelWidth <= COMPACT_MAX_WIDTH;

  const [mounted, setMounted] = useState(visible);
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const finishClose = useCallback(() => {
    // A queued close callback must not unmount a newly reopened modal.
    if (!visibleRef.current) setMounted(false);
  }, []);
  const translateX = useSharedValue(-panelWidth);
  const scrim = useSharedValue(0);

  // The feed passes a fresh `onClose` on every render; route every close
  // through one stable function so the gesture and handlers are built once.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const requestClose = useCallback(() => onCloseRef.current(), []);
  const onOpenPostRef = useRef(onOpenPost);
  onOpenPostRef.current = onOpenPost;
  /** The drawer closes as the feed moves to the post underneath it, as on the web. */
  const showPost = useCallback((post: FeedPost) => {
    const open = onOpenPostRef.current;
    if (open) open(post);
    else router.push({ pathname: "/whisper-detail", params: { postId: post.id } });
  }, []);

  const [handle, setHandle] = useState<string | null>(null);
  const [coins, setCoins] = useState<number | null>(null);
  const [creator, setCreator] = useState(false);
  const [surprising, setSurprising] = useState(false);
  const surprisingRef = useRef(false);
  /** Every post Surprise me has served while the feed is open — the web's `seenRandom`. */
  const seenRandom = useRef<string[]>([]);
  const name = useAnonName(userId);

  const enter = useCallback(() => {
    translateX.value = withTiming(0, ENTER);
    scrim.value = withTiming(1, SCRIM_FADE);
  }, [scrim, translateX]);

  useEffect(() => {
    if (visible) {
      if (!mountedRef.current) {
        translateX.value = -panelWidth;
        scrim.value = 0;
        setMounted(true);
      }
      // Kick off the slide on the tap (including reversal during a close).
      // Waiting for Modal.onShow made the UI feel unresponsive on slower phones.
      enter();
      return;
    }
    if (!mountedRef.current) return;
    const unmount = (finished?: boolean) => {
      "worklet";
      if (finished) runOnJS(finishClose)();
    };
    translateX.value = withTiming(-panelWidth, EXIT, unmount);
    scrim.value = withTiming(0, SCRIM_FADE);
    // The open state drives this; a mount-state change must not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (!visible || !userId) return;
    let alive = true;
    void fetchProfile(userId).then((row) => {
      if (alive) setHandle(row?.username || null);
    });
    void fetchWallet(userId).then((wallet) => {
      if (alive) setCoins(wallet?.balance ?? null);
    });
    void checkCreatorAccess().then((access) => {
      if (alive) setCreator(access.state === "yes");
    });
    return () => {
      alive = false;
    };
  }, [visible, userId]);

  /** Links: `vibrate(HAPTIC.tap)` and close, then go. */
  const go = useCallback(
    (route: Route) => {
      vibrate("tap");
      requestClose();
      requestAnimationFrame(() => router.push(route));
    },
    [requestClose],
  );

  const answer = useCallback(() => {
    vibrate("select");
    requestClose();
    requestAnimationFrame(() =>
      router.push({ pathname: "/create-whisper", params: { prompt: question, topic: "question" } }),
    );
  }, [question, requestClose]);

  const openSpotlight = useCallback(
    (post: FeedPost) => {
      vibrate("tap");
      requestClose();
      showPost(post);
    },
    [requestClose, showPost],
  );

  const startPoll = useCallback(() => {
    vibrate("select");
    requestClose();
    requestAnimationFrame(() => router.push({ pathname: "/create-whisper", params: { poll: "1" } }));
  }, [requestClose]);

  /**
   * The web's `surprise`: the drawer closes first and the whisper is found
   * behind it — the spinner only shows if the drawer is reopened before one
   * turns up. Picks with the web's `fetchRandomPost`, never serving the same
   * post twice until every one has been seen, then starting a second lap.
   */
  const surprise = useCallback(async () => {
    if (surprisingRef.current) return;
    vibrate("select");
    requestClose();
    surprisingRef.current = true;
    setSurprising(true);
    try {
      let row = await fetchRandomPost(seenRandom.current);
      // Seen everything: clearing the list is the difference between the button going dead and a second lap.
      if (!row && seenRandom.current.length) {
        seenRandom.current = [];
        row = await fetchRandomPost([]);
      }
      if (!row) {
        showToast("Nothing new to surprise you with yet.");
        return;
      }
      seenRandom.current = [...seenRandom.current, row.id];
      showPost(row);
    } finally {
      surprisingRef.current = false;
      setSurprising(false);
    }
  }, [requestClose, showPost, showToast]);
  const onSurprise = useCallback(() => void surprise(), [surprise]);

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!reducedMotion)
        .activeOffsetX([-10, 10])
        .failOffsetY([-10, 10])
        .onUpdate((event) => {
          // Only left of its resting place, at the elastic's 35%.
          translateX.value = Math.min(0, event.translationX) * DRAG_ELASTIC;
        })
        .onEnd((event) => {
          if (event.translationX < -DISMISS_DISTANCE || event.velocityX < -DISMISS_VELOCITY) {
            runOnJS(requestClose)();
          } else {
            translateX.value = withSpring(0, SNAP_BACK);
          }
        }),
    [reducedMotion, requestClose, translateX],
  );

  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.value }));
  const panelStyle = useAnimatedStyle(() => ({ transform: [{ translateX: translateX.value }] }));

  if (!mounted) return null;

  return (
    <Modal
      transparent
      visible
      animationType="none"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={requestClose}
    >
      <GestureHandlerRootView style={styles.layer}>
        {/* The web's scrim is a bare `div` a screen reader passes over; closing
            is Escape — VoiceOver's escape scrub below, and Android's Back or
            Escape key through `onRequestClose`. */}
        <Animated.View
          style={[styles.scrim, scrimStyle]}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={requestClose} accessible={false} />
        </Animated.View>

        <GestureDetector gesture={pan}>
          <Animated.View
            accessibilityViewIsModal
            accessibilityLabel="Menu"
            onAccessibilityEscape={requestClose}
            style={[styles.panel, { width: panelWidth }, panelStyle]}
            testID="panel"
          >
            <View style={styles.surface}>
              <InsetRim color={t.rim} radius={0} />
              <ScrollView
                style={styles.scroll}
                contentContainerStyle={{
                  paddingTop: insets.top + 18,
                  paddingBottom: insets.bottom + 24,
                  paddingLeft: Math.max(14, insets.left),
                  paddingRight: Math.max(14, insets.right),
                }}
                showsVerticalScrollIndicator={false}
              >
                <View style={styles.head} testID="head">
                  <PressFeedback
                    accessibilityRole="link"
                    accessibilityLabel="Open your profile"
                    pressedBackground={t.fill2}
                    onPress={() => go("/profile")}
                    style={styles.identity}
                    testID="identity"
                  >
                    <FeedAvatar userId={userId} size={48} tokens={t} testID="avatar" />
                    <View style={styles.names}>
                      <View style={styles.nameLine} testID="name">
                        <DrawerText style={styles.name} numberOfLines={1} testID="nameText">
                          {name}
                        </DrawerText>
                        {creator ? <CreatorBadge tokens={t} /> : null}
                      </View>
                      {handle ? (
                        <DrawerText style={styles.handle} numberOfLines={1} testID="handle">
                          @{handle}
                        </DrawerText>
                      ) : null}
                    </View>
                  </PressFeedback>

                  {/* Real numbers or nothing: the balance shows once it has loaded. */}
                  {coins !== null ? (
                    <PressFeedback
                      accessibilityRole="link"
                      accessibilityLabel={`${coins} Whisper ${coins === 1 ? "coin" : "coins"}, open Whisper+`}
                      pressedBackground={t.fill2}
                      onPress={() => go("/premium")}
                      style={styles.stats}
                      testID="stats"
                    >
                      <View testID="statsIcon">
                        <WhisperCoinIcon size={14} />
                      </View>
                      <DrawerText style={styles.statsValue} testID="statsValue">
                        {coins}
                      </DrawerText>
                      <DrawerText style={styles.statsLabel} testID="statsLabel">
                        {coins === 1 ? "coin" : "coins"}
                      </DrawerText>
                    </PressFeedback>
                  ) : null}
                </View>

                <View style={styles.discovery} testID="discovery">
                  <FeedDiscovery
                    question={question}
                    spotlight={spotlight}
                    surprising={surprising}
                    reducedMotion={reducedMotion}
                    compact={compact}
                    onAnswerQuestion={answer}
                    onSurprise={onSurprise}
                    onOpenSpotlight={openSpotlight}
                  />
                </View>

                <ActionCard
                  tokens={t}
                  compact={compact}
                  icon="bar-chart-3"
                  iconColor={t.purple}
                  title="Start a poll"
                  subtitle="Ask the feed to pick a side"
                  onPress={startPoll}
                  testID="poll"
                />

                {creator ? (
                  <ActionCard
                    tokens={t}
                    compact={compact}
                    icon="megaphone"
                    iconColor={t.accentFrom}
                    title="Create official post"
                    subtitle="Publish an announcement as Whisper"
                    onPress={() => go(CREATOR_ROUTE)}
                    testID="official"
                    link
                  />
                ) : null}

                <View style={styles.nav} testID="nav">
                  {PRIMARY_ROWS.map((row, index) => (
                    <PressFeedback
                      key={row.label}
                      accessibilityRole="link"
                      accessibilityLabel={row.label}
                      pressedBackground={t.fill2}
                      onPress={() => go(row.route)}
                      style={styles.row}
                      testID={`row${index}`}
                    >
                      <View testID={`row${index}Icon`}>
                        <LucideIcon name={row.icon} size={19} color={t.textSecondary} />
                      </View>
                      <GradientText style={styles.rowLabel} numberOfLines={1} allowFontScaling={false} testID={`row${index}Label`}>
                        {row.label}
                      </GradientText>
                    </PressFeedback>
                  ))}
                </View>

                {/* `margin-top: auto` in a block container is 0: the group follows the nav directly. */}
                <View style={[styles.nav, styles.footer]} testID="footer">
                  {FOOTER_ROWS.map((row, index) => (
                    <PressFeedback
                      key={row.label}
                      accessibilityRole="link"
                      accessibilityLabel={row.label}
                      pressedBackground={t.fill2}
                      onPress={() => go(row.route)}
                      style={[styles.row, styles.quietRow]}
                      testID={`foot${index}`}
                    >
                      <View testID={`foot${index}Icon`}>
                        <LucideIcon name={row.icon} size={18} color={t.textMuted} />
                      </View>
                      <GradientText style={styles.quietLabel} numberOfLines={1} allowFontScaling={false} testID={`foot${index}Label`}>
                        {row.label}
                      </GradientText>
                    </PressFeedback>
                  ))}
                </View>
              </ScrollView>
            </View>
          </Animated.View>
        </GestureDetector>
      </GestureHandlerRootView>
    </Modal>
  );
}

/** `<OfficialBadge label="Creator" />`: gradient pill, BadgeCheck at stroke 2.6. */
function CreatorBadge({ tokens }: { tokens: DrawerTokens }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.badge} testID="badge">
      <CssLinearGradient
        angle={135}
        radius="pill"
        stops={[
          { offset: 0, color: GRADIENT_COLORS[0] },
          { offset: 1, color: GRADIENT_COLORS[1] },
        ]}
      />
      {/* In a view, like every icon here, so it stacks above the gradient on every renderer. */}
      <View>
        <LucideIcon name="badge-check" size={12} color={tokens.contrast} strokeWidth={2.6} />
      </View>
      <DrawerText style={styles.badgeText}>Creator</DrawerText>
    </View>
  );
}

/** `.feed-drawer-poll` — the poll card, and the creator's official-post card. */
function ActionCard({
  tokens,
  compact,
  icon,
  iconColor,
  title,
  subtitle,
  onPress,
  testID,
  link = false,
}: {
  tokens: DrawerTokens;
  compact: boolean;
  icon: LucideName;
  iconColor: string;
  title: string;
  subtitle: string;
  onPress: () => void;
  testID: string;
  link?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <PressFeedback
      accessibilityRole={link ? "link" : "button"}
      accessibilityLabel={title}
      pressedScale={0.98}
      background={tokens.fill1}
      pressedBackground={tokens.fill2}
      onPress={onPress}
      style={[styles.actionCard, compact && compactStyles.actionCard]}
      testID={testID}
    >
      <View testID={`${testID}Icon`}>
        <LucideIcon name={icon} size={16} color={iconColor} />
      </View>
      <View style={styles.actionText} testID={`${testID}Text`}>
        <GradientText style={styles.actionTitle} allowFontScaling={false} testID={`${testID}Title`}>
          {title}
        </GradientText>
        <DrawerText style={styles.actionSubtitle} testID={`${testID}Sub`}>
          {subtitle}
        </DrawerText>
      </View>
    </PressFeedback>
  );
}

/**
 * Every text node inherits the body's `line-height: 1.45` at 16px (23.2px)
 * unless its rule sets one, and React Native has no inheritance — so each
 * style states it. A different line height would move every row below.
 */
const BODY_LINE = 23.2;

const makeStyles = () => {
  const t = drawerTokens();
  return StyleSheet.create({
    layer: { flex: 1 },
    // `.feed-drawer-scrim` under `[data-native]`.
    scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: DRAWER_SCRIM },
    panel: { position: "absolute", left: 0, top: 0, bottom: 0 },
    // `.feed-drawer`: the solid surface with a 1px strong border on the right.
    surface: {
      flex: 1,
      overflow: "hidden",
      backgroundColor: t.surface,
      borderRightWidth: BORDER,
      borderRightColor: t.borderStrong,
    },
    scroll: { flex: 1 },
    // `.feed-drawer-head`
    head: {
      alignItems: "flex-start",
      gap: 8,
      paddingBottom: 16,
      borderBottomWidth: BORDER,
      borderBottomColor: t.border,
    },
    // `.feed-drawer-identity`: the whole row is the profile link, bled 0.5rem past the column.
    identity: {
      alignSelf: "stretch",
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginHorizontal: -8,
      padding: 8,
      borderRadius: 24,
    },
    // `.feed-drawer-names`
    names: { flexShrink: 1, minWidth: 0, gap: 2 },
    nameLine: { flexDirection: "row", alignItems: "center", minWidth: 0 },
    // `.feed-drawer-name`: 1rem / 800, −0.01em.
    name: {
      flexShrink: 1,
      fontSize: 16,
      lineHeight: BODY_LINE,
      fontWeight: "800",
      letterSpacing: -0.16,
      color: t.text,
    },
    // `.official-badge` in `ml-1.5 inline-flex align-middle`.
    badge: {
      flexShrink: 0,
      flexDirection: "row",
      alignItems: "center",
      gap: 3.2,
      marginLeft: 6,
      paddingTop: 1.6,
      paddingBottom: 1.6,
      paddingLeft: 5.6,
      paddingRight: 7.2,
      borderRadius: 9999,
      transform: [{ translateY: BADGE_BASELINE_NUDGE }],
    },
    badgeText: {
      fontSize: 10,
      lineHeight: 12,
      fontWeight: "800",
      letterSpacing: 0.2,
      textTransform: "uppercase",
      color: t.contrast,
    },
    // `.feed-drawer-handle`
    handle: { fontSize: 13, lineHeight: BODY_LINE, fontWeight: "600", color: t.textMuted },
    // `.feed-drawer-stats`: an inline pill, bled 0.375rem left so the coin lines up with the avatar.
    stats: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginHorizontal: -6,
      paddingVertical: 5,
      paddingHorizontal: 8,
      borderRadius: 9999,
    },
    statsValue: {
      fontSize: 13,
      lineHeight: BODY_LINE,
      fontWeight: "800",
      color: t.text,
      fontVariant: ["tabular-nums"],
    },
    statsLabel: { fontSize: 13, lineHeight: BODY_LINE, fontWeight: "600", color: t.textMuted },
    // `.feed-drawer-discovery`
    discovery: { paddingTop: 16 },
    // `.feed-drawer-poll`
    actionCard: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      marginTop: 10,
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: 24,
      borderWidth: BORDER,
      borderColor: t.hairline,
    },
    actionText: { flexShrink: 1, minWidth: 0, gap: 1 },
    actionTitle: { fontSize: 14, lineHeight: BODY_LINE, fontWeight: "800", color: t.text },
    actionSubtitle: { fontSize: 12, lineHeight: BODY_LINE, fontWeight: "600", color: t.textMuted },
    // `.feed-drawer-nav`
    nav: {
      paddingTop: 12,
      marginTop: 12,
      borderTopWidth: BORDER,
      borderTopColor: t.border,
    },
    footer: { marginTop: 0 },
    // `.feed-drawer-row`: 2.875rem tall, bled 0.5rem either side.
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 15,
      minHeight: 46,
      marginHorizontal: -8,
      paddingHorizontal: 8,
      borderRadius: 20,
    },
    rowLabel: { fontSize: 15, lineHeight: BODY_LINE, fontWeight: "800", color: t.text },
    // `.feed-drawer-row.is-quiet`
    quietRow: { minHeight: 42 },
    quietLabel: { fontSize: 14, lineHeight: BODY_LINE, fontWeight: "700", color: t.textSecondary },
  });
};

/** On small native screens the narrow rail keeps compact actions tappable. */
const compactStyles = StyleSheet.create({
  actionCard: { minHeight: 46 },
});
