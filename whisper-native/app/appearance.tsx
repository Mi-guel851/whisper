import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import React from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { FadeInDown } from "react-native-reanimated";

import { Screen } from "@/components/Screen";
import { BackButton } from "@/components/ui/BackButton";
import { COLORS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { useTheme } from "@/lib/ThemeProvider";
import { FrostPanel } from "@/components/glass";

/**
 * WHISPER NATIVE 3.0 — Appearance Screen
 * Theme rows are liquid-glass interactive panels; the active row keeps its ring.
 */

const THEMES = [
  { id: "dark", name: "Deep Dark", swatch: ["#000000", "#111114", "#8B5CF6"] },
  { id: "mono", name: "Black & White", swatch: ["#000000", "#16181C", "#FFFFFF"] },
  { id: "light", name: "Luminous", swatch: ["#F2F4FB", "#FFFFFF", "#6D3FE0"] },
  { id: "system", name: "Follow the device", swatch: ["#000000", "#8B5CF6", "#F2F4FB"] },
];

export default function Appearance() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { themeId, setThemeId } = useTheme();

  return (
    <Screen edges={["top", "left", "right"]}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        <View style={styles.header}>
          <BackButton onPress={() => router.back()} />
          <Text style={styles.headerTitle}>APPEARANCE</Text>
        </View>

        <Text style={styles.sectionTitle}>Choose a theme</Text>

        <View style={styles.list}>
          {THEMES.map((t, idx) => {
            const active = t.id === themeId;
            return (
              <Animated.View key={t.id} entering={FadeInDown.delay(idx * 100).springify()}>
                <Pressable onPress={() => setThemeId(t.id as any)} style={styles.themeItemWrap}>
                  <FrostPanel variant="interactive" style={[styles.themeItem, active && styles.themeItemActive]}>
                    <View style={styles.swatch}>
                      {t.swatch.map((c, i) => (
                        <View key={i} style={[styles.swatchPart, { backgroundColor: c }]} />
                      ))}
                    </View>
                    <Text style={styles.themeName}>{t.name}</Text>
                    {active && (
                      <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={styles.check}>
                        <Ionicons name="checkmark" size={16} color={COLORS.contrast} />
                      </LinearGradient>
                    )}
                  </FrostPanel>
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
  headerTitle: { color: COLORS.text, fontSize: 13, fontWeight: "900", letterSpacing: 1.5 },
  sectionTitle: { color: COLORS.muted, fontSize: 12, fontWeight: "800", textTransform: "uppercase", letterSpacing: 1, marginBottom: 16 },
  list: { gap: 12 },
  themeItemWrap: { borderRadius: 20, overflow: "hidden" },
  themeItem: { flexDirection: "row", alignItems: "center", padding: 16, gap: 16, borderWidth: 1, borderColor: COLORS.border },
  themeItemActive: { borderColor: COLORS.cyan, borderWidth: 2 },
  swatch: { width: 48, height: 48, borderRadius: 12, overflow: "hidden", flexDirection: "row", borderWidth: 1, borderColor: COLORS.borderStrong },
  swatchPart: { flex: 1 },
  themeName: { flex: 1, color: COLORS.text, fontSize: 16, fontWeight: "700" },
  check: { width: 28, height: 28, borderRadius: 14, alignItems: "center", justifyContent: "center" },
});
