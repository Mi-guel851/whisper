import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { FadeInDown } from "react-native-reanimated";

import { Screen } from "@/components/Screen";
import { COLORS, RADIUS, useStyles, GRADIENT_COLORS, GLASS } from "@/lib/theme";
import { useTheme } from "@/lib/ThemeProvider";

/**
 * WHISPER NATIVE 3.0 — Appearance Screen
 * Premium theme selection with frosted glass.
 */

const THEMES = [
  { id: "dark", name: "Deep Dark", swatch: ["#000000", "#111114", "#8B5CF6"] },
  { id: "light", name: "Luminous", swatch: ["#F2F4FB", "#FFFFFF", "#6D3FE0"] },
];

export default function Appearance() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { themeId, setThemeId } = useTheme();

  return (
    <Screen edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} style={styles.backBtn} hitSlop={10}>
            <BlurView intensity={40} tint="dark" experimentalBlurMethod={BLUR_METHOD} style={styles.backBlur}>
              <Ionicons name="chevron-back" size={20} color="#FFFFFF" />
            </BlurView>
          </Pressable>
          <Text style={styles.headerTitle}>APPEARANCE</Text>
        </View>

        <Text style={styles.sectionTitle}>Choose a theme</Text>

        <View style={styles.list}>
          {THEMES.map((t, idx) => {
            const active = t.id === themeId;
            return (
              <Animated.View key={t.id} entering={FadeInDown.delay(idx * 100).springify()}>
                <Pressable onPress={() => setThemeId(t.id as any)} style={styles.themeItemWrap}>
                  <BlurView intensity={70} tint="dark" experimentalBlurMethod={BLUR_METHOD} style={[styles.themeItem, active && styles.themeItemActive]}>
                    <View style={styles.swatch}>
                      {t.swatch.map((c, i) => (
                        <View key={i} style={[styles.swatchPart, { backgroundColor: c }]} />
                      ))}
                    </View>
                    <Text style={styles.themeName}>{t.name}</Text>
                    {active && (
                      <LinearGradient colors={GRADIENT_COLORS} style={styles.check}>
                        <Ionicons name="checkmark" size={16} color="#000000" />
                      </LinearGradient>
                    )}
                  </BlurView>
                </Pressable>
              </Animated.View>
            );
          })}
        </View>
      </ScrollView>
    </Screen>
  );
}

const makeStyles = () => StyleSheet.create({
  scroll: { padding: 24, paddingBottom: 120 },
  header: { flexDirection: "row", alignItems: "center", gap: 12, marginBottom: 32 },
  backBtn: { borderRadius: 20, overflow: "hidden" },
  backBlur: { width: 40, height: 40, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.1)" },
  headerTitle: { color: "#FFFFFF", fontSize: 13, fontWeight: "900", letterSpacing: 1.5 },
  sectionTitle: { color: "rgba(255,255,255,0.5)", fontSize: 12, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1, marginBottom: 16 },
  list: { gap: 12 },
  themeItemWrap: { borderRadius: 20, overflow: "hidden" },
  themeItem: { flexDirection: "row", alignItems: "center", padding: 16, gap: 16, backgroundColor: "rgba(255,255,255,0.07)", borderWidth: 1, borderColor: "rgba(255,255,255,0.13)" },
  themeItemActive: { borderColor: "rgba(255,255,255,0.4)", borderWidth: 2 },
  swatch: { width: 48, height: 48, borderRadius: 12, overflow: "hidden", flexDirection: "row" },
  swatchPart: { flex: 1 },
  themeName: { flex: 1, color: "#FFFFFF", fontSize: 16, fontWeight: "700" },
  check: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
