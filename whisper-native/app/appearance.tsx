import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import React, { useCallback } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { FadeInDown } from "react-native-reanimated";

import { Screen } from "@/components/Screen";
import { BackButton } from "@/components/ui/BackButton";
import { FrostPanel } from "@/components/glass";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { useTheme } from "@/lib/ThemeProvider";
import { useSession } from "@/lib/session";
import { vibrate } from "@/lib/haptics";
import { THEME_CHOICES, type ThemeChoiceId } from "@/lib/themeChoices";

/**
 * WHISPER NATIVE 3.0 — Appearance
 *
 * The website's picker, drawn for a phone: the same four themes in the same
 * order with the same three-band swatches ("System · Light · Dark · Black &
 * White"), the active one cradled in the brand gradient ring with a gradient
 * check, and a device-local footnote that says who a pick belongs to.
 *
 * Two rules this screen keeps:
 *
 *  1. THE LIST IS NOT LOCAL. `THEME_CHOICES` (lib/themeChoices.ts) is the one
 *     native copy of the picker, and it is pinned to the web's `lib/themes.ts`
 *     by tests, so neither client can quietly rename or reorder a theme again.
 *     The name is display copy; the id is the stored preference and is handed
 *     straight to `setThemeId`, never remapped.
 *  2. THE PICK BELONGS TO THE DEVICE. Tapping a row paints every screen
 *     immediately, signed in or out — `setThemeId` owns persistence and the
 *     account mirror, so this screen never blocks a choice on a network read.
 */
export default function Appearance() {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { themeId, setThemeId } = useTheme();
  const { userId } = useSession();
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
          <BackButton onPress={() => router.back()} />
          <Text style={styles.headerTitle}>APPEARANCE</Text>
        </View>

        <View style={styles.intro}>
          <Text style={styles.title}>Choose a theme</Text>
          <Text style={styles.subtitle}>One tap repaints every screen. Dark is only what a device that was never asked shows.</Text>
        </View>

        <View style={styles.list} accessibilityRole="radiogroup" accessibilityLabel="Theme">
          {THEME_CHOICES.map((choice, index) => {
            const active = choice.id === themeId;
            return (
              <Animated.View key={choice.id} entering={FadeInDown.delay(index * 70).springify().damping(18)}>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${choice.name} theme`}
                  onPress={() => choose(choice.id)}
                  style={({ pressed }) => [styles.rowWrap, pressed && styles.rowWrapPressed]}
                >
                  {/* The active ring is the brand ramp painted UNDER the row;
                      the row itself is opaque, so only the 1.5dp inset shows —
                      a gradient hairline instead of a flat accent border. */}
                  {active ? (
                    <LinearGradient
                      colors={GRADIENT_COLORS}
                      start={GRADIENT_START}
                      end={GRADIENT_END}
                      style={StyleSheet.absoluteFill}
                      pointerEvents="none"
                    />
                  ) : null}
                  <FrostPanel variant="interactive" style={[styles.row, active && styles.rowActive]}>
                    <View style={[styles.swatch, active && styles.swatchActive]}>
                      {choice.swatch.map((color, band) => (
                        <View key={band} style={[styles.swatchBand, { backgroundColor: color }]} />
                      ))}
                    </View>

                    <View style={styles.copy}>
                      <Text style={styles.name} numberOfLines={1}>
                        {choice.name}
                      </Text>
                      <Text style={styles.blurb} numberOfLines={2}>
                        {choice.blurb}
                      </Text>
                    </View>

                    {active ? (
                      <LinearGradient
                        colors={GRADIENT_COLORS}
                        start={GRADIENT_START}
                        end={GRADIENT_END}
                        style={styles.check}
                      >
                        <Ionicons name="checkmark" size={15} color={COLORS.contrast} />
                      </LinearGradient>
                    ) : (
                      <View style={styles.checkIdle} />
                    )}
                  </FrostPanel>
                </Pressable>
              </Animated.View>
            );
          })}
        </View>

        {/* Where the pick lives — the web's signed-out note, and the signed-in
            answer to the question it implies. Nothing here gates the picker. */}
        <FrostPanel variant="subtle" style={styles.note}>
          <View style={styles.noteIcon}>
            <Ionicons
              name={signedIn ? "cloud-done-outline" : "phone-portrait-outline"}
              size={16}
              color={COLORS.violet}
            />
          </View>
          <View style={styles.noteCopy}>
            <Text style={styles.noteTitle}>
              {signedIn ? "On this phone and your account" : "On this phone, signed in or out"}
            </Text>
            <Text style={styles.noteBody}>
              {signedIn
                ? "Your theme is copied to your account, so a new phone opens the way you left this one."
                : "Your theme stays put while you are signed out. Sign in and Whisper copies the pick to your account."}
            </Text>
          </View>
        </FrostPanel>
      </ScrollView>
    </Screen>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    scroll: { paddingHorizontal: 18, paddingTop: 8 },
    header: { flexDirection: "row", alignItems: "center", gap: 12 },
    headerTitle: { color: COLORS.text, fontSize: 13, fontWeight: "800", letterSpacing: 1.2 },
    intro: { marginTop: 26, marginBottom: 18, gap: 6 },
    title: { color: COLORS.text, fontSize: 23, fontWeight: "900", letterSpacing: -0.4 },
    subtitle: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18 },
    list: { gap: 10 },
    rowWrap: { borderRadius: RADIUS.xl + 3, padding: 1.5, backgroundColor: "transparent" },
    rowWrapPressed: { opacity: 0.9 },
    row: {
      flexDirection: "row",
      alignItems: "center",
      gap: 14,
      paddingVertical: 13,
      paddingHorizontal: 14,
      borderRadius: RADIUS.xl,
      borderWidth: 0,
      backgroundColor: COLORS.surfaceSolid,
    },
    rowActive: { backgroundColor: GLASS.card.bg },
    swatch: {
      width: 50,
      height: 50,
      borderRadius: 14,
      overflow: "hidden",
      flexDirection: "row",
      borderWidth: StyleSheet.hairlineWidth * 2,
      borderColor: COLORS.borderStrong,
    },
    swatchActive: { borderColor: "rgba(255,255,255,0.22)" },
    swatchBand: { flex: 1, height: "100%" },
    copy: { flex: 1, minWidth: 0, gap: 3 },
    name: { color: COLORS.text, fontSize: 15.5, fontWeight: "800", letterSpacing: -0.1 },
    blurb: { color: COLORS.muted, fontSize: 12, lineHeight: 16 },
    check: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
    checkIdle: {
      width: 24,
      height: 24,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: COLORS.borderStrong,
    },
    note: {
      marginTop: 18,
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 11,
      padding: 14,
      borderRadius: RADIUS.lg,
    },
    noteIcon: {
      width: 28,
      height: 28,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.cyanSoft,
    },
    noteCopy: { flex: 1, minWidth: 0, gap: 3 },
    noteTitle: { color: COLORS.text, fontSize: 13, fontWeight: "800" },
    noteBody: { color: COLORS.muted, fontSize: 12, lineHeight: 17 },
  });
