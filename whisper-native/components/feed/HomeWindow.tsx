import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { router } from "expo-router";
import React, { useEffect, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text as RNText, View, useWindowDimensions, type TextProps } from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { GlanceStats, HomeHero, WhisperLinkCard } from "@/components/home";
import { POPUP_BLUR_METHOD, popupScrim } from "@/lib/blur";
import { vibrate } from "@/lib/haptics";
import { COLORS, GLASS, GLASS_LEVELS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { supabase } from "@/lib/supabase";

/**
 * The old home — the web dashboard's hero, glance stats and whisper link —
 * opened from the feed drawer. It slides in as its own window and never
 * replaces the feed, which stays the app's home.
 */

const WINDOW_WIDTH = 390;

function Text(props: TextProps) {
  return <RNText allowFontScaling={false} maxFontSizeMultiplier={1} {...props} />;
}

export function HomeWindow({
  visible,
  onClose,
  userId,
  displayName,
  username,
  question,
  onAnswerQuestion,
}: {
  visible: boolean;
  onClose: () => void;
  userId: string | null;
  displayName?: string | null;
  username?: string | null;
  question: string;
  onAnswerQuestion?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const panelWidth = Math.min(screenWidth, WINDOW_WIDTH);
  const progress = useSharedValue(0);
  const [mounted, setMounted] = useState(visible);
  const [verified, setVerified] = useState(false);

  useEffect(() => {
    let alive = true;
    setVerified(false);
    if (!userId) return () => { alive = false; };
    void supabase.rpc("verified_author_ids", { ids: [userId] }).then(({ data, error }) => {
      if (alive && !error && Array.isArray(data)) setVerified((data as string[]).includes(userId));
    });
    return () => { alive = false; };
  }, [userId]);

  useEffect(() => {
    if (visible) {
      progress.value = 0;
      setMounted(true);
      return;
    }
    progress.value = withTiming(0, { duration: 140, easing: Easing.in(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(setMounted)(false);
    });
    /* THE WATCHDOG — same rule as `lib/popupAnim.ts`.
       Unmounting was only ever triggered by the animation's completion
       callback, so an interrupted close (a theme change recreating the shared
       value, a parent re-render flipping `visible` twice in a frame, the app
       being backgrounded mid-fade) left this window mounted at a partial
       opacity over the feed with its scrim still up and nothing left to
       dismiss it. That is the stuck translucent layer. The timeout is a
       guarantee, not the mechanism: it lands a couple of frames after the real
       fade would have finished, so a healthy close is still animated. */
    const watchdog = setTimeout(() => setMounted(false), 140 + 160);
    return () => clearTimeout(watchdog);
  }, [visible, progress]);

  useEffect(() => {
    if (!mounted || !visible) return;
    progress.value = withTiming(1, { duration: 200, easing: Easing.out(Easing.cubic) });
  }, [mounted, visible, progress]);

  /* The global recipe carries the final alpha, so the fade runs 0 → 1 —
     the old ×0.45 multiplier left the scrim nearly invisible. */
  const scrimStyle = useAnimatedStyle(() => ({ opacity: progress.value }));
  const panelStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - progress.value) * panelWidth }],
  }), [panelWidth]);

  if (!mounted) return null;

  return (
    <Modal transparent visible={mounted} animationType="none" onRequestClose={onClose} statusBarTranslucent>
    <View style={styles.root} pointerEvents="box-none">
      <Animated.View style={[styles.scrim, scrimStyle]}>
        <BlurView intensity={36} tint={GLASS.tint} experimentalBlurMethod={POPUP_BLUR_METHOD} style={StyleSheet.absoluteFill} />
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close home" />
      </Animated.View>
      <Animated.View
        style={[
          styles.panel,
          panelStyle,
          {
            width: panelWidth,
            paddingTop: insets.top,
            borderLeftColor: GLASS.tint === "dark" ? GLASS_LEVELS.strong.borderDark : GLASS_LEVELS.strong.borderLight,
          },
        ]}
      >
        <BlurView
          intensity={GLASS_LEVELS.strong.blurIntensity}
          tint={GLASS.tint}
          experimentalBlurMethod={POPUP_BLUR_METHOD}
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: GLASS.tint === "dark" ? GLASS_LEVELS.strong.backgroundDark : GLASS_LEVELS.strong.backgroundLight,
            },
          ]}
        />
        <View style={styles.bar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close home"
            onPress={() => {
              vibrate("tap");
              onClose();
            }}
            style={({ pressed }) => [styles.close, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name="chevron-back" size={22} color={COLORS.text} />
          </Pressable>
          <Text style={styles.title}>Home</Text>
          <View style={styles.close} />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 24) + 12 }]}
          showsVerticalScrollIndicator={false}
        >
          <HomeHero displayName={displayName} username={username} verified={verified} />
          <Text style={styles.section}>At a glance</Text>
          {userId ? <GlanceStats userId={userId} /> : null}
          <WhisperLinkCard username={username} />

          <View style={styles.prompt}>
            <Text style={styles.promptEyebrow}>DAILY PROMPT</Text>
            <Text style={styles.promptBody}>{question}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Whisper the daily prompt"
              onPress={() => {
                vibrate("tap");
                onAnswerQuestion?.();
                onClose();
                router.push({ pathname: "/create-whisper", params: { prompt: question, topic: "question" } });
              }}
              style={({ pressed }) => [styles.promptButton, pressed && { transform: [{ scale: 0.97 }] }]}
            >
              <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={StyleSheet.absoluteFill} />
              <Text style={styles.promptButtonText}>Whisper it</Text>
            </Pressable>
          </View>
        </ScrollView>
      </Animated.View>
    </View>
    </Modal>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    root: { ...StyleSheet.absoluteFillObject, zIndex: 40 },
    scrim: { ...StyleSheet.absoluteFillObject, backgroundColor: popupScrim(GLASS.tint === "dark") },
    panel: {
      position: "absolute",
      top: 0,
      right: 0,
      bottom: 0,
      borderLeftWidth: StyleSheet.hairlineWidth,
      borderLeftColor: COLORS.border,
      overflow: "hidden",
    },
    bar: {
      height: 54,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      paddingHorizontal: 8,
    },
    close: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
    title: { color: COLORS.text, fontSize: 17, fontWeight: "800" },
    scroll: { flex: 1 },
    content: { paddingHorizontal: 16, paddingTop: 8, gap: 16 },
    section: { color: COLORS.text, fontSize: 19, fontWeight: "900", marginTop: 4 },
    prompt: {
      borderRadius: 24,
      borderWidth: 1,
      borderColor: GLASS.card.border,
      backgroundColor: GLASS.card.bg,
      padding: 18,
      gap: 10,
    },
    promptEyebrow: { color: COLORS.purple, fontSize: 11, fontWeight: "900", letterSpacing: 1.1 },
    promptBody: { color: COLORS.text, fontSize: 16, lineHeight: 22, fontWeight: "800" },
    promptButton: {
      alignSelf: "flex-start",
      height: 44,
      paddingHorizontal: 18,
      borderRadius: RADIUS.pill,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      marginTop: 4,
    },
    promptButtonText: { color: "#FFFFFF", fontSize: 14, fontWeight: "800" },
  });
