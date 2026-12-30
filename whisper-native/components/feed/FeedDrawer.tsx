import { router } from "expo-router";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BackHandler, Platform, StyleSheet, View, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { Gesture, GestureDetector, ScrollView } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LucideIcon, type LucideName } from "@/components/icons/Lucide";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { WhisperCoinIcon } from "@/components/WhisperCoinIcon";
import { checkCreatorAccessCached } from "@/lib/creator";
import { useSwipeBackBlock } from "@/lib/swipeBackGate";
import { dailyQuestionFor } from "@/lib/games";
import { peekCacheSync, writeCache } from "@/lib/offlineCache";
import { fetchRandomPost } from "@/lib/feed";
import {
  animateDrawer,
  beginDrawerDrag,
  cancelDrawerDrag,
  drawerMotionPhase,
  stopDrawerAnimation,
  subscribeDrawerMotion,
  drawerScrim,
  drawerSeated,
  drawerSlide,
  setDrawerPanelWidth,
  setDrawerReducedMotion,
} from "@/lib/feedDrawerMotion";
import { getFeedDrawerState } from "@/lib/feedDrawerStore";
import { scheduleUiWork } from "@/lib/uiWork";
import { prefetchRouteOnPressIn } from "@/lib/routePrefetch";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { ACCOUNT_FRESH_MS, accountSnapshotFor, hydrateAccount, useAccount } from "@/lib/account";
import { shouldRevalidate } from "@/lib/freshness";
import { COLORS, popupShadow, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import type { FeedPost } from "@/lib/types";

import { CssLinearGradient, InsetRim } from "./cssPaint";
import { DrawerText, PressFeedback } from "./drawerPrimitives";
import { BORDER, COMPACT_MAX_WIDTH, DRAWER_CORNER, DRAWER_SCRIM, drawerTokens, type DrawerTokens } from "./drawerTokens";
import { GRADIENT_COLORS } from "@/lib/theme";
import { FeedAvatar } from "./FeedAvatar";
import { FeedDiscovery } from "./FeedDiscovery";
import { FeedDrawerHeadSkeleton } from "@/components/skeleton/presets";

/**
 * The feed's side drawer — a port of the web `components/feed/FeedDrawer.tsx`.
 *
 * Content, order and paint are the web's: the identity row and coin balance,
 * "Today's question" (FeedDiscovery), the poll and creator cards, six
 * destinations and two quiet account rows, all sized from globals.css through
 * `drawerTokens`, all labels flat ink because the site's are flat
 * (`.feed-drawer-row { color: var(--theme-text) }`).
 *
 * Panel and veil travel on the UI thread. A swipe follows the finger directly
 * and settles from its current position; neither release nor cancellation
 * waits for a JS render. Navigation starts in parallel with the exit
 * (closeAndRun below); only content swaps wait for motion to end.
 *
 * A drawer is a thing you tap while the timeline is busy, so nothing may be
 * built in the frame after the tap: no `Modal` (a native window appearing costs
 * 50–150ms and is why this panel used to crawl out a third of the way), no
 * mount, no first layout, and no work that the travel has to wait for.
 * `OverlayLayer` hands the always-mounted layer to the tab shell, which is what
 * the web's `createPortal(…, document.body)` + `z-index: 60` are for.
 *
 * Deliberately absent, as on the web: a title, a close button, and the
 * compose button (the feed hides its own while the drawer is open).
 */

type Route = Parameters<typeof router.push>[0];

type NavRow = { label: string; icon: LucideName; route: Route };

/** The web `PRIMARY_ROWS` — Saved posts goes to `/saved`, the app's canonical route. */
const PRIMARY_ROWS: readonly NavRow[] = [
  { label: "Profile", icon: "user", route: "/(tabs)/profile" },
  { label: "Friends", icon: "users", route: "/friends" },
  { label: "Discover", icon: "compass", route: "/(tabs)/discover" },
  { label: "Saved posts", icon: "bookmark", route: "/saved" },
  { label: "Your stats", icon: "bar-chart-3", route: "/analytics" },
  { label: "Games", icon: "gamepad-2", route: "/games" },
];

/** The web `FOOTER_ROWS`: the quieter account group. */
const FOOTER_ROWS: readonly NavRow[] = [
  { label: "Whisper+", icon: "crown", route: "/coins" },
  { label: "Settings and privacy", icon: "settings", route: "/settings" },
];

/** `CREATOR_ROUTE` in the web lib/creator.ts. */
const CREATOR_ROUTE: Route = "/creator";

/**
 * `.feed-drawer { width: min(22rem, calc(100vw - 0.75rem)) }` — 352pt, with a
 * 12pt gutter that stays tappable on the smallest phone. The old native rail
 * capped itself at 232pt to dodge the compose button's seat; that was the
 * drawer looking like it had only come out "a quarter of the way", so the panel
 * is the site's width and the feed's own FAB steps aside for it, as it does on
 * the web.
 */
export const DRAWER_MAX_WIDTH = 352;
export const DRAWER_EDGE_GAP = 12;
/** Match the web drawer's release thresholds; native clamps at the panel edge. */
export const DRAWER_DISMISS_DISTANCE = 80;
export const DRAWER_DISMISS_VELOCITY = 420;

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
  openCycle,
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
  /**
   * Which open this is, from the store. Used as the spark card's key so its
   * clock restarts on every open — computed during the commit the tap already
   * causes, where it used to cost a second render of this whole panel.
   */
  openCycle: number;
}) {
  const styles = useStyles(makeStyles);
  const t = drawerTokens();
  const motionPhase = useSyncExternalStore(subscribeDrawerMotion, drawerMotionPhase, drawerMotionPhase);
  /* FRAME-ONE DRAWER: the daily question is a pure function of today's date
     and the spotlight lives in MMKV, so the panel's first frame is already
     the real card - no empty/stale blink while a host republishes. The
     store payload still wins the moment it carries anything newer. */
  const [cachedSpotlight] = useState(() => spotlight ?? peekCacheSync<FeedPost>("drawer:spotlight")?.data ?? null);
  const displayed = useRef({ owner: userId, question, spotlight: cachedSpotlight });
  if (displayed.current.owner !== userId || motionPhase === "closed" || motionPhase === "open") {
    displayed.current = { owner: userId, question, spotlight: spotlight ?? cachedSpotlight };
  }
  const effectiveQuestion = displayed.current.question || dailyQuestionFor();
  const effectiveSpotlight = displayed.current.spotlight;
  useEffect(() => {
    if (!spotlight) return;
    const task = scheduleUiWork(() => { void writeCache("drawer:spotlight", spotlight); });
    return () => task.cancel();
  }, [spotlight]);

  // Keep cached content laid out during travel; never swap a skeleton over it.
  const cardLoading = false;
  const settledOpen = visible && motionPhase === "open";
  const { width: windowWidth } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const { showToast } = useToast();

  // `.feed-drawer { width: min(22rem, calc(100vw − 0.75rem)) }`, exactly.
  const panelWidth = Math.max(0, Math.min(DRAWER_MAX_WIDTH, windowWidth - DRAWER_EDGE_GAP));
  // The discovery CTA needs the web's stacked compact layout even on tablets:
  // this native rail never has the web panel's 384pt for two pills in one row.
  const compact = panelWidth <= COMPACT_MAX_WIDTH;

  /* `slide` and `scrim` are NOT this component's state. They live in
     `lib/feedDrawerMotion.ts` so that the tap can retarget them from the store
     before React is told anything — the panel is already travelling while this
     subtree is still being diffed. All this component does is tell the module
     the two things only it knows: the panel's width, and the OS's motion
     preference. */
  /** The slide position where this gesture began. */
  const dragStart = useSharedValue(0);

  // Rotating or resizing a window while the drawer is shut must not leave the
  // resting place set for the old geometry — that is how a drawer opens
  // showing a stub of itself. (The module re-seats instantly while shut, and
  // leaves a drawer that is already on screen alone.)
  /* Layout effect, deliberately: the shut position must be set BEFORE the
     first paint, not after it, or the cold start's first frame shows the
     panel open. The seated gate in the motion module covers the frames even
     earlier than this commit. */
  useLayoutEffect(() => {
    setDrawerPanelWidth(panelWidth);
  }, [panelWidth]);

  useEffect(() => {
    setDrawerReducedMotion(reducedMotion);
  }, [reducedMotion]);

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

  /* IDENTITY IS ALREADY KNOWN.
   *
   * The account store hydrates the profile, verification and balance from the
   * same cache every other screen reads, so opening the drawer paints the real
   * handle, badge and balance in the first commit. There is no
   * `setVerified(false)` warm-up any more — that reset was the "badge appears
   * a second later" flash. Unknown is `null`: no badge, no invented name. */
  const account = useAccount(userId);
  const handle = account.profile?.username ?? null;
  const coins = account.balance;
  const verified = account.verified === true;
  const [creator, setCreator] = useState(false);
  const [surprising, setSurprising] = useState(false);
  const surprisingRef = useRef(false);
  /** Every post Surprise me has served while the feed is open — the web's `seenRandom`. */
  const seenRandom = useRef<string[]>([]);
  const name = useAnonName(userId);
  /* NOTHING BLANK, NOTHING ZERO: before the account store has ANY answer
     (no cache on a first-ever open, request still in flight), the panel paints
     the drawer skeleton instead of empty rows and invented zeros. */
  const identityReady = Boolean(handle || name) || coins !== null;

  // Mounted (displayed) until the UI-thread exit completes, but the hit
  // shield drops with `visible`: during the slide-out, touches belong to
  // the destination the tap just pushed, not the departing panel.
  const engaged = visible || motionPhase !== "closed";
  /* PARALLEL EXIT + PUSH. Navigation used to queue behind the exit spring
     (scheduleUiWork, which the drawer motion pauses until the panel seats
     shut): every drawer tap sat still for the full slide-out — an
     estimated 200-400ms — before the route push even started. Now the
     close and the task start in the same turn: the panel slides out over
     the incoming screen's own transition, and the layer stops intercepting
     touches the moment it starts closing (see the layer below), so the
     destination is live under the departing panel. The exit itself is
     unchanged — same spring, same slide.
     Double-push safety: one navigation per open cycle. The panel's rows
     already stop receiving touches when `visible` flips, and this guard
     covers the frame before that commit and any double-tap that lands
     inside it. Gesture/back safety is unchanged: the pan recogniser and
     the BackHandler are gated on `visible`, so during the exit a swipe
     or Back belongs to the destination screen, not the departing panel. */
  const navigatedCycle = useRef(-1);
  const closeAndRun = useCallback((task: () => void) => {
    const state = getFeedDrawerState();
    if (!state.visible || navigatedCycle.current === state.openCount) return;
    navigatedCycle.current = state.openCount;
    requestClose();
    task();
  }, [requestClose]);

  /* Press-in prefetch: the shell (and friends/wallet data) starts loading
     when the finger lands, so the push on release animates a mounted
     screen. Tab destinations are already mounted — nothing to warm. */
  const pressIn = useCallback((route: Route) => {
    if (typeof route === "string" && route.startsWith("/(tabs)/")) return;
    prefetchRouteOnPressIn(route as string, userId);
  }, [userId]);

  /* While the drawer owns the screen, an edge swipe must not pop the
     screen underneath it (lib/swipeBackGate.ts). */
  useSwipeBackBlock(visible);

  /** Android's Back closes the panel, the way Escape does on the web. */
  useEffect(() => {
    if (!visible) return undefined;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      requestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, requestClose]);

  /*
   * The card's sparks and live dot run off a shared clock that starts with the
   * card (`feed-spark-pop` restarts whenever the drawer re-renders the panel on
   * the web), so the card is keyed per open. That key now comes from the store's
   * `openCount` — the same restart, in the commit the tap already causes. A
   * counter kept in local state and bumped from an effect used to add a second
   * full render of this panel to the tap's frame: pure cost on the one frame
   * the user is waiting on, since no pixel of it was visible until the panel
   * had already arrived.
   */

  /* IDENTITY AND BALANCE ARE RE-READ AT EVERY OPEN. The account store is
     a cached snapshot with no realtime channel of its own; without this,
     the drawer showed whatever the cache held when it was first warmed —
     the "Anonymous user" / stale-balance open. Forcing a hydrate as the
     panel opens makes the identity row and coin count current, and the
     store subscription paints the answer the moment it lands. */
  const [gathering, setGathering] = useState(false);
  /* The head's placeholder gate: no answer yet, or a first-ever open still
     gathering. Nothing else in the panel is gated on the network (task 34). */
  const identityBlank = !identityReady || gathering;
  useEffect(() => {
    if (!settledOpen || !userId) {
      /* A first-open fetch INTERRUPTED by a quick dismissal used to strand
         this flag at true: the cleanup cancelled the resolve, and the next
         open — which by then had a cached answer — took the hasAnswer branch
         below and never cleared it. Every later open then showed a skeleton
         over an account the store already held: the "opens partially,
         flashes, no stable drawer" report. Same-value sets bail out, so this
         costs no render. */
      setGathering((was) => (was ? false : was));
      return;
    }
    /* SKELETON ONLY WHEN NECESSARY (user directive, task 28 — this reverses
       the earlier "skeleton on EVERY open" contract for the drawer): the
       account store already caches identity, badge and balance, so a panel
       that has an answer paints it on the FIRST frame of the open. The
       skeleton is reserved for the genuinely-blank case — the first open of
       a session with nothing cached — and stale cached answers reconcile in
       the background while the real (slightly old) values stay on screen.
       Never a skeleton over content the store already has. */
    let cancelled = false;
    const snapshot = accountSnapshotFor(userId);
    const hasAnswer =
      snapshot.profile !== null || snapshot.balance !== null || snapshot.verified !== null;
    if (hasAnswer) {
      /* Clears a stranded flag from an interrupted cold open (above). */
      setGathering((was) => (was ? false : was));
      const stale = shouldRevalidate(snapshot.syncedAt, ACCOUNT_FRESH_MS);
      void hydrateAccount(userId, { force: stale }).catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }
    setGathering(true);
    // Only a genuinely empty head waits. No artificial minimum or unowned timers.
    const cap = setTimeout(() => { if (!cancelled) setGathering(false); }, 4000);
    void hydrateAccount(userId, { force: true }).catch(() => undefined).finally(() => {
      clearTimeout(cap); if (!cancelled) setGathering(false);
    });
    return () => { cancelled = true; clearTimeout(cap); };
  }, [settledOpen, userId]);

  useEffect(() => {
    if (!settledOpen || !userId) return undefined;
    let alive = true;
    /* NOTHING LANDS WHILE THE PANEL IS STILL TRAVELLING. */
    /* The creator badge is the one value the account store does not own: it is
       an entitlement read, not identity. It is cached per session too, so this
       is a no-op on every open after the first. It still lands after the panel
       has arrived — a badge appearing must never re-render the whole drawer
       mid-slide. */
    const task = scheduleUiWork(() => {
      void checkCreatorAccessCached(userId).then((access) => {
        if (alive) setCreator(access.state === "yes");
      });
    });

    return () => {
      alive = false;
      task.cancel();
    };
  }, [settledOpen, userId]);

  /** Navigation starts with the exit, not after it (see closeAndRun). */
  const go = useCallback((route: Route) => {
    vibrate("tap"); closeAndRun(() => {
      const tabDestination = typeof route === "string" && route.startsWith("/(tabs)/");
      if (tabDestination) router.navigate(route); else router.push(route);
    });
  }, [closeAndRun]);
  const answer = useCallback(() => {
    vibrate("select"); closeAndRun(() => router.push({ pathname: "/create-whisper", params: { prompt: effectiveQuestion, topic: "question" } }));
  }, [closeAndRun, effectiveQuestion]);
  const openSpotlight = useCallback((post: FeedPost) => {
    vibrate("tap"); closeAndRun(() => showPost(post));
  }, [closeAndRun, showPost]);
  const startPoll = useCallback(() => {
    vibrate("select"); closeAndRun(() => router.push({ pathname: "/create-whisper", params: { poll: "1" } }));
  }, [closeAndRun]);

  /**
   * The web's `surprise`: the drawer closes first and the whisper is found
   * behind it — the spinner only shows if the drawer is reopened before one
   * turns up. Picks with the web's `fetchRandomPost`, never serving the same
   * post twice until every one has been seen, then starting a second lap.
   */
  const surprise = useCallback(async () => {
    if (surprisingRef.current) return;
    vibrate("select");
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
      /* The fetch now starts with the exit instead of after it; if the
         drawer was reopened while it was in flight, the post must not
         surface over the fresh panel — the tap that asked for it belongs
         to a previous open. */
      if (!getFeedDrawerState().visible) showPost(row);
    } finally {
      surprisingRef.current = false;
      setSurprising(false);
    }
  }, [showPost, showToast]);
  const onSurprise = useCallback(() => closeAndRun(() => { void surprise(); }), [closeAndRun, surprise]);

  // The panel follows the finger 1:1 on the UI thread. Both dismissal and
  // cancellation animate there immediately; JS only commits the final intent.
  const pan = useMemo(() => Gesture.Pan()
    .enabled(visible && !reducedMotion)
    .activeOffsetX(-12).failOffsetY([-10, 10])
    .onStart(() => {
      stopDrawerAnimation(); dragStart.value = drawerSlide.value;
      runOnJS(beginDrawerDrag)();
    })
    .onUpdate(event => {
      drawerSlide.value = Math.max(-panelWidth, Math.min(0, dragStart.value + event.translationX));
      drawerScrim.value = Math.max(0, Math.min(1, 1 + drawerSlide.value / Math.max(1, panelWidth)));
    })
    .onEnd(event => {
      const dismiss = drawerSlide.value < -DRAWER_DISMISS_DISTANCE || event.velocityX < -DRAWER_DISMISS_VELOCITY;
      animateDrawer(!dismiss, panelWidth, reducedMotion, event.velocityX);
      if (dismiss) runOnJS(requestClose)();
    })
    .onFinalize((_event, success) => {
      if (!success) cancelDrawerDrag(panelWidth, reducedMotion);
    }), [visible, reducedMotion, panelWidth, requestClose, dragStart]);

  const scrimStyle = useAnimatedStyle(() => ({ opacity: drawerScrim.value }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: drawerSlide.value }],
    /* Invisible until the module has parked the panel shut once (see
       `drawerSeated`); kills the open-panel flash on every cold start. */
    opacity: drawerSeated.value,
  }));

  return (
    // Mounted by the root layout inside `OverlayLayer` (see components/OverlayHost.tsx),
    // which is the native stand-in for the web's `createPortal(…, document.body)`.
    <Animated.View pointerEvents={visible ? "auto" : "none"} style={[styles.layer, !engaged && { display: "none" }]}>
      {/* The web's scrim is a bare `div` a screen reader passes over; closing
          is Escape — VoiceOver's escape scrub below, and Android's Back, which
          `BackHandler` routes to the same `requestClose`. */}
      <Animated.View
        style={[styles.scrim, scrimStyle]}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Pressable style={StyleSheet.absoluteFill} onPress={requestClose} accessible={false} />
      </Animated.View>

      <GestureDetector gesture={pan}>
        <Animated.View
          pointerEvents={visible ? "auto" : "none"}
          accessibilityViewIsModal={visible}
          accessibilityElementsHidden={!visible}
          importantForAccessibility={visible ? "auto" : "no-hide-descendants"}
          accessibilityLabel="Menu"
          onAccessibilityEscape={requestClose}
          style={[styles.panel, { width: panelWidth }, panelStyle]}
          testID="panel"
        >
          <View style={styles.surface}>
            {/* ONE OPAQUE SURFACE (2026-10-27). The drawer used a
                gated glass frost mounted on `engaged` plus a medium wash:
                the blur view mounted a beat after the tap, its Android
                capture resolved a beat later still, and the first frames of
                every open showed the panel translucent before the frost
                "took effect" — the glitch the owner reported. The panel is
                navigation chrome, not a peek at the feed, so it wears the
                theme's solid surface token from frame one: no blur promise,
                no capture, nothing to arrive late. The rim and the corner
                radius keep the X-style soft edge. */}
            <InsetRim color={t.rim} radius={DRAWER_CORNER} />
            <ScrollView
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              style={styles.scroll}
              contentContainerStyle={{
                paddingTop: insets.top + 18,
                paddingBottom: insets.bottom + 24,
                paddingLeft: Math.max(14, insets.left),
                paddingRight: Math.max(14, insets.right),
              }}
              showsVerticalScrollIndicator={false}
            >
              {/* The head is the ONLY genuinely-dynamic block (task 34):
                  the account store may hold nothing on a first-ever open.
                  The question, the cards, the six destinations and the
                  account rows are local — they render on the first frame of
                  every open and never wait on a network. */}
              {identityBlank ? (
                <FeedDrawerHeadSkeleton />
              ) : (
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
                      {verified ? <VerifiedBadge size={15} userId={userId} /> : null}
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
                    onPressIn={() => pressIn("/coins")}
                    onPress={() => go("/coins")}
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
              )}

              <View style={styles.discovery} testID="discovery">
                <FeedDiscovery
                  active={settledOpen}
                  /* No key remount: rebuilding the card subtree mid-slide was
                     the blink. The cycle resets the card's clock in place. */
                  openCycle={openCycle}
                  loading={cardLoading}
                  question={effectiveQuestion}
                  spotlight={effectiveSpotlight}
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
                onPressIn={() => pressIn("/create-whisper")}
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
                  onPressIn={() => pressIn(CREATOR_ROUTE)}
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
                    onPressIn={() => pressIn(row.route)}
                    onPress={() => go(row.route)}
                    style={styles.row}
                    testID={`row${index}`}
                  >
                    <View testID={`row${index}Icon`}>
                      <LucideIcon name={row.icon} size={19} color={t.textSecondary} />
                    </View>
                    <DrawerText style={styles.rowLabel} numberOfLines={1} testID={`row${index}Label`}>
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
                    onPressIn={() => pressIn(row.route)}
                    onPress={() => go(row.route)}
                    style={[styles.row, styles.quietRow]}
                    testID={`foot${index}`}
                  >
                    <View testID={`foot${index}Icon`}>
                      <LucideIcon name={row.icon} size={18} color={t.textMuted} />
                    </View>
                    <DrawerText style={styles.quietLabel} numberOfLines={1} testID={`foot${index}Label`}>
                      {row.label}
                    </DrawerText>
                  </PressFeedback>
                ))}
              </View>
            </ScrollView>
          </View>
        </Animated.View>
      </GestureDetector>
    </Animated.View>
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
          { offset: 0.5, color: GRADIENT_COLORS[1] },
          { offset: 1, color: GRADIENT_COLORS[1] },
        ]}
      />
      {/* In a view, like every icon here, so it stacks above the gradient on every renderer. */}
      <View>
        <LucideIcon name="badge-check" size={12} color={tokens.brandInk} strokeWidth={2.6} />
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
  onPressIn,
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
  onPressIn?: () => void;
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
      onPressIn={onPressIn}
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
    scrim: { ...StyleSheet.absoluteFill, backgroundColor: DRAWER_SCRIM },
    panel: {
      position: "absolute",
      left: 0,
      top: 0,
      bottom: 0,
      /* The X-style soft edge: rounded right-side corners, with the clip on
         the panel itself so nothing inside can bleed past them. The lift is
         the theme's one sanctioned shadow (iOS-only by the flat-control
         policy; on Android the rim and the scrim carry the depth). */
      borderTopRightRadius: DRAWER_CORNER,
      borderBottomRightRadius: DRAWER_CORNER,
      overflow: "hidden",
      ...popupShadow(),
    },
    /* The panel's own paint — `--theme-surface-solid`, opaque in both
       themes, drawn by the platform compositor with nothing to capture. */
    surface: { flex: 1, backgroundColor: t.surface },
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
    // `.official-badge { color: var(--theme-accent-contrast) }` — flat ink on the ramp.
    badgeText: {
      fontSize: 10,
      lineHeight: 12,
      fontWeight: "800",
      letterSpacing: 0.2,
      textTransform: "uppercase",
      color: t.brandInk,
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

