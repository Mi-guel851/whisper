import { Ionicons } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ConfirmSheet } from "@/components/Sheet";
import { GradientText } from "@/components/GradientText";
import { vibrate } from "@/lib/haptics";
import { useWhisperStreak } from "@/lib/streak";
import { COLORS, GRADIENT_COLORS, GRADIENT_TEXT, useStyles } from "@/lib/theme";

/**
 * STREAK CHIP — the daily check-in, as on the dashboard hero.
 *
 * The flame lights at cycle day 3 (the web's `lit` rule), and an unclaimed day
 * pulls attention with a dot — it disappears the moment they check in, so it
 * can never become a permanent ornament. Check-in is an explicit tap: reading
 * the streak never records a visit.
 */
export function StreakChip() {
  const styles = useStyles(makeStyles);
  const { streak, checkIn, checkingIn, reward, dismissReward } = useWhisperStreak();
  const [rewardOpen, setRewardOpen] = useState(false);

  const handleCheckIn = useCallback(async () => {
    vibrate("tap");
    const earned = await checkIn();
    if (earned) setRewardOpen(true);
  }, [checkIn]);

  if (!streak) return null;

  const lit = streak.cycleDay >= 3;
  const pending = !streak.checkedInToday;

  return (
    <>
      <Pressable
        onPress={() => void handleCheckIn()}
        disabled={checkingIn || streak.checkedInToday}
        style={styles.chip}
        accessibilityRole="button"
        accessibilityLabel={
          streak.checkedInToday
            ? `Checked in — ${streak.cycleDay} day streak`
            : `Check in — day ${streak.cycleDay} of this cycle`
        }
      >
        {pending ? <View style={styles.pendingDot} /> : null}
        <Ionicons name="flame" size={15} color={lit ? GRADIENT_TEXT[0] : COLORS.subtle} />
        <GradientText style={styles.count}>{String(streak.cycleDay)}</GradientText>
        <View style={[styles.checkWrap, streak.checkedInToday && styles.checkDone]}>
          {streak.checkedInToday ? (
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
          ) : null}
          {streak.checkedInToday ? (
            <Text style={[styles.checkText, { color: COLORS.contrast }]}>Done</Text>
          ) : (
            <GradientText style={styles.checkText}>{checkingIn ? "…" : "Check in"}</GradientText>
          )}
        </View>
      </Pressable>

      <ConfirmSheet
        visible={rewardOpen || Boolean(reward)}
        title={`Cycle complete · +${reward?.coins ?? 0} coins`}
        message={`Day ${streak.cycleDay} logged. You finished cycle ${reward?.cycle ?? ""} — the coins are already in your wallet.`}
        confirmLabel="Nice"
        onConfirm={() => {
          setRewardOpen(false);
          dismissReward();
        }}
        onCancel={() => {
          setRewardOpen(false);
          dismissReward();
        }}
      />
    </>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      paddingLeft: 12,
      paddingRight: 6,
      paddingVertical: 6,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: COLORS.border,
      overflow: "hidden",
      backgroundColor: COLORS.card,
    },
    pendingDot: {
      position: "absolute",
      top: 5,
      right: 5,
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: GRADIENT_COLORS[0],
    },
    count: { color: COLORS.text, fontSize: 13, fontWeight: "800", minWidth: 10, textAlign: "center" },
    checkWrap: {
      borderRadius: 999,
      overflow: "hidden",
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: COLORS.surfaceSolid,
    },
    checkDone: { borderColor: "transparent" },
    checkText: { color: COLORS.textSoft, fontSize: 11.5, fontWeight: "800" },
  });
