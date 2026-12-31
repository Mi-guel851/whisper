import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import React, { useCallback } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";

import { Screen } from "@/components/Screen";
import { COLORS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";
import { useTheme } from "@/lib/ThemeProvider";
import { useUserId } from "@/lib/session";
import { vibrate } from "@/lib/haptics";
import { THEME_CHOICES, type ThemeChoiceId } from "@/lib/themeChoices";

/**
 * Appearance — the web page (app/appearance/page.tsx), ported exactly.
 *
 * Same header, same small uppercase "Choose a theme" eyebrow, same cards:
 * 48dp three-band swatch, name only, a 2dp white/40 ring on the active
 * card and a 24dp gradient check. The signed-out note appears only while
 * signed out, with the web's copy. Nothing native-only is added — the
 * previous screen invented a big title, per-theme blurbs, an always-on
 * footnote and a gradient ring painted as an unclipped absolute-fill
 * layer, whose square corners bled outside the rounded card on device
 * (2026-12-31 screenshot). A border cannot bleed; the ring is a border.
 *
 * The list is not local: THEME_CHOICES is pinned to the web's
 * lib/themes.ts by tests, and the id is handed straight to setThemeId.
 * The pick belongs to the device and is never gated on a session read.
 */
export default function Appearance() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { themeId, setThemeId } = useTheme();
  const userId = useUserId();
  const signedIn = Boolean(userId);

  const choose = useCallback(
    (id: ThemeChoiceId) => {
      if (id === themeId) return;
      vibrate("tap");
      setThemeId(id);
    },
    [setThemeId, themeId]
  );

  return (
    <Screen edges={["top", "left", "right"]}>
      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 16) + 32 }]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={8}
            style={({ pressed }) => [styles.back, pressed && styles.backPressed]}
          >
            <Ionicons name="chevron-back" size={18} color={COLORS.text} />
          </Pressable>
          <Text style={styles.headerTitle}>APPEARANCE</Text>
        </View>

        <Text style={styles.eyebrow}>Choose a theme</Text>

        {!signedIn ? (
          <View style={styles.note}>
            <Text style={styles.noteTitle}>
              Your theme lives on this device, so it stays put signed out.
            </Text>
            <Text style={styles.noteBody}>
              Sign in and Whisper copies the pick to your account, so a new device
              opens the way you left this one — and dark is only what a device that
              was never asked shows.
            </Text>
          </View>
        ) : null}

        <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel="Theme">
          {THEME_CHOICES.map((choice) => {
            const active = choice.id === themeId;
            return (
              <Pressable
                key={choice.id}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${choice.name} theme`}
                onPress={() => choose(choice.id)}
                style={({ pressed }) => [styles.row, active && styles.rowActive, pressed && styles.rowPressed]}
              >
                <View style={styles.swatch}>
                  {choice.swatch.map((color, band) => (
                    <View key={band} style={[styles.swatchBand, { backgroundColor: color }]} />
                  ))}
                </View>
                <Text style={styles.name} numberOfLines={1}>
                  {choice.name}
                </Text>
                {active ? (
                  <LinearGradient
                    colors={GRADIENT_COLORS}
                    start={GRADIENT_START}
                    end={GRADIENT_END}
                    style={styles.check}
                  >
                    <Ionicons name="checkmark" size={14} color={COLORS.contrast} />
                  </LinearGradient>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    /* Web: mx-auto max-w-xl p-6. */
    scroll: { paddingHorizontal: 24, paddingTop: 24 },
    header: { flexDirection: "row", alignItems: "center", gap: 12 },
    /* Web: h-9 w-9 rounded-full bg-white/5, hover:bg-white/10. */
    back: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(255,255,255,0.05)",
    },
    backPressed: { backgroundColor: "rgba(255,255,255,0.10)" },
    /* Web: text-sm font-black tracking-wide. */
    headerTitle: { color: COLORS.text, fontSize: 14, fontWeight: "900", letterSpacing: 0.35 },
    /* Web: mb-4 mt-6 text-xs font-bold uppercase tracking-widest text-gray-500. */
    eyebrow: {
      marginTop: 24,
      marginBottom: 16,
      color: "#6B7280",
      fontSize: 12,
      fontWeight: "700",
      letterSpacing: 1.2,
      textTransform: "uppercase",
    },
    /* Web signed-out panel: rounded-2xl p-5, above the list. */
    note: {
      marginBottom: 12,
      padding: 20,
      borderRadius: 16,
      backgroundColor: COLORS.card,
      borderWidth: 1,
      borderColor: COLORS.border,
    },
    noteTitle: { color: COLORS.text, fontSize: 14, fontWeight: "600" },
    noteBody: { marginTop: 4, color: COLORS.muted, fontSize: 12, lineHeight: 17 },
    /* Web: space-y-3. */
    list: { gap: 12 },
    /* Web card: flex items-center gap-4 rounded-2xl p-4; active ring-2
       ring-white/40 — a clipped border, never a painted layer. */
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 16,
      padding: 16,
      borderRadius: 16,
      backgroundColor: COLORS.card,
      borderWidth: 2,
      borderColor: "transparent",
    },
    rowActive: { borderColor: "rgba(255,255,255,0.4)" },
    rowPressed: { opacity: 0.9 },
    /* Web swatch: h-12 w-12 overflow-hidden rounded-xl border. */
    swatch: {
      width: 48,
      height: 48,
      borderRadius: 12,
      overflow: "hidden",
      flexDirection: "row",
      borderWidth: 1,
      borderColor: COLORS.borderStrong,
    },
    swatchBand: { flex: 1, height: "100%" },
    /* Web: flex-1 font-semibold. */
    name: { flex: 1, minWidth: 0, color: COLORS.text, fontSize: 16, fontWeight: "600" },
    /* Web check: h-6 w-6 rounded-full premium-gradient, Check size 14. */
    check: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center" },
  });
