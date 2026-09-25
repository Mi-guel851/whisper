import { Image } from "expo-image";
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
import { FEED_PAGE_SIZE, fetchFeedPage } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { generatedAvatarUrl, useAnonName } from "@/lib/identity";
import { fetchProfile } from "@/lib/profile";
import { useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import type { FeedPost } from "@/lib/types";

import { CssBoxShadow, CssLinearGradient, InsetRim, useBoxSize } from "./cssPaint";
import { DrawerText, PressFeedback } from "./drawerPrimitives";
import {
  BORDER,
  COMPACT_MAX_WIDTH,
  DRAWER_SCRIM,
  EASE_OUT_QUINT,
  drawerTokens,
  snapBorder,
  type DrawerTokens,
} from "./drawerTokens";
import { FeedDiscovery } from "./FeedDiscovery";

/**
 * The feed's side drawer — a port of the web `components/feed/FeedDrawer.tsx`.
 *
 * Same panel, same order, same cards, icons and alignment: the identity row
 * and coin balance, "Today's question" (FeedDiscovery), the poll and creator
 * cards, the six destinations and the two quiet account rows. Every size,
 * colour and spacing comes from the web rules in globals.css (named beside
 * each style below), with the site's theme tokens from `drawerTokens.ts`.
 *
 * Motion is the site's too: the panel springs in from the left with
 * `spring.gentle` while the scrim fades over 260ms, drags left to dismiss
 * (with the same elastic, distance and velocity thresholds), and swaps the
 * spring for a 140ms tween when the OS asks for reduced motion.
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

/** `spring.gentle`, with Framer's rest thresholds for pixel values. */
const GENTLE = {
  stiffness: 220,
  damping: 30,
  mass: 1,
  restDisplacementThreshold: 0.5,
  restSpeedThreshold: 2,
  reduceMotion: ReduceMotion.Never,
};

/** Reduced motion: `{ duration: 0.14 }`, which Framer eases with `easeInOut`. */
const REDUCED_PANEL = { duration: 140, easing: Easing.bezier(0.42, 0, 0.58, 1), reduceMotion: ReduceMotion.Never };

/** `tween.base`: the scrim, in and out, reduced motion or not. */
const SCRIM_FADE = { duration: 260, easing: Easing.bezier(...EASE_OUT_QUINT), reduceMotion: ReduceMotion.Never };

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

/** The face inside the ring: 45px less the image's snapped 1.5px border on each side. */
const AVATAR_FACE = 45 - 2 * snapBorder(1.5);

/** `0 1px 6px color-mix(in srgb, var(--theme-accent-purple) 35%, transparent)`. */
const badgeGlow = (tokens: DrawerTokens) => [{ x: 0, y: 1, blur: 6, color: tokens.purple, opacity: 0.35 }];

export function FeedDrawer({
  visible,
  onClose,
  userId,
  question,
  spotlight,
  onAnswerQuestion,
}: {
  visible: boolean;
  onClose: () => void;
  userId: string | null;
  question: string;
  spotlight: FeedPost | null;
  onAnswerQuestion?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const t = drawerTokens();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const { showToast } = useToast();

  // `.feed-drawer { width: min(22rem, calc(100vw - 0.75rem)) }`, full width at ≤24rem.
  const compact = windowWidth <= COMPACT_MAX_WIDTH;
  const panelWidth = compact ? windowWidth : Math.min(352, windowWidth - 12);

  const [mounted, setMounted] = useState(visible);
  const mountedRef = useRef(mounted);
  mountedRef.current = mounted;
  const translateX = useSharedValue(-panelWidth);
  const scrim = useSharedValue(0);

  // The feed passes a fresh `onClose` on every render; route every close
  // through one stable function so the gesture and handlers are built once.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const requestClose = useCallback(() => onCloseRef.current(), []);

  const [handle, setHandle] = useState<string | null>(null);
  const [coins, setCoins] = useState<number | null>(null);
  const [creator, setCreator] = useState(false);
  const [surprising, setSurprising] = useState(false);
  const surprisingRef = useRef(false);
  const name = useAnonName(userId);

  const entered = useRef(false);
  const enter = useCallback(() => {
    entered.current = true;
    translateX.value = reducedMotion ? withTiming(0, REDUCED_PANEL) : withSpring(0, GENTLE);
    scrim.value = withTiming(1, SCRIM_FADE);
  }, [reducedMotion, scrim, translateX]);

  // The slide starts from the Modal's onShow, so no frame of it is spent
  // before the modal is on screen. Should a platform not report the show,
  // start anyway rather than leave the panel parked offscreen.
  useEffect(() => {
    if (!mounted || !visible) return;
    const fallback = setTimeout(() => {
      if (!entered.current) enter();
    }, 250);
    return () => clearTimeout(fallback);
  }, [mounted, visible, enter]);

  useEffect(() => {
    if (visible) {
      if (mountedRef.current) {
        // Reopened while still leaving: turn around from where it is.
        enter();
      } else {
        entered.current = false;
        translateX.value = -panelWidth;
        scrim.value = 0;
        setMounted(true); // `enter` runs from the Modal's onShow
      }
      return;
    }
    if (!mountedRef.current) return;
    const unmount = (finished?: boolean) => {
      "worklet";
      if (finished) runOnJS(setMounted)(false);
    };
    translateX.value = reducedMotion
      ? withTiming(-panelWidth, REDUCED_PANEL, unmount)
      : withSpring(-panelWidth, GENTLE, unmount);
    scrim.value = withTiming(0, SCRIM_FADE);
    // Only the open state drives this; width and motion settings are read as they are.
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
    onAnswerQuestion?.();
    requestAnimationFrame(() =>
      router.push({ pathname: "/create-whisper", params: { prompt: question, topic: "question" } }),
    );
  }, [onAnswerQuestion, question, requestClose]);

  const openSpotlight = useCallback(
    (post: FeedPost) => {
      vibrate("tap");
      requestClose();
      requestAnimationFrame(() => router.push({ pathname: "/whisper-detail", params: { postId: post.id } }));
    },
    [requestClose],
  );

  const startPoll = useCallback(() => {
    vibrate("select");
    requestClose();
    requestAnimationFrame(() => router.push({ pathname: "/create-whisper", params: { poll: "1" } }));
  }, [requestClose]);

  /**
   * The web closes the drawer first and lets the feed find the whisper; the
   * spinner only shows if the drawer is reopened before one turns up.
   */
  const surprise = useCallback(async () => {
    if (surprisingRef.current) return;
    vibrate("select");
    requestClose();
    surprisingRef.current = true;
    setSurprising(true);
    try {
      const page = await fetchFeedPage(
        { sort: "for_you", topic: null, search: "" },
        Math.floor(Math.random() * 4) * FEED_PAGE_SIZE,
      );
      const rows = page.rows.filter((row) => !row.parent_post_id);
      const pick = rows.length > 0 ? rows[Math.floor(Math.random() * rows.length)] : null;
      if (!pick) {
        showToast("Nothing to surprise you with yet.", { variant: "subtle" });
        return;
      }
      router.push({ pathname: "/whisper-detail", params: { postId: pick.id } });
    } catch {
      showToast("Couldn't find a whisper right now.", { variant: "error" });
    } finally {
      surprisingRef.current = false;
      setSurprising(false);
    }
  }, [requestClose, showToast]);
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
  const [panel, onPanelLayout] = useBoxSize();

  if (!mounted) return null;

  return (
    <Modal
      transparent
      visible
      animationType="none"
      presentationStyle="overFullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onShow={enter}
      onRequestClose={requestClose}
    >
      <GestureHandlerRootView style={styles.layer}>
        <Animated.View style={[styles.scrim, scrimStyle]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={requestClose} accessibilityLabel="Close menu" />
        </Animated.View>

        <GestureDetector gesture={pan}>
          <Animated.View
            accessibilityViewIsModal
            accessibilityLabel="Menu"
            onLayout={onPanelLayout}
            style={[styles.panel, { width: panelWidth }, panelStyle]}
            testID="panel"
          >
            {/* `box-shadow: var(--elev-5)` — only the strip past the right edge is ever on screen. */}
            {panel && !compact ? (
              <CssBoxShadow
                shadows={t.elev5}
                width={panel.width}
                height={panel.height}
                radius={0}
                clip={{ x: panel.width, y: 0, width: 320, height: panel.height }}
              />
            ) : null}
            <View style={[styles.surface, compact && compactStyles.surface]}>
              {/* `var(--elev-rim)` along the top edge */}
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
                    <DrawerAvatar userId={userId} tokens={t} />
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
                      <DrawerText style={styles.rowLabel} testID={`row${index}Label`}>
                        {row.label}
                      </DrawerText>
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
                      <DrawerText style={styles.quietLabel} testID={`foot${index}Label`}>
                        {row.label}
                      </DrawerText>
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

/**
 * `FeedAvatar` at 48: a 1.5px ring of the accent gradient (140deg), a 1.5px
 * gap in the card colour, and the user's generated face — the same DiceBear
 * style and seed the site picks for them.
 */
function DrawerAvatar({ userId, tokens }: { userId: string | null; tokens: DrawerTokens }) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.avatar} testID="avatar">
      {/* `box-shadow: var(--elev-1)` */}
      <CssBoxShadow shadows={tokens.elev1} width={48} height={48} radius={24} />
      <CssLinearGradient
        angle={140}
        radius={24}
        stops={[
          { offset: 0, color: tokens.accentFrom },
          { offset: 1, color: tokens.accentTo },
        ]}
      />
      <View style={styles.avatarGap}>
        <Image
          source={{ uri: generatedAvatarUrl(userId ?? "anonymous") }}
          style={styles.avatarFace}
          contentFit="cover"
          accessible={false}
        />
      </View>
    </View>
  );
}

/** `<OfficialBadge label="Creator" />`: gradient pill, BadgeCheck at stroke 2.6. */
function CreatorBadge({ tokens }: { tokens: DrawerTokens }) {
  const styles = useStyles(makeStyles);
  const [size, onLayout] = useBoxSize();
  return (
    <View style={styles.badge} onLayout={onLayout} testID="badge">
      {size ? (
        <CssBoxShadow shadows={badgeGlow(tokens)} width={size.width} height={size.height} radius={size.height / 2} />
      ) : null}
      <CssLinearGradient
        angle={135}
        radius="pill"
        stops={[
          { offset: 0, color: tokens.accentFrom },
          { offset: 1, color: tokens.accentTo },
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
        <DrawerText style={styles.actionTitle} testID={`${testID}Title`}>
          {title}
        </DrawerText>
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
    avatar: { width: 48, height: 48 },
    // The ring is the span's 1.5px padding (not snapped); the gap is the image's
    // 1.5px border in the card colour (snapped like any border).
    avatarGap: {
      position: "absolute",
      left: 1.5,
      top: 1.5,
      width: 45,
      height: 45,
      borderRadius: 22.5,
      backgroundColor: t.card,
      alignItems: "center",
      justifyContent: "center",
    },
    avatarFace: { width: AVATAR_FACE, height: AVATAR_FACE, borderRadius: AVATAR_FACE / 2 },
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

/** `@media (max-width: 24rem)`: the panel takes the full width and drops its border. */
const compactStyles = StyleSheet.create({
  surface: { borderRightWidth: 0 },
  actionCard: { minHeight: 46 },
});
