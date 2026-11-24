import { SpringScreen } from "@/components/SpringScreen";
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { SPRINGS } from "@/lib/springs";
import { createLatestFrameTask } from "@/lib/latestFrameTask";
import { supportsLiveChrome, CHROME_BLUR_METHOD, CHROME_BLUR_INTENSITY, CHROME_BLUR_REDUCTION } from "@/lib/liveChrome";
import { createTabWorkGate } from "@/lib/tabWorkGate";
import { TabPressTarget } from "@/components/navigation/TabPressTarget";
import { router, usePathname } from "expo-router";
import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { LinearGradient } from "expo-linear-gradient";
import MaskedView from "@react-native-masked-view/masked-view";
import React, { useEffect } from "react";
import { Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurTargetView } from "@/lib/safeBlur";
import type { BlurTargetRef } from "@/lib/blurTargetContext";
import { GlassSurface } from "@/components/glass/GlassSurface";
import { BLUR_REDUCTION } from "@/lib/blur";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";

import { useBadges } from "@/lib/badges";
import { noteStage } from "@/lib/crashGuard";
/* `isAppRoute` is the only thing the dock needs from the route table: a press on a
   root-stack destination must not push an unregistered path. The route constants
   themselves used to be re-scanned on every tap, which bought nothing — see the
   note in the TabButton press handler. */
import { isAppRoute } from "@/constants/routes";
import { activeTabFor, shouldNavigateTabPress, type TabName } from "@/lib/navigation";
import RouteErrorBoundary from "@/components/RouteErrorBoundary";
import { vibrate } from "@/lib/haptics";
import { GhostMark } from "@/components/Logo";
import { COLORS, GRADIENT_COLORS, PALETTE_ID, useStyles, GLASS } from "@/lib/theme";
import { TAB_TRANSITION } from "@/lib/transitions";

/**
 * One safe-area-aware native backdrop behind six immediate press targets.
 * Live RenderEffect on Android 12+, native glass on iOS, solid older Android.
 */


type RegisterTabBlurTarget = (routeKey: string, target: BlurTargetRef) => () => void;

type TabBlurTargetRegistry = {
  targets: Record<string, BlurTargetRef>;
  registerTarget: RegisterTabBlurTarget;
};

const TabBlurTargetRegistryContext = React.createContext<TabBlurTargetRegistry | null>(null);

/**
 * iOS scenes own an explicit target for the dock's glass fallback. Android
 * uses one stable dock surface sampling only the selected scene. Other glass
 * cards keep the separate ambient target from RootLayout. Targets are passive;
 * only the visible dock requests a live capture.
 */
function RegisteredTabScreen({
  routeKey,
  registerTarget,
  children,
}: {
  routeKey: string;
  registerTarget: RegisterTabBlurTarget;
  children: React.ReactElement;
}) {
  const target = React.useRef<View | null>(null);

  React.useEffect(() => {
    // Passive scene handles only; one stable dock samples the active target.
    // Android before API31 never mounts a RenderScript capture path.
    if (supportsLiveChrome(Platform.OS, Platform.Version)) return registerTarget(routeKey, target);
    return undefined;
  }, [registerTarget, routeKey]);

  const content = (
    /* A tab that throws must not leave the dock pointing at an empty scene.
       The boundary keeps the crash inside this tab and offers a retry. */
    <RouteErrorBoundary label={`tab:${routeKey}`}><SpringScreen>{children}</SpringScreen></RouteErrorBoundary>
  );

  // Older Android keeps a solid dock and avoids unused native targets.
  if (!supportsLiveChrome(Platform.OS, Platform.Version)) return content;
  return (
    <BlurTargetView ref={target} style={styles.screenTarget} collapsable={false}>
      {content}
    </BlurTargetView>
  );
}

const styles = StyleSheet.create({
  screenTarget: { flex: 1 },
});

/**
 * THE DOCK.
 *
 * `lazy: true` — a tab mounts the first time it is opened, not at launch.
 *
 * Five tabs mounting at once meant five screens' worth of effects firing in the
 * same frame as the launch choreography: four big queries per screen, four
 * realtime channels, presence, and a feed page — all before the user had seen
 * anything. Nothing in that burst was needed to show the tab they opened, and
 * on a mid-range phone it is most of the "the app is busy for the first ten
 * seconds" feeling.
 *
 * WHAT IS *NOT* LAZY, so the badges and the ringing phone keep working:
 *
 *   - unread counts, whispers and alerts come from `lib/badges.ts`, a root-level
 *     store with its own channel that starts with the session, not with a tab;
 *   - presence and the call session live above the tabs
 *     (`CallSessionProvider`, `lib/presence.ts`);
 *   - push, deep links and notification taps navigate into a tab, which mounts
 *     it then — the same path a tap takes.
 *
 * A tab that has been visited stays mounted by the Expo Router tab navigator,
 * so this is a launch-time saving, not a "reload every time" one. */
/* THE DOCK'S COMPONENT IDENTITY IS DECLARED ONCE, AT MODULE SCOPE.
 *
 * It used to be `tabBar={(props) => <GlassTabBar {...props} />}` — an arrow
 * created inside the render of `TabsLayout`. React compares the `tabBar` element
 * type by identity, so a new function is a different component type: the dock was
 * unmounted and rebuilt on every render of this layout, and this layout re-renders
 * whenever a badge arrives, the theme changes, a blur target registers, or a tab
 * finishes its first lazy mount. Rebuilding the dock means throwing away the live
 * `GlassSurface` backdrop (its snapshot and its blur target), replaying its
 * entrance, and — because a fresh scene's `registerTarget` fires another state
 * update in that same window — remounting again. Under a finger that is the
 * "switching pages glitches and lags" report; on a slow Android device it is also
 * how a tab ends up painted with nothing in it. A hoisted const gives React
 * something stable to reconcile against. */
function GLASS_TAB_BAR(props: BottomTabBarProps) {
  return <GlassTabBar {...props} />;
}

export default function TabsLayout() {
  const [targets, setTargets] = React.useState<Record<string, BlurTargetRef>>({});

  const registerTarget = React.useCallback<RegisterTabBlurTarget>((routeKey, target) => {
    setTargets((current) => (current[routeKey] === target ? current : { ...current, [routeKey]: target }));
    return () => {
      setTargets((current) => {
        if (current[routeKey] !== target) return current;
        const next = { ...current };
        delete next[routeKey];
        return next;
      });
    };
  }, []);

  const screenLayout = React.useCallback(
    ({ route, children }: { route: { key: string }; children: React.ReactElement }) => (
      <RegisteredTabScreen routeKey={route.key} registerTarget={registerTarget}>
        {children}
      </RegisteredTabScreen>
    ),
    [registerTarget]
  );

  /* The recorder's last stage: the app itself. Reaching this screen and staying
     on it is what tells the next launch "we got in, the crash was earlier" —
     see `lib/crashGuard.ts`. */
  useEffect(() => {
    noteStage("app");
  }, []);

  /* The provider value is memoised because `GlassTabBar` is its consumer: a fresh
     object per render meant every unrelated re-render of this layout repainted the
     dock. The options object is memoised for the same reason: a fresh literal per
     render is a fresh prop, and every screen of the navigator reconciles against
     it. */
  const registryValue = React.useMemo(() => ({ targets, registerTarget }), [targets, registerTarget]);
  const screenOptions = React.useMemo(
    () => ({
      /* `animation: "none"` is deliberate, not a shortcut: the tab bar plus the
         per-scene blur target already cost more per switch than a native slide is
         worth on the phones this app is tested on. */
      headerShown: false,
      ...TAB_TRANSITION,
      lazy: true,
      /* Inactive scenes freeze (react-native-screens + react-freeze, enabled
         at the root): a tab you have left stops reconciling entirely — no
         re-renders from global stores, no list work — while keeping its
         scroll position and state mounted for an instant return. This is
         the keep-alive-without-the-cost half of how X's tab switches feel
         immediate; see app/_layout.tsx for the stack-side half. */
      freezeOnBlur: true,
    }),
    []
  );

  return (
    <TabBlurTargetRegistryContext.Provider value={registryValue}>
      <Tabs
        initialRouteName="feed"
        screenOptions={screenOptions}
        screenLayout={screenLayout}
        tabBar={GLASS_TAB_BAR}
      >
        <Tabs.Screen name="feed" />
        <Tabs.Screen name="discover" />
        <Tabs.Screen name="dms" />
        <Tabs.Screen name="notifications" />
        <Tabs.Screen name="profile" />
      </Tabs>
    </TabBlurTargetRegistryContext.Provider>
  );
}

/* `iconOn`/`iconOff` are typed as real glyph names, so a typo is a compile
   error rather than a blank square on the device. The Whispers tab is the one
   exception: its resting state is the app's own ghost mark (the same rule
   `components/TabIcon.tsx` documents), so it carries an Ionicon only for the
   focused, gradient-masked state. */
const ITEMS: {
  name: string;
  label: string;
  iconOn: keyof typeof Ionicons.glyphMap;
  iconOff: keyof typeof Ionicons.glyphMap;
  ghostWhenIdle?: boolean;
  /** An item may route into the root stack instead of a tab (the mechanism
      Coins used before it moved into the Profile header). No item uses it
      today; the dock is the five reference tabs. */
  rootDestination?: string;
  /** The Whispers tab keeps the web dock's persistent activity dot. */
  persistentDot?: boolean;
}[] = [
  { name: "feed", label: "Home", iconOn: "home", iconOff: "home-outline" },
  { name: "discover", label: "Discover", iconOn: "compass", iconOff: "compass-outline" },
  { name: "dms", label: "Inbox", iconOn: "chatbubble-ellipses", iconOff: "chatbubble-ellipses-outline" },
  { name: "notifications", label: "Whispers", iconOn: "notifications", iconOff: "notifications-outline", ghostWhenIdle: true, persistentDot: true },
  { name: "profile", label: "Profile", iconOn: "person", iconOff: "person-outline" },
];

function GlassTabBar({ state, navigation }: BottomTabBarProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const badges = useBadges();
  const targetRegistry = React.useContext(TabBlurTargetRegistryContext);
  const activeRouteKey = state.routes[state.index]?.key;
  const activeScreenTarget = activeRouteKey ? targetRegistry?.targets[activeRouteKey] : undefined;

  /* ONE SOURCE OF TRUTH FOR THE HIGHLIGHT.
   *
   * The dock used to derive `focused` from `state.index` alone. That is the
   * tab navigator's index, not the route the app is actually showing: a
   * nested push, a legacy alias (`/app`, `/inbox`, `/profile`) or a redirect
   * can leave the navigator's remembered index describing the tab you came
   * from. The result was the report this fixes — two items looking active,
   * or an indicator that disagreed with the screen underneath it.
   *
   * `activeTabFor` maps the live URL (and, only as a first-frame fallback,
   * the navigator's route name) to exactly one of the five destinations.
   * Every button's state below is that single value, so the set can never
   * contain two active entries. See lib/navigation.ts. */
  const pathname = usePathname();
  const activeTab: TabName | null = activeTabFor({
    pathname,
    navigatorTab: state.routes[state.index]?.name,
  });
  /* The route remains authoritative, but a tap should not wait for the URL to
     commit before the dock acknowledges a tab-to-tab switch. This optimistic
     value paints only the selected tab chrome and is valid only while the route
     remains on its source tab; route changes naturally make it stale. */
  const [optimisticTab, setOptimisticTab] = React.useState<{ from: TabName; to: TabName } | null>(null);
  const optimisticTarget = optimisticTab?.from === activeTab ? optimisticTab.to : null;

  /* A ref, not state: rapid taps must not each wait for a render to learn that
     a navigation is already in flight. The value is only used to coalesce the
     same destination tapped twice inside one transition. */
  const workGate = React.useRef<ReturnType<typeof createTabWorkGate> | null>(null);
  if (workGate.current === null) workGate.current = createTabWorkGate();
  const navigationTask = React.useRef<ReturnType<typeof createLatestFrameTask> | null>(null);
  if (navigationTask.current === null) navigationTask.current = createLatestFrameTask();
  React.useEffect(() => () => { navigationTask.current?.cancel(); workGate.current?.dispose(); }, []);
  React.useEffect(() => {
    // Clear successful optimistic selection: revisiting its source route must
    // never resurrect an old highlight. Badge/target renders do not release work.
    setOptimisticTab(null);
    workGate.current?.committed();
    if (activeTab === null) { navigationTask.current?.cancel(); workGate.current?.dispose(); }
  }, [activeTab]);

  const lastPressRef = React.useRef<{ tab: TabName | null; at: number }>({ tab: null, at: 0 });
  const activeTabRef = React.useRef(activeTab);
  const routesRef = React.useRef(state.routes);
  const navigationRef = React.useRef(navigation);
  activeTabRef.current = activeTab;
  routesRef.current = state.routes;
  navigationRef.current = navigation;

  /* One stable dispatcher lets unchanged dock buttons stay memoized while the
     navigator changes route. Only the old and new selected buttons repaint. */
  const onPressTab = React.useCallback((item: (typeof ITEMS)[number]) => {
    if (item.rootDestination) {
      if (isAppRoute(item.rootDestination)) router.push(item.rootDestination as never);
      return;
    }
    const route = routesRef.current.find((candidate) => candidate.name === item.name);
    if (!route) return;

    const now = Date.now();
    if (!shouldNavigateTabPress(activeTabRef.current, item.name as TabName, lastPressRef.current, now)) return;

    const event = navigationRef.current.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
    if (event.defaultPrevented) return;
    lastPressRef.current = { tab: item.name as TabName, at: now };
    if (activeTabRef.current !== null) {
      setOptimisticTab({ from: activeTabRef.current, to: item.name as TabName });
    }
    workGate.current?.begin();
    navigationTask.current?.schedule(() => {
      // A → B → A before the frame needs no intermediate mount at all.
      if (activeTabRef.current === item.name || activeTabRef.current === null) {
        setOptimisticTab(null); workGate.current?.dispose(); return;
      }
      workGate.current?.begin();
      try {
        navigationRef.current.navigate(route.name);
      } catch (error) {
        workGate.current?.dispose(); setOptimisticTab(null); throw error;
      }
      vibrate("tap");
    });
  }, []);

  /* One stable native blur, outside its active scene target. No JS scroll updates. */
  const tint = GLASS.tint;
  const idleColor = tint === "dark" ? "rgba(255,255,255,0.5)" : "rgba(22,23,44,0.45)";
  const liveChrome = supportsLiveChrome(Platform.OS, Platform.Version) && Boolean(activeScreenTarget);
  const barBackground = liveChrome ? GLASS.tabBar.bg : COLORS.surfaceSolid;
  const [barWidth, setBarWidth] = React.useState(0);


  const countFor = (name: string) => {
    if (name === "dms") return badges.unreadMessages;
    if (name === "notifications") return badges.unreadWhispers + badges.unreadAlerts;
    return 0;
  };

  return (
    <View style={[styles.wrap, { bottom: 0, height: 64 + insets.bottom }]} pointerEvents="box-none">
      <View onLayout={event => setBarWidth(event.nativeEvent.layout.width)} style={[styles.bar, { paddingBottom: insets.bottom, backgroundColor: barBackground }]}>
        <TabIndicator width={barWidth} index={ITEMS.findIndex(item => item.name === (optimisticTarget ?? activeTab))} count={ITEMS.length} bottom={insets.bottom + 5}/>
        {/* Native iOS glass or Android 12+ GPU blur; older Android stays solid. */}
        {liveChrome ? (
          <GlassSurface
            allowLiveBlur
            material="liquid"
            blurTarget={activeScreenTarget}
            blurMethod={CHROME_BLUR_METHOD}
            intensity={CHROME_BLUR_INTENSITY}
            blurReductionFactor={CHROME_BLUR_REDUCTION}
            tint={tint}
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
          />
        ) : null}

        {ITEMS.map((item) => {
          const index = state.routes.findIndex((route) => route.name === item.name);
          const route = index >= 0 ? state.routes[index] : undefined;
          /* Coins is intentionally a visual dock item: its real destination
             lives in the root stack as a modal, not inside the tab group. */
          if (!route && !item.rootDestination) return null;
          /* Not `state.index === index`: see `activeTab` above. A missing
             mapping means no item is highlighted, which is the honest state
             while a non-tab route owns the screen. */
          const focused = (optimisticTarget ?? activeTab) === item.name;
          return (
            <TabButton
              key={item.name}
              item={item}
              focused={focused}
              badge={countFor(item.name)}
              idleColor={idleColor}
              onPressTab={onPressTab}
            />
          );
        })}
      </View>
    </View>
  );
}

const TabButton = React.memo(function TabButton({
  item,
  focused,
  badge,
  idleColor,
  onPressTab,
}: {
  item: typeof ITEMS[number];
  focused: boolean;
  badge: number;
  idleColor: string;
  onPressTab: (item: typeof ITEMS[number]) => void;
}) {
  const styles = useStyles(makeStyles);
  /* THE HIGHLIGHT IS RENDERED, NEVER ANIMATED.
   *
   * The indicator used to be a shared value crossfading between buttons
   * (120ms in, 80ms out). On a busy UI thread those fades stretch, and for
   * their whole duration TWO indicators are lit at once — the "navbar
   * focuses on two things" report, reproducible on any slow frame during a
   * switch. Worse, a fade that started before a rapid second switch could
   * settle on the wrong button entirely.
   *
   * `focused` comes from the single `activeTabFor` value in the bar above,
   * so it is true for exactly one item at any committed frame. Rendering
   * the indicator (and the gradient icon, and the label colour) directly
   * from it makes the set of lit items a theorem, not a timing outcome:
   * there is no animation state to disagree with the route. X's dock works
   * the same way — the selected state is instant, the press feedback is
   * the only motion. */
  return (
    <TabPressTarget
      onPress={() => onPressTab(item)}
      style={styles.tab}
      pressedStyle={styles.tabPressed}
      rippleColor={COLORS.cyanSoft}
      label={item.label}
      selected={focused}
    >
      <View style={styles.tabInner}>
        <View style={styles.iconSlot}>
          <View style={{ opacity: focused ? 1 : 0.9 }}>
            {focused ? (
              /* The web dock fills the focused glyph with the brand ramp
                 (cyan → blue → purple), not one flat accent. Software mode is
                 what makes that mask paint on Android; hardware mode there
                 drops the ramp and leaves a stale single colour. */
              <MaskedView
                style={styles.iconMask}
                androidRenderingMode="software"
                maskElement={
                  <View style={styles.iconMask} collapsable={false}>
                    <Ionicons name={item.iconOn} size={22} color="#000000" />
                  </View>
                }
              >
                <LinearGradient
                  colors={GRADIENT_COLORS}
                  start={{ x: 0, y: 0.5 }}
                  end={{ x: 1, y: 0.5 }}
                  style={StyleSheet.absoluteFill}
                />
              </MaskedView>
            ) : item.ghostWhenIdle ? (
              <View style={styles.iconMask}>
                <GhostMark size={22} />
              </View>
            ) : (
              <Ionicons name={item.iconOff} size={22} color={idleColor} />
            )}
          </View>
          {item.persistentDot && badge === 0 ? <View style={styles.persistentDot} /> : null}
        </View>

        <Text style={[styles.label, !focused && styles.labelIdle]} numberOfLines={1}>
          {item.label}
        </Text>

        {badge > 0 && (
          // `.app-tabbar-count`: a solid accent-pink chip with white digits.
          // A ramp belongs to the app's buttons, not to a counter.
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge > 9 ? "9+" : badge}</Text>
          </View>
        )}
      </View>
    </TabPressTarget>
  );
});

function TabIndicator({ width, index, count, bottom }: { width: number; index: number; count: number; bottom: number }) {
 const x = useSharedValue(-1);
 React.useEffect(() => { const target = width / count * (Math.max(0, index) + .5) - 8;
  x.value = x.value < 0 ? target : withSpring(target, SPRINGS.snappy);
 }, [width, index, count, x]);
 React.useEffect(() => () => cancelAnimation(x), [x]);
 const movement = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
 if (!width || index < 0) return null;
 return <Animated.View pointerEvents="none" style={[{ position: "absolute", left: 0, bottom, width: 16, height: 2.5, borderRadius: 2, overflow: "hidden" }, movement]}><LinearGradient colors={GRADIENT_COLORS} style={StyleSheet.absoluteFill}/></Animated.View>;
}

const makeStyles = () =>
  StyleSheet.create({
    wrap: {
      position: "absolute",
      left: 0,
      right: 0,
      zIndex: 100,
    },
    bar: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-around",
      /* The hairline the glass sits behind: 8% light-on-dark in dark, 8%
         ink-on-white in light — a white 8% line on a white dock is
         invisible, which is half of why a themed bar used to read as flat. */
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: PALETTE_ID === "mono" ? "#2F3336" : GLASS.tint === "dark" ? "rgba(255,255,255,0.08)" : "rgba(22,23,44,0.08)",
      /* Keep this chrome layer flat so it composites cheaply while scrolling. */
      overflow: "hidden",
    },
    tab: { flex: 1, height: "100%", alignItems: "center", justifyContent: "center" },
    tabPressed: { opacity: 0.85 },
    tabInner: { alignItems: "center", gap: 2 },
    iconSlot: { width: 22, height: 22, position: "relative", alignItems: "center", justifyContent: "center" },
    iconMask: { width: 22, height: 22 },
    persistentDot: {
      position: "absolute",
      top: -1,
      right: -2,
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: "#EF4444",
      borderWidth: 1.5,
      borderColor: GLASS.border,
    },
    // `.app-tabbar-label`: purple when the tab is active, muted text otherwise —
    // the web paints both with a flat colour, never with a ramp.
    label: { fontSize: 9, fontWeight: "700", color: COLORS.purple },
    labelIdle: { color: COLORS.muted },
    indicator: {
      position: "absolute",
      bottom: -8,
      width: 16,
      height: 2.5,
      borderRadius: 1.5,
      overflow: "hidden",
    },
    badge: {
      position: "absolute",
      top: -4,
      right: -4,
      minWidth: 16,
      height: 16,
      borderRadius: 8,
      overflow: "hidden",
      borderWidth: 1.5,
      borderColor: GLASS.border,
      backgroundColor: COLORS.pink,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 3,
    },
    badgeText: { color: COLORS.contrast, fontSize: 8, fontWeight: "900" },
  });
