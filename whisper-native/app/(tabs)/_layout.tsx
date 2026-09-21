import { useState } from "react";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { withLayoutContext } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import MaskedView from "@react-native-masked-view/masked-view";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { createBottomTabNavigator, type BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";

import { useBadges } from "@/lib/badges";
import { vibrate } from "@/lib/haptics";
import TermsModal from "@/components/TermsModal";
import { GhostMark } from "@/components/Logo";
import { COLORS, RADIUS, useStyles, GRADIENT_COLORS, SPRINGS, GLASS } from "@/lib/theme";

/**
 * WHISPER NATIVE 3.0 — Floating Glass Tab Bar
 * Spec compliant: 14px margins, BlurView intensity 90, Spring bounce animations.
 */

const { Navigator } = createBottomTabNavigator();
const BottomTabs = withLayoutContext(Navigator);

export default function TabsLayout() {
  return (
    <BottomTabs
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
}[] = [
  { name: "feed", label: "Home", iconOn: "home", iconOff: "home-outline" },
  { name: "discover", label: "Discover", iconOn: "compass", iconOff: "compass-outline" },
  { name: "dms", label: "Inbox", iconOn: "chatbubble-ellipses", iconOff: "chatbubble-ellipses-outline" },
  { name: "notifications", label: "Whispers", iconOn: "notifications", iconOff: "notifications-outline", ghostWhenIdle: true },
  { name: "profile", label: "Profile", iconOn: "person", iconOff: "person-outline" },
];

function GlassTabBar({ state, navigation }: BottomTabBarProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const badges = useBadges();
  /* The bar is frosted glass in both themes: dark ink over a light wash, the
     way the web's bottom navigation reads in light mode. */
  const tint = GLASS.tint;
  const idleColor = tint === "dark" ? "rgba(255,255,255,0.5)" : "rgba(22,23,44,0.45)";

  const countFor = (name: string) => {
    if (name === "dms") return badges.unreadMessages;
    if (name === "notifications") return badges.unreadWhispers + badges.unreadAlerts;
    return 0;
  };

  return (
    <View style={[styles.wrap, { bottom: Math.max(insets.bottom, 14) }]} pointerEvents="box-none">
      <BlurView intensity={GLASS.tabBar.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={styles.bar}>
        <View style={[styles.overlay, { backgroundColor: GLASS.tabBar.bg }]} />
        {state.routes.map((route, index) => {
          const item = ITEMS.find((c) => c.name === route.name);
          if (!item) return null;
          const focused = state.index === index;
          return (
            <TabButton
              key={route.key}
              item={item}
              focused={focused}
              badge={countFor(item.name)}
              idleColor={idleColor}
              onPress={() => {
                vibrate("tap");
                const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) {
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
    >
      <Animated.View style={[styles.tabInner, pressStyle]}>
        <Animated.View style={iconStyle}>
          {focused ? (
            <MaskedView
              style={styles.iconMask}
              maskElement={<Ionicons name={item.iconOn} size={22} color="black" />}
            >
              <LinearGradient
                colors={GRADIENT_COLORS}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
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

        <Text style={[styles.label, { color: focused ? COLORS.text : idleColor }]}>
          {item.label}
        </Text>

        <Animated.View style={[styles.indicator, indicatorStyle]}>
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>

        {badge > 0 && (
          <View style={styles.badge}>
            <LinearGradient colors={["#EC4899", "#D946EF"]} style={styles.badgeGradient}>
              <Text style={styles.badgeText}>{badge > 9 ? "9+" : badge}</Text>
            </LinearGradient>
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
      left: 14,
      right: 14,
      height: 64,
      zIndex: 100,
    },
    bar: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-around",
      borderRadius: 28,
      borderWidth: 1,
      borderColor: GLASS.tabBar.bg === GLASS.border ? GLASS.border : "rgba(255,255,255,0.13)",
      overflow: "hidden",
    },
    overlay: {
      ...StyleSheet.absoluteFillObject,
    },
    tab: { flex: 1, height: "100%", alignItems: "center", justifyContent: "center" },
    tabInner: { alignItems: "center", gap: 2 },
    iconMask: { width: 22, height: 22 },
    label: { fontSize: 9, fontWeight: "700" },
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
      borderColor: GLASS.tint === "dark" ? "#000000" : "rgba(255,255,255,0.9)",
    },
    badgeGradient: { flex: 1, alignItems: "center", justifyContent: "center", paddingHorizontal: 3 },
    badgeText: { color: "#FFFFFF", fontSize: 8, fontWeight: "900" },
  });
