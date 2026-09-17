import { useState } from "react";
import { BlurView } from "expo-blur";
import { withLayoutContext } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { createBottomTabNavigator, type BottomTabBarProps } from "@react-navigation/bottom-tabs";

import { TabIcon } from "@/components/TabIcon";
import { useBadges } from "@/lib/badges";
import { vibrate } from "@/lib/haptics";
import TermsModal from "@/components/TermsModal";
import { COLORS, GLASS, GLASS_LEVELS, NAV, RADIUS, useStyles } from "@/lib/theme";
import { GRADIENT_COLORS } from "@/lib/theme";

/**
 * WHISPER NATIVE 2.0 — Premium Navigation (§13, §5, §32)
 * Glass bottom tab bar: Level 1 glass, active gradient pill, subtle glow,
 * safe-area aware, smooth tab transitions, badge, haptic, NOT overcrowded.
 */

const { Navigator } = createBottomTabNavigator();
const BottomTabs = withLayoutContext(Navigator);

export default function TabsLayout() {
  return <BottomTabs screenOptions={{ headerShown: false, animation: "shift" }} tabBar={(props) => <GlassTabBar {...props} />} />;
}

const ITEMS = [
  { name: "feed", label: "Feed" },
  { name: "dms", label: "DMs" },
  { name: "notifications", label: "Alerts" },
  { name: "profile", label: "Profile" },
] as const;

let termsShownThisLaunch = false;
function termsShownThisSession() {
  if (termsShownThisLaunch) return true;
  termsShownThisLaunch = true;
  return false;
}

function GlassTabBar({ state, navigation }: BottomTabBarProps) {
  const [showTerms, setShowTerms] = useState(() => termsShownThisSession());
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const badges = useBadges();

  const countFor = (name: string) => {
    if (name === "dms") return badges.unreadMessages;
    if (name === "notifications") return badges.unreadWhispers + badges.unreadAlerts;
    return 0;
  };

  return (
    <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 12) }]} pointerEvents="box-none">
      {/* Outer glow — subtle premium depth */}
      <View style={styles.glow} pointerEvents="none" />
      <BlurView intensity={GLASS_LEVELS.subtle.blurIntensity} tint={GLASS.tint} style={styles.bar}>
        {/* Top sheen */}
        <View style={styles.sheen} pointerEvents="none" />
        {state.routes.map((route, index) => {
          const item = ITEMS.find((c) => c.name === route.name);
          if (!item) return null;
          const focused = state.index === index;
          return (
            <TabButton
              key={route.key}
              name={item.name}
              label={item.label}
              focused={focused}
              badge={countFor(item.name)}
              onPress={() => {
                try { vibrate("tap"); } catch {}
                const event = navigation.emit({ type: "tabPress", target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) {
                  // Use navigate for stack-aware history — fixes back button exiting app
                  (navigation as any).navigate(route.name, route.params);
                } else if (focused) {
                  // Tap active tab → scroll to top is handled by screen; no navigation
                }
              }}
            />
          );
        })}
      </BlurView>
      {showTerms ? <TermsModal onAccept={() => setShowTerms(false)} /> : null}
    </View>
  );
}

function TabButton({
  name,
  label,
  focused,
  badge,
  onPress,
}: {
  name: (typeof ITEMS)[number]["name"];
  label: string;
  focused: boolean;
  badge: number;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(focused ? 1 : 0);
  const scale = useSharedValue(1);

  React.useEffect(() => {
    progress.value = withTiming(focused ? 1 : 0, { duration: 220, easing: Easing.out(Easing.cubic) });
  }, [focused, progress]);

  const pillStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.90 + progress.value * 0.10 }],
  }));
  const iconStyle = useAnimatedStyle(() => ({ transform: [{ scale: 1 + progress.value * 0.04 }] }));

  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={label}
      onPressIn={() => { scale.value = withSpring(0.93, { damping: 16, stiffness: 300 }); }}
      onPressOut={() => { scale.value = withSpring(1, { damping: 14, stiffness: 240 }); }}
      onPress={onPress}
      style={styles.tab}
      hitSlop={6}
    >
      <Animated.View style={[styles.tabInner, { transform: [{ scale: scale.value }] } as any]}>
        <View style={styles.iconWrap}>
          <Animated.View style={[styles.pill, pillStyle]}>
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.pillGradient} />
          </Animated.View>
          <Animated.View style={iconStyle}>
            <TabIcon name={name === "feed" ? "Feed" : name === "dms" ? "DMs" : name === "notifications" ? "Notifications" : "Profile"} focused={focused} />
          </Animated.View>
          {badge > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{badge > 9 ? "9+" : badge}</Text>
            </View>
          )}
        </View>
        <Text style={[styles.label, { color: focused ? COLORS.text : COLORS.muted }]}>{label}</Text>
        {/* Active indicator dot */}
        <View style={[styles.dot, { opacity: focused ? 1 : 0 }]} />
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
      bottom: 0,
      paddingHorizontal: 14,
      paddingTop: 8,
    },
    glow: {
      position: "absolute",
      left: 10,
      right: 10,
      bottom: 10,
      height: 72,
      borderRadius: RADIUS.xxl,
      backgroundColor: "rgba(0,0,0,0.22)",
      opacity: 0.6,
    },
    bar: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      borderRadius: RADIUS.xxl,
      borderWidth: 1,
      borderColor: GLASS.border,
      backgroundColor: GLASS.tint === "dark" ? "rgba(10,10,14,0.72)" : "rgba(255,255,255,0.86)",
      paddingHorizontal: 8,
      paddingVertical: 10,
      overflow: "hidden",
    },
    sheen: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 1,
      backgroundColor: "rgba(255,255,255,0.08)",
    },
    tab: { flex: 1, alignItems: "center" },
    tabInner: { alignItems: "center", gap: 2 },
    iconWrap: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
    pill: { ...StyleSheet.absoluteFillObject, borderRadius: 16, overflow: "hidden" },
    pillGradient: { flex: 1, borderRadius: 16 },
    badge: {
      position: "absolute",
      top: -1,
      right: -2,
      minWidth: 18,
      height: 18,
      borderRadius: 9,
      paddingHorizontal: 4,
      backgroundColor: "#EC4899",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1.5,
      borderColor: COLORS.background,
    },
    badgeText: { color: "#FFFFFF", fontSize: 10, fontWeight: "900" },
    label: { fontSize: 10.5, fontWeight: "700", letterSpacing: 0.1 },
    dot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: COLORS.cyan, marginTop: 1 },
  });
