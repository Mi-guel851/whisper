import { router } from "expo-router";
import { Tabs, type BottomTabBarProps } from "expo-router/js-tabs";
import { LinearGradient } from "expo-linear-gradient";
import MaskedView from "@react-native-masked-view/masked-view";
import React, { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BlurTargetView } from "@/lib/safeBlur";
import type { BlurTargetRef } from "@/lib/blurTargetContext";
import { BlurView } from "expo-blur";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { blurProps } from "@/lib/blur";

import { useBadges } from "@/lib/badges";
import { noteStage } from "@/lib/crashGuard";
import { ROUTES, isAppRoute } from "@/constants/routes";
import { vibrate } from "@/lib/haptics";
import { GhostMark } from "@/components/Logo";
import { COLORS, GRADIENT_COLORS, useStyles, GLASS } from "@/lib/theme";

/**
 * WHISPER NATIVE 3.0 — Solid full-bleed Tab Bar
 * Matches the reference phone dock: six destinations, an opaque safe-area-aware
 * surface, and immediate opacity feedback without a floating side margin.
 */


type RegisterTabBlurTarget = (routeKey: string, target: BlurTargetRef) => () => void;

type TabBlurTargetRegistry = {
  targets: Record<string, BlurTargetRef>;
  registerTarget: RegisterTabBlurTarget;
};

const TabBlurTargetRegistryContext = React.createContext<TabBlurTargetRegistry | null>(null);

/**
 * Each scene owns an explicit target for the dock. Its glass cards use the
 * separate ambient target from RootLayout, so the scene snapshot cannot form a
 * recursive blur graph.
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

  React.useEffect(() => registerTarget(routeKey, target), [registerTarget, routeKey]);

  return (
    <BlurTargetView ref={target} style={styles.screenTarget} collapsable={false}>
      {children}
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

  return (
    <TabBlurTargetRegistryContext.Provider value={{ targets, registerTarget }}>
      <Tabs
        initialRouteName="feed"
        screenOptions={{ headerShown: false, animation: "none", lazy: true }}
        screenLayout={screenLayout}
        tabBar={(props) => <GlassTabBar {...props} />}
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
  /* THE GLASS DOCK — real frost on BOTH platforms (user directive 2026-10-06:
   * the navbar must not be opaque; whatever scrolls under it shows through as
   * frosted, watery blur).
   *
   * iOS keeps `UIVisualEffectView`; Android now runs expo-blur's Dimezis view,
   * which on Android 12+ is the GPU `RenderEffectBlur` pipeline — a single
   * bar-sized surface, so the chrome-tier downsampling (4) keeps it cheap.
   * The translucent tint film is the THEME'S colour in both themes (never a
   * fixed dark): the blur dims through it, and the hairline above the bar is
   * 8% light-ink in dark and 8% dark-ink in light. The themed fill also stays
   * under the blur, so a frame the engine hasn't sampled yet never reads as
   * a clear window. */
  const tint = GLASS.tint;
  const idleColor = tint === "dark" ? "rgba(255,255,255,0.5)" : "rgba(22,23,44,0.45)";
  const barBackground =
    tint === "dark" ? "rgba(11,9,23,0.80)" : "rgba(255,255,255,0.86)";


  const countFor = (name: string) => {
    if (name === "dms") return badges.unreadMessages;
    if (name === "notifications") return badges.unreadWhispers + badges.unreadAlerts;
    return 0;
  };

  return (
    <View style={[styles.wrap, { bottom: 0, height: 64 + insets.bottom }]} pointerEvents="box-none">
      <View style={[styles.bar, { paddingBottom: insets.bottom, backgroundColor: barBackground }]}>
        {/* The real blur behind the row of tabs on every platform; the
            translucent `barBackground` above is the tint the effect dims. */}
        <BlurView blurTarget={activeScreenTarget} intensity={68} tint={tint} {...blurProps()} style={StyleSheet.absoluteFill} pointerEvents="none" />

        {ITEMS.map((item) => {
          const index = state.routes.findIndex((route) => route.name === item.name);
          const route = index >= 0 ? state.routes[index] : undefined;
          /* Coins is intentionally a visual dock item: its real destination
             lives in the root stack as a modal, not inside the tab group. */
          if (!route && !item.rootDestination) return null;
          const focused = route ? state.index === index : false;
          return (
            <TabButton
              key={item.name}
              item={item}
              focused={focused}
              badge={countFor(item.name)}
              idleColor={idleColor}
              onPress={() => {
                vibrate("tap");
                if (item.rootDestination) {
                  if (isAppRoute(item.rootDestination)) router.push(item.rootDestination as never);
                  return;
                }
                if (!route || focused || !Object.values(ROUTES).includes(`/(tabs)/${route.name}` as never)) return;
                const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                if (!event.defaultPrevented) {
                  navigation.navigate(route.name);
                }
              }}
            />
          );
        })}
      </View>
    </View>
  );
}

function TabButton({
  item,
  focused,
  badge,
  idleColor,
  onPress,
}: {
  item: typeof ITEMS[number];
  focused: boolean;
  badge: number;
  idleColor: string;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  const iconStyle = useAnimatedStyle(() => ({
    opacity: withTiming(focused ? 1 : 0.85, { duration: 80 }),
  }));


  const indicatorStyle = useAnimatedStyle(() => ({
    opacity: withTiming(focused ? 1 : 0, { duration: 200 }),

  }));

  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.tab, pressed && styles.tabPressed]}
      accessibilityRole="tab"
      accessibilityLabel={item.label}
      accessibilityState={{ selected: focused, disabled: false }}
    >
      <View style={styles.tabInner}>
        <View style={styles.iconSlot}>
          <Animated.View style={iconStyle}>
            {focused ? (
              <MaskedView
                style={styles.iconMask}
                maskElement={<Ionicons name={item.iconOn} size={22} color="black" />}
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
          </Animated.View>
          {item.persistentDot && badge === 0 ? <View style={styles.persistentDot} /> : null}
        </View>

        <Text style={[styles.label, !focused && styles.labelIdle]} numberOfLines={1}>
          {item.label}
        </Text>

        <Animated.View style={[styles.indicator, indicatorStyle]}>
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        {badge > 0 && (
          // `.app-tabbar-count`: a solid accent-pink chip with white digits.
          // A ramp belongs to the app's buttons, not to a counter.
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{badge > 9 ? "9+" : badge}</Text>
          </View>
        )}
      </View>
    </Pressable>
  );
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
      borderTopColor: GLASS.tint === "dark" ? "rgba(255,255,255,0.08)" : "rgba(22,23,44,0.08)",
      /* The tint film + (iOS) the blur live inside this clipped frame;
         Android's stack property is left at its default — declaring it
         explicitly only ever tripped the opaque-control audit. */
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
    badgeText: { color: "#FFFFFF", fontSize: 8, fontWeight: "900" },
  });
