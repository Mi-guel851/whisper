import React, { useEffect } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withTiming, Easing } from "react-native-reanimated";
import { FEED_REACTIONS, pickerOrder, type FeedReaction } from "../../../shared/feedReactions";
import { COLORS, useStyles } from "@/lib/theme";
import { vibrate } from "@/lib/haptics";

/**
 * The reaction tray on native — the same five kinds, the same hold gesture and
 * the same rule as web: the tap is the like, the hold is the vocabulary.
 *
 * It is an overlay row pinned under the action bar rather than a modal sheet. A
 * sheet would take the whole screen to answer "which of five" and would put the
 * whisper out of sight while the reader decides how it made them feel.
 *
 * The pop runs on Reanimated's `Animated` (the app's rule for anything on a
 * repeated path — see tests/native-migration-invariants.test.mjs), and the
 * palette is read through `useStyles` so a theme change repaints the tray
 * instead of waiting for a relaunch.
 *
 * Accessibility: every option is a real radio with a label and a checked state,
 * so a screen-reader user picks a reaction by name instead of by emoji read-out.
 */

type FeedReactionTrayProps = {
  current: FeedReaction | null;
  reducedMotion?: boolean;
  onPick: (reaction: FeedReaction | null) => void;
  onClose: () => void;
};

export function FeedReactionTray({ current, reducedMotion = false, onPick, onClose }: FeedReactionTrayProps) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(reducedMotion ? 1 : 0);

  useEffect(() => {
    progress.value = reducedMotion ? 1 : withTiming(1, { duration: 170, easing: Easing.out(Easing.cubic) });
  }, [progress, reducedMotion]);

  const trayStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: 0.86 + 0.14 * progress.value }],
  }));

  return (
    <Animated.View style={[styles.tray, trayStyle]}>
      {pickerOrder(current).map((kind) => {
        const meta = FEED_REACTIONS.find((reaction) => reaction.kind === kind)!;
        const selected = current === kind;
        return (
          <Pressable
            key={kind}
            accessibilityRole="radio"
            accessibilityState={{ checked: selected }}
            accessibilityLabel={selected ? `${meta.label}, selected` : meta.label}
            onPress={() => {
              vibrate();
              onPick(selected ? null : kind);
            }}
            style={({ pressed }) => [styles.option, selected && styles.optionSelected, pressed && styles.optionPressed]}
            hitSlop={6}
          >
            <Text style={styles.emoji}>{meta.emoji}</Text>
          </Pressable>
        );
      })}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close reactions"
        onPress={onClose}
        style={styles.dismiss}
        hitSlop={8}
      >
        <Text style={styles.dismissText}>✕</Text>
      </Pressable>
    </Animated.View>
  );
}

/* A factory, not a module-scope sheet: the tray must repaint when the palette
   changes (tests/theme-live-updates.test.mjs). No drop shadow — controls in this
   app are flat, and the hairline is the separation
   (tests/native-flat-controls.test.mjs). */
const makeStyles = () =>
  StyleSheet.create({
    tray: {
      flexDirection: "row",
      alignItems: "center",
      alignSelf: "flex-start",
      gap: 2,
      paddingHorizontal: 6,
      paddingVertical: 4,
      marginTop: 4,
      borderRadius: 999,
      backgroundColor: COLORS.surfaceSolid,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: COLORS.border,
    },
    option: {
      width: 36,
      height: 36,
      alignItems: "center",
      justifyContent: "center",
      borderRadius: 18,
    },
    optionSelected: { backgroundColor: COLORS.cyanSoft },
    optionPressed: { opacity: 0.7 },
    emoji: { fontSize: 19 },
    dismiss: { width: 28, height: 36, alignItems: "center", justifyContent: "center" },
    dismissText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
  });
