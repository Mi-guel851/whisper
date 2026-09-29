import { useState } from "react";
import { BlurView } from "expo-blur";
import { NAV_BLUR_METHOD } from "@/lib/blur";
import { router, withLayoutContext } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import MaskedView from "@react-native-masked-view/masked-view";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { createBottomTabNavigator, type BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";

import { useBadges } from "@/lib/badges";
import { vibrate } from "@/lib/haptics";
import { GhostMark } from "@/components/Logo";
import { COLORS, GRADIENT_COLORS, useStyles, SPRINGS, GLASS } from "@/lib/theme";

/**
 * WHISPER NATIVE 3.0 — Full-bleed Glass Tab Bar
 * Matches the reference phone dock: six destinations, a safe-area-aware glass
 * film, and spring feedback without a floating side margin.
 */

const { Navigator } = createBottomTabNavigator();
const BottomTabs = withLayoutContext(Navigator);

export default function TabsLayout() {
  return (
    <BottomTabs
      initialRouteName="feed"
      screenOptions={{ headerShown: false, animation: "shift" }}
      tabBar={(props) => <GlassTabBar {...props} />}
    >
       <BottomTabs.Screen name="feed" />
       <BottomTabs.Screen name="discover" />
       <BottomTabs.Screen name="dms" />
       <BottomTabs.Screen name="notifications" />
       <BottomTabs.Screen name="profile" />
    </BottomTabs>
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
  /** Coins is a root modal rather than a nested tab route, but it still owns
      the sixth slot in the native dock, matching the reference navigation. */
  rootDestination?: string;
  /** The Whispers tab keeps the web dock's persistent activity dot. */
  persistentDot?: boolean;
}[] = [
  { name: "feed", label: "Home", iconOn: "home", iconOff: "home-outline" },
  { name: "discover", label: "Discover", iconOn: "compass", iconOff: "compass-outline" },
  { name: "dms", label: "Inbox", iconOn: "chatbubble-ellipses", iconOff: "chatbubble-ellipses-outline" },
  { name: "notifications", label: "Whispers", iconOn: "notifications", iconOff: "notifications-outline", ghostWhenIdle: true, persistentDot: true },
  { name: "profile", label: "Profile", iconOn: "person", iconOff: "person-outline" },
  { name: "coins", label: "Coins", iconOn: "diamond", iconOff: "diamond-outline", rootDestination: "/coins" },
];

function GlassTabBar({ state, navigation }: BottomTabBarProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const badges = useBadges();
  /* The bar is frosted glass in both themes: dark ink over a light wash, the
     way the web's bottom navigation reads in light mode. */
  const tint = GLASS.tint;
  const idleColor = tint === "dark" ? "rgba(255,255,255,0.5)" : "rgba(22,23,44,0.45)";
  const barBackground = tint === "dark" ? COLORS.backgroundElevated : COLORS.surfaceSolid;

  const countFor = (name: string) => {
    if (name === "dms") return badges.unreadMessages;
    if (name === "notifications") return badges.unreadWhispers + badges.unreadAlerts;
    return 0;
  };

  return (
    <View style={[styles.wrap, { bottom: 0, height: 64 + insets.bottom }]} pointerEvents="box-none">
      <BlurView
        intensity={GLASS.tabBar.intensity}
        tint={GLASS.tint}
        experimentalBlurMethod={NAV_BLUR_METHOD}
        style={[styles.bar, { paddingBottom: insets.bottom, backgroundColor: barBackground }]}
      >
        <View style={[styles.overlay, { backgroundColor: barBackground }]} />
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
                  router.push(item.rootDestination as never);
                  return;
                }
                if (!route || focused) return;
                const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                if (!event.defaultPrevented) {
                  navigation.navigate(route.name);
                }
              }}
            />
          );
        })}
      </BlurView>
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
  const scale = useSharedValue(1);

  const iconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: withSpring(focused ? 1.15 : 1, SPRINGS.bouncy) }],
  }));

  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));

  const indicatorStyle = useAnimatedStyle(() => ({
    opacity: withTiming(focused ? 1 : 0, { duration: 200 }),
    transform: [{ scaleX: withSpring(focused ? 1 : 0, SPRINGS.snappy) }],
  }));

  return (
    <Pressable
      onPressIn={() => { scale.value = withSpring(0.92, SPRINGS.snappy); }}
      onPressOut={() => { scale.value = withSpring(1, SPRINGS.snappy); }}
      onPress={onPress}
      style={styles.tab}
      accessibilityRole="tab"
      accessibilityLabel={item.label}
      accessibilityState={{ selected: focused, disabled: false }}
    >
      <Animated.View style={[styles.tabInner, pressStyle]}>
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
      </Animated.View>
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
      borderTopWidth: 1,
      borderTopColor: GLASS.border,
      overflow: "hidden",
    },
    overlay: {
      ...StyleSheet.absoluteFillObject,
    },
    tab: { flex: 1, height: "100%", alignItems: "center", justifyContent: "center" },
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
