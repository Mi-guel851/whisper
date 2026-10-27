import { router } from "expo-router";
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from "react";
import { BackHandler, Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector, ScrollView } from "react-native-gesture-handler";
import Animated, {
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { LucideIcon, type LucideName } from "@/components/icons/Lucide";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { WhisperCoinIcon } from "@/components/WhisperCoinIcon";
import { checkCreatorAccessCached } from "@/lib/creator";
import { dailyQuestionFor } from "@/lib/games";
import { peekCacheSync, writeCache } from "@/lib/offlineCache";
import { fetchRandomPost } from "@/lib/feed";
import {
  drawerScrim,
  drawerSeated,
  drawerSlide,
  setDrawerPanelWidth,
  setDrawerReducedMotion,
} from "@/lib/feedDrawerMotion";
import { DRAWER_ENTER_MS, DRAWER_EXIT_MS } from "@/lib/feedDrawerMotionCore";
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
 * Motion is the web's in content and direction, and no longer in type: the panel
 * travels on `--ease-out-quint` instead of `spring.gentle`, because a spring
 * leaves rest at zero velocity and read as a drag before the slide. Drags stay
 * springs — 35% elastic leftwards, with the release carrying the thumb's own
 * momentum — and the values themselves live in `lib/feedDrawerMotion.ts`, which
 * the store retargets on the tap's own turn.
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
  { label: "Whisper+", icon: "crown", route: "/premium" },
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

/**
 * Snap back when drag released short of threshold — faster bounce.
 */
const SNAP_BACK = {
  stiffness: 380,
  damping: 38,
  mass: 0.7,
  restDisplacementThreshold: 0.8,
  restSpeedThreshold: 8,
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
  /* FRAME-ONE DRAWER: the daily question is a pure function of today's date
     and the spotlight lives in MMKV, so the panel's first frame is already
     the real card - no empty/stale blink while a host republishes. The
     store payload still wins the moment it carries anything newer. */
  const effectiveQuestion = question || dailyQuestionFor();
  const effectiveSpotlight =
    spotlight ?? peekCacheSync<FeedPost>("drawer:spotlight")?.data ?? null;
  useEffect(() => {
    if (spotlight) void writeCache("drawer:spotlight", spotlight);
  }, [spotlight]);

  /* THE QUESTION CARD LOADS THROUGH A SKELETON ON EVERY OPEN (2026-10-27).
     It is the drawer's one real-time block: the daily question and the
     Whisper of the day come from the feed's live stream, and the card used
     to blink — cached content on the first frame, the republished payload
     swapping in mid-slide. Now the card renders its skeleton from frame one
     of the open and swaps exactly once, when either (a) a spotlight that is
     NOT the one this open started with arrives from the host, or (b) the
     short cap decides the card already holds the newest data there is. The
     rest of the drawer is static local content and never skeletons. */
  const CARD_LOAD_CAP_MS = 900;
  const CARD_LOAD_MIN_MS = 320;
  const [cardLoading, setCardLoading] = useState(false);
  const spotlightAtOpen = useRef<FeedPost | null>(null);
  const openStartedAt = useRef(0);
  useEffect(() => {
    if (!visible) return undefined;
    spotlightAtOpen.current = effectiveSpotlight;
    openStartedAt.current = Date.now();
    setCardLoading(true);
    const cap = setTimeout(() => setCardLoading(false), CARD_LOAD_CAP_MS);
    return () => clearTimeout(cap);
    /* effectiveSpotlight is the snapshot this open STARTED with — reading it
       here on purpose; later payload changes settle through the effect below. */
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, openCycle]);
  useEffect(() => {
    if (!visible || !cardLoading) return;
    if (spotlight && spotlight !== spotlightAtOpen.current) {
      /* Fresh real-time data for this open: hold the skeleton just long
         enough that the swap reads as a load completing, not a flicker. */
      const wait = Math.max(0, CARD_LOAD_MIN_MS - (Date.now() - openStartedAt.current));
      setTimeout(() => setCardLoading(false), wait);
    }
  }, [visible, cardLoading, spotlight]);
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
  /** This swipe only. Rests at 0; combined with `slide` in the panel's style. */
  const dragOffset = useSharedValue(0);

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
    dragOffset.value = 0;
  }, [panelWidth, dragOffset]);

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

  /**
   * OPEN AND CLOSE ARE NOT AN EFFECT. They are a retarget that already happened:
   * `openFeedDrawer()` / `closeFeedDrawer()` notify the motion module
   * synchronously, on the turn the tap arrives, and only then re-render this
   * component. Starting the travel here instead — one effect after the commit
   * that re-renders the entire panel — is what made the drawer sit still and
   * then creep out on a busy phone.
   *
   * `dragOffset` is reset on every open so a swipe interrupted mid-flight cannot
   * offset the next one. That is this component's own value, so it is the one
   * piece of the motion that does belong in an effect.
   */
  useEffect(() => {
    if (visible) dragOffset.value = 0;
  }, [visible, dragOffset]);

  /* THE LAYER OUTLIVES `visible` BY ONE EXIT (task 34).
   *
   * The store flips `visible` the instant a dismissal begins, but the panel
   * is still travelling for DRAWER_EXIT_MS after that. When the layer stopped
   * intercepting at the same instant, the follow-up tap of a double-tap — or
   * the second press of an impatient thumb — fell through to the feed under
   * the sliding panel: a post opening "by itself" as the drawer went away,
   * the "accidental dismissal / unpredictable" report. The layer now stays
   * engaged until the exit has provably finished. The scrim's own close is a
   * store no-op while shut, so the extra frames intercept without acting;
   * the panel gates on `visible`, so a nav row cannot fire twice mid-exit.
   * The ref is set during render on the OPEN flip so the very first frame of
   * an open already intercepts — no second commit on the tap's frame. */
  const engagedRef = useRef(visible);
  const [, exitTick] = useReducer((count: number) => count + 1, 0);
  if (visible) engagedRef.current = true;
  useEffect(() => {
    if (visible || !engagedRef.current) return undefined;
    const timer = setTimeout(() => {
      engagedRef.current = false;
      exitTick();
    }, DRAWER_EXIT_MS + 80);
    return () => clearTimeout(timer);
  }, [visible]);
  const engaged = visible || engagedRef.current;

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
    if (!visible || !userId) {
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
    /* First-ever open: minimum 650ms so it never flickers, capped at 4s so a
       slow network can't trap it. */
    const minimum = new Promise<void>((resolve) => {
      setTimeout(resolve, 650);
    });
    const cap = new Promise<void>((resolve) => {
      setTimeout(resolve, 4000);
    });
    void Promise.race([
      Promise.all([hydrateAccount(userId, { force: true }).catch(() => undefined), minimum]),
      cap,
    ]).then(() => {
      if (!cancelled) setGathering(false);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, userId]);

  useEffect(() => {
    if (!visible || !userId) return undefined;
    let alive = true;
    /* NOTHING LANDS WHILE THE PANEL IS STILL TRAVELLING. */
    /* The creator badge is the one value the account store does not own: it is
       an entitlement read, not identity. It is cached per session too, so this
       is a no-op on every open after the first. It still lands after the panel
       has arrived — a badge appearing must never re-render the whole drawer
       mid-slide. */
    const timer = setTimeout(() => {
      void checkCreatorAccessCached(userId).then((access) => {
        if (alive) setCreator(access.state === "yes");
      });
    }, DRAWER_ENTER_MS);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [visible, userId]);

  /** Links: `vibrate(HAPTIC.tap)` and close, then go. */
  const go = useCallback(
    (route: Route) => {
      vibrate("tap");
      requestClose();
      requestAnimationFrame(() => {
        /* A tab destination is a NAVIGATION, not a push. Pushing a second
           `(tabs)` entry would stack a second dock and a second copy of the
           screen; navigating within the existing group is what keeps exactly
           one route and one highlight. Root-stack pages (friends, saved,
           settings) are still pushes, which is what their back button expects. */
        const tabDestination = typeof route === "string" && route.startsWith("/(tabs)/");
        if (tabDestination) router.navigate(route);
        else router.push(route);
      });
    },
    [requestClose],
  );

  const answer = useCallback(() => {
    vibrate("select");
    requestClose();
    requestAnimationFrame(() =>
      router.push({ pathname: "/create-whisper", params: { prompt: effectiveQuestion, topic: "question" } }),
    );
  }, [effectiveQuestion, requestClose]);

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

  /**
   * `drag="x"` + `dragConstraints={{ left: 0, right: 0 }}` +
   * `dragElastic={{ left: 0.35, right: 0 }}`: the panel follows the thumb only
   * left of its resting place, at 35% of the travel, and the swipe is a
   * *separate* offset from the open/close spring so a release always lands the
   * panel somewhere sensible (a drawer that drags the slide value itself is a
   * drawer that can be left standing a quarter of the way out).
   *
   * The activation is left-only, as the web's zero right-elasticity is: a
   * rightward-first touch is a scroll finding its line, and activating the pan
   * for it would steal the ScrollView's gesture to move nothing. Failing past
   * ±10pt of vertical travel hands every genuine scroll back the same way.
   */
  const pan = useMemo(
    () =>
      Gesture.Pan()
        .enabled(!reducedMotion)
        .activeOffsetX(-12)
        .failOffsetY([-10, 10])
        .onUpdate((event) => {
          dragOffset.value = event.translationX < 0 ? event.translationX * DRAG_ELASTIC : 0;
        })
        .onEnd((event) => {
          if (event.translationX < -DISMISS_DISTANCE || event.velocityX < -DISMISS_VELOCITY) {
            // The close spring starts from where the thumb let go, as Framer's
            // `dragControls` do when `onDragEnd` calls `close()`.
            drawerSlide.value = drawerSlide.value + dragOffset.value;
            dragOffset.value = 0;
            // `onEnd` runs on the UI thread: a plain call would never reach
            // JS, which is a swipe that visibly drags and then refuses to go.
            runOnJS(requestClose)();
          } else {
            dragOffset.value = withSpring(0, SNAP_BACK);
          }
        }),
    [reducedMotion, requestClose, dragOffset],
  );

  const scrimStyle = useAnimatedStyle(() => ({ opacity: drawerScrim.value }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: drawerSlide.value + dragOffset.value }],
    /* Invisible until the module has parked the panel shut once (see
       `drawerSeated`); kills the open-panel flash on every cold start. */
    opacity: drawerSeated.value,
  }));

  return (
    // Mounted by the root layout inside `OverlayLayer` (see components/OverlayHost.tsx),
    // which is the native stand-in for the web's `createPortal(…, document.body)`.
    <Animated.View pointerEvents={engaged ? "auto" : "none"} style={styles.layer}>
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
                      {verified ? <VerifiedBadge size={15} /> : null}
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
              )}

              <View style={styles.discovery} testID="discovery">
                <FeedDiscovery
                  active={visible}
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
