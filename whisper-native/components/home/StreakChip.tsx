import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { ConfirmSheet } from "@/components/Sheet";
import { BLUR_METHOD } from "@/lib/blur";
import { vibrate } from "@/lib/haptics";
import { useWhisperStreak } from "@/lib/streak";
import { COLORS, GLASS, GRADIENT_COLORS, useStyles } from "@/lib/theme";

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

  if (!streak) return null;

  const lit = streak.cycleDay >= 3;
  const pending = !streak.checkedInToday;

  const handleCheckIn = useCallback(async () => {
    vibrate("tap");
    const earned = await checkIn();
    if (earned) setRewardOpen(true);
  }, [checkIn]);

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
        <BlurView intensity={GLASS.buttonSecondary.intensity} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={StyleSheet.absoluteFill} />
        {pending ? <View style={styles.pendingDot} /> : null}
        <Ionicons name="flame" size={15} color={lit ? "#FB923C" : COLORS.subtle} />
        <Text style={styles.count}>{streak.cycleDay}</Text>
        <View style={[styles.checkWrap, streak.checkedInToday && styles.checkDone]}>
          {streak.checkedInToday ? (
            <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={StyleSheet.absoluteFill} />
          ) : null}
          <Text style={[styles.checkText, streak.checkedInToday && { color: COLORS.contrast }]}>
            {checkingIn ? "…" : streak.checkedInToday ? "Done" : "Check in"}
          </Text>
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
      borderColor: GLASS.card.border,
      overflow: "hidden",
      backgroundColor: GLASS.input.bg,
    },
    pendingDot: {
      position: "absolute",
      top: 5,
      right: 5,
      width: 7,
      height: 7,
      borderRadius: 4,
      backgroundColor: "#FB923C",
    },
    count: { color: COLORS.text, fontSize: 13, fontWeight: "800", minWidth: 10, textAlign: "center" },
    checkWrap: {
      borderRadius: 999,
      overflow: "hidden",
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    checkDone: { borderColor: "transparent" },
    checkText: { color: COLORS.textSoft, fontSize: 11.5, fontWeight: "800" },
  });
