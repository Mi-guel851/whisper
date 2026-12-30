import { borderlessPopupStyle } from "@/lib/popupChrome";
import { cancelAnimation } from "react-native-reanimated";
import { MotionPresence } from "@/components/SpringModal";
import { useCallPriority } from "@/lib/useCallPriority";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { GradientButton } from "@/components/GradientButton";
import { Sheet } from "@/components/Sheet";
import { useSignInGate } from "@/components/SignInPrompt";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { LinearGradient } from "expo-linear-gradient";
import { useCallback, useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from "react-native-reanimated";

import { vibrate } from "@/lib/haptics";
import { useWhisperStreak, type WhisperStreak, type StreakReward } from "@/lib/streak";
import { COLORS, FILLS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, useStyles } from "@/lib/theme";

/**
 * THE DAILY STREAK — the web dashboard's check-in, ported whole.
 *
 * Two surfaces, because the web has two and they do different jobs:
 *
 *   the chip   `components/StreakChip.tsx` — a pill in the welcome card's top
 *              corner: a flame, the cycle day, and either "Check in" (today is
 *              unclaimed) or "Day streak" (today is done). An unclaimed day
 *              carries an amber dot, which disappears the moment it is claimed.
 *
 *   the modal  the web opens `Modal title="Your daily streak"` on tap, and the
 *              check-in button lives *inside* it (`StreakCard`). Nothing is
 *              recorded until that button is pressed — reading the streak never
 *              advances it — and the seven nodes show exactly what is left to
 *              earn, so the payout is legible before it is claimed.
 *
 *   the reward on the check-in that completes a cycle the server reports what it
 *              actually credited, and the celebration sheet announces that
 *              number. Coins that were not confirmed are never announced.
 *
 * Rendering is flat throughout — the chip, the nodes and the meter are solid
 * fills and hairlines, per the native flat-control audit.
 */

/* The web paints the streak in warm oranges and the payout in amber, which is
   the one place in the product the brand ramp does not reach. */
const STREAK_FILL = ["#fb923c", "#ec4899"] as const;
const PAYOUT_FILL = ["#fbbf24", "#f59e0b"] as const;
const METER_FILL = ["#fb923c", "#fbbf24"] as const;
const COIN_MEDALLION = ["#fbbf24", "#f59e0b", "#ea9308"] as const;
const COIN_BURST = ["#fde68a", "#f59e0b"] as const;
const COIN_INK = "#3a2708";

/**
 * What to say about the streak — the web's `subtitleFor`, word for word.
 *
 * Deliberately not congratulatory at 1: "1 day streak! 🔥" on someone's first
 * check-in announces an achievement that has not happened. Every branch is
 * phrased around what happens next, because the panel exists to earn the tap
 * on the button underneath it.
 */
function subtitleFor(streak: WhisperStreak): string {
  const { cycleDay, cycleLength, cycleCoins, checkedInToday, longest, run } = streak;
  const left = Math.max(0, cycleLength - cycleDay);

  if (checkedInToday && left === 0) return `Cycle complete — ${cycleCoins} coins are in your wallet`;
  if (checkedInToday) return `${left} more day${left === 1 ? "" : "s"} to ${cycleCoins} coins`;
  if (cycleDay === 0) {
    return longest === 0 ? "Check in to start your streak" : `Check in to start a fresh ${cycleLength}-day cycle`;
  }
  if (left === 1) return `Check in today for your ${cycleCoins} coins`;
  if (run >= longest && longest > 1) return "This is your longest streak yet";
  return "Check in today to keep it alive";
}

export function StreakChip() {
  const callBusy = useCallPriority();
  const styles = useStyles(makeStyles);
  const { streak, checkIn, checkingIn, reward, dismissReward } = useWhisperStreak();
  const { gate, prompt, signedIn } = useSignInGate();
  const [open, setOpen] = useState(false);

  const close = useCallback(() => setOpen(false), []);

  /* The web closes the panel the moment the write lands so the reward dialog is
     not stacked on top of it. A check-in that did not complete a cycle just
     updates the card in place. */
  const handleCheckIn = useCallback(async () => {
    vibrate("tap");
    const earned = await checkIn();
    if (earned) setOpen(false);
  }, [checkIn]);

  /* Signed in, a chip with no streak yet means the read is still in flight (or
     the migration isn't applied) — the web draws nothing in that window, and so
     does this. Signed *out* is different: the native app can be sitting on a tab
     with no session, and there the chip stays and answers the tap with the
     sign-in prompt, because a daily-return affordance that silently disappears
     is what makes the app feel broken rather than gated. */
  if (!streak && signedIn) return null;

  const cycleDay = streak?.cycleDay ?? 0;
  const lit = cycleDay >= 3;
  const pending = !(streak?.checkedInToday ?? false);

  return (
    <>
      <Pressable
        recordOrigin
        onPress={() => gate("To keep your daily streak", () => {
          vibrate("tap");
          setOpen((value) => !value);
        })}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={
          !streak
            ? "Sign in to check in"
            : pending
              ? `Day ${streak.cycleDay} of ${streak.cycleLength}. Check in`
              : `Day ${streak.cycleDay} of ${streak.cycleLength}. Show progress`
        }
        style={({ pressed }) => [styles.chip, pressed && styles.pressed]}
      >
        {pending ? <View style={styles.pendingDot} /> : null}
        <Ionicons name="flame" size={17} color={lit ? COLORS.warning : COLORS.subtle} />
        {streak ? <Text style={styles.chipDay}>{streak.cycleDay}</Text> : null}
        <Text style={styles.chipLabel}>{pending ? "Check in" : "Day streak"}</Text>
      </Pressable>

      <MotionPresence>{streak ? (
      <Sheet visible={open && !callBusy} onClose={close} title="Your daily streak" variant="center">
        <View style={borderlessPopupStyle(styles.card)}>
          <View style={borderlessPopupStyle(styles.cardHead)}>
            <View style={borderlessPopupStyle([styles.flameTile, lit && styles.flameTileLit])}>
              {lit ? (
                <LinearGradient
                  colors={["rgba(251, 146, 60, 0.28)", "rgba(236, 72, 153, 0.22)"]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={borderlessPopupStyle(StyleSheet.absoluteFill)}
                />
              ) : null}
              <Ionicons name="flame" size={23} color={lit ? COLORS.warning : COLORS.subtle} />
            </View>

            <View style={borderlessPopupStyle(styles.cardCopy)}>
              <View style={borderlessPopupStyle(styles.dayRow)}>
                <Text style={styles.dayNumber} allowFontScaling={false}>{streak.cycleDay}</Text>
                <Text style={styles.dayTotal}>
                  / {streak.cycleLength} day{streak.cycleLength === 1 ? "" : "s"}
                </Text>
              </View>
              <Text style={styles.subtitle}>{subtitleFor(streak)}</Text>
            </View>

            {streak.longest >= 3 ? (
              <View style={borderlessPopupStyle(styles.trophy)}>
                <Ionicons name="trophy" size={10} color={COLORS.warning} />
                <Text style={styles.trophyText} allowFontScaling={false}>{streak.longest}</Text>
              </View>
            ) : null}
          </View>

          {/* The cycle, one node per day: seven nodes say "four more taps", which
              is the number that motivates the fifth. The last node is the payout,
              so it carries the coin rather than being a dot that happens to be
              last. */}
          <View style={borderlessPopupStyle(styles.nodes)} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {Array.from({ length: Math.max(1, streak.cycleLength) }, (_, index) => {
              const day = index + 1;
              const done = day <= streak.cycleDay;
              const isPayout = day === streak.cycleLength;

              if (isPayout) {
                return (
                  <View key={day} style={borderlessPopupStyle([styles.node, done ? styles.nodePayoutDone : styles.nodeEmpty])}>
                    {done ? (
                      <LinearGradient colors={PAYOUT_FILL} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
                    ) : null}
                    <Ionicons name="cash-outline" size={12} color={done ? COIN_INK : COLORS.subtle} />
                  </View>
                );
              }
              if (done) {
                return (
                  <View key={day} style={borderlessPopupStyle([styles.node, styles.nodeDone])}>
                    <LinearGradient colors={STREAK_FILL} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
                    <Ionicons name="checkmark" size={11} color={COLORS.contrast} />
                  </View>
                );
              }
              return (
                <View key={day} style={borderlessPopupStyle([styles.node, styles.nodeEmpty])}>
                  <View style={borderlessPopupStyle(styles.nodeDot)} />
                </View>
              );
            })}
          </View>

          {/* Track plus a percentage-width fill. The dots say where the cycle is;
              this one glides, and the glide is what reads as progress. */}
          <View style={borderlessPopupStyle(styles.meter)}>
            <View
              style={borderlessPopupStyle([
                styles.meterFill,
                { width: `${Math.max(1.5, (streak.cycleDay / Math.max(1, streak.cycleLength)) * 100)}%` },
              ])}
            >
              <LinearGradient colors={METER_FILL} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
            </View>
          </View>

          <View style={borderlessPopupStyle(styles.actionBlock)}>
            {streak.checkedInToday ? (
              /* Not a disabled button. A greyed-out control invites a tap that
                 does nothing; a settled confirmation says the work is done and
                 the next move is tomorrow. */
              <View style={borderlessPopupStyle(styles.doneRow)}>
                <View style={borderlessPopupStyle(styles.doneMark)}>
                  <Ionicons name="checkmark" size={10} color={COLORS.success} />
                </View>
                <Text style={styles.doneText}>Checked in today</Text>
              </View>
            ) : (
              <GradientButton label="Check in" icon="flame" size="sm" loading={checkingIn} onPress={() => void handleCheckIn()} />
            )}
            <Text style={styles.footnote}>
              {streak.cycleCoins} coins every {streak.cycleLength} days
            </Text>
          </View>
        </View>
      </Sheet>
      ) : null}</MotionPresence>

      <MotionPresence>{streak ? (
        <StreakRewardSheet
          reward={callBusy ? null : reward}
          cycleLength={streak.cycleLength}
          onClose={dismissReward}
        />
      ) : null}</MotionPresence>

      {prompt}
    </>
  );
}

/* Eight coins on a ring. Fixed angles rather than random ones so the burst looks
   composed instead of scattered, and renders identically every time — a
   celebration that looks different on each payout reads as a glitch. */
const BURST = Array.from({ length: 8 }, (_, index) => {
  const angle = (index / 8) * Math.PI * 2 - Math.PI / 2;
  return { x: Math.cos(angle) * 74, y: Math.sin(angle) * 74, delay: index * 28 };
});

function BurstCoin({ x, y, delay }: { x: number; y: number; delay: number }) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);

  useEffect(() => {
    if (reduced) {
      progress.value = 0;
      return;
    }
    progress.value = withDelay(delay + 120, withTiming(1, { duration: 850, easing: Easing.out(Easing.cubic) }));
  
return () => { cancelAnimation(progress); };
}, [delay, progress, reduced]);

  const style = useAnimatedStyle(() => ({
    opacity: progress.value === 0 ? 0 : Math.max(0, 1 - Math.abs(progress.value - 0.55) * 2.6),
    transform: [
      { translateX: progress.value * x },
      { translateY: progress.value * y },
      { scale: 0.3 + progress.value * 0.7 },
    ],
  }));

  return (
    <Animated.View pointerEvents="none" style={[styles.burstCoin, style]}>
      <LinearGradient colors={COIN_BURST} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <Ionicons name="cash-outline" size={11} color={COIN_INK} />
    </Animated.View>
  );
}

/**
 * The seven-day payout celebration — the web's `StreakRewardDialog`.
 *
 * Shown once, on the check-in that completes a cycle, and only when the server
 * confirmed the coins were credited: one burst, one number, and a button. The
 * brief rules out animation that feels excessive, so it is dismissible in a
 * single tap and gone.
 */
function StreakRewardSheet({
  reward,
  cycleLength,
  onClose,
}: {
  reward: StreakReward | null;
  cycleLength: number;
  onClose: () => void;
}) {
  const styles = useStyles(makeStyles);
  const reduced = useReducedMotion();
  const medallion = useSharedValue(0);

  useEffect(() => {
    medallion.value = reward ? withTiming(1, { duration: reduced ? 0 : 320, easing: Easing.out(Easing.cubic) }) : 0;
  
return () => { cancelAnimation(medallion); };
}, [medallion, reduced, reward]);

  const medallionStyle = useAnimatedStyle(() => ({
    opacity: medallion.value,
    transform: [{ scale: 0.6 + medallion.value * 0.4 }],
  }));

  if (!reward) return null;

  return (
    <Sheet visible onClose={onClose} showClose={false} variant="center">
      <View style={borderlessPopupStyle(styles.reward)}>
        <View pointerEvents="none" style={borderlessPopupStyle(styles.rewardWash)}>
          <LinearGradient
            colors={["rgba(251, 191, 36, 0.22)", "rgba(251, 146, 60, 0.09)", "transparent"]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={borderlessPopupStyle(StyleSheet.absoluteFill)}
          />
        </View>

        <View style={borderlessPopupStyle(styles.medallionWrap)}>
          {BURST.map((coin, index) => (
            <BurstCoin key={index} x={coin.x} y={coin.y} delay={coin.delay} />
          ))}
          <Animated.View style={borderlessPopupStyle([styles.medallion, medallionStyle])}>
            <LinearGradient colors={COIN_MEDALLION} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={borderlessPopupStyle(StyleSheet.absoluteFill)} />
            <Ionicons name="cash-outline" size={38} color={COIN_INK} />
          </Animated.View>
        </View>

        <View style={borderlessPopupStyle(styles.rewardEyebrow)}>
          <Ionicons name="flame" size={12} color={COLORS.warning} />
          <Text style={styles.rewardEyebrowText}>{cycleLength}-DAY STREAK COMPLETE</Text>
        </View>

        <Text style={styles.rewardCoins} allowFontScaling={false}>+{reward.coins}</Text>
        <Text style={styles.rewardTitle}>
          Whisper coin{reward.coins === 1 ? "" : "s"} credited
        </Text>

        <Text style={styles.rewardBody}>
          {reward.coins} coin{reward.coins === 1 ? " is" : "s are"} already in your wallet. Your streak
          starts over from day one — check in tomorrow to begin the next {cycleLength} days.
        </Text>

        {/* Only from the second cycle on. "Cycle 1 complete" tells a first-time
            user nothing; "your 3rd week" is a real fact worth hearing. */}
        {reward.cycle >= 2 ? (
          <View style={borderlessPopupStyle(styles.cycleChip)}>
            <Ionicons name="flame" size={11} color={COLORS.warning} />
            <Text style={styles.cycleChipText}>{reward.cycle} cycles completed</Text>
          </View>
        ) : null}

        <GradientButton label="Keep it going" size="md" onPress={onClose} style={styles.rewardCta} />
      </View>
    </Sheet>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    chip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      minHeight: 44,
      paddingHorizontal: 10,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: FILLS[1],
    },
    pressed: { opacity: 0.85 },
    pendingDot: {
      position: "absolute",
      top: -1,
      right: -1,
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: "#fbbf24",
    },
    chipDay: { color: COLORS.text, fontSize: 14, fontWeight: "900", fontVariant: ["tabular-nums"] },
    chipLabel: { color: COLORS.text, fontSize: 12, fontWeight: "600" },

    card: { paddingHorizontal: 4, paddingBottom: 4 },
    cardHead: { flexDirection: "row", alignItems: "center", gap: 14 },
    flameTile: {
      width: 48,
      height: 48,
      borderRadius: 16,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: FILLS[1],
    },
    flameTileLit: { backgroundColor: "transparent" },
    cardCopy: { flex: 1, minWidth: 0 },
    dayRow: { flexDirection: "row", alignItems: "baseline", gap: 6 },
    dayNumber: { color: COLORS.text, fontSize: 24, fontWeight: "900", lineHeight: 26, fontVariant: ["tabular-nums"] },
    dayTotal: { color: COLORS.textSoft, fontSize: 14, fontWeight: "700" },
    subtitle: { marginTop: 4, color: COLORS.subtle, fontSize: 11.5, lineHeight: 16 },
    trophy: {
      flexDirection: "row",
      alignItems: "center",
      gap: 4,
      alignSelf: "flex-start",
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: FILLS[1],
    },
    trophyText: { color: COLORS.textSoft, fontSize: 10.5, fontWeight: "700", fontVariant: ["tabular-nums"] },

    nodes: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 16 },
    node: {
      flex: 1,
      height: 24,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    nodeEmpty: { backgroundColor: FILLS[1] },
    nodeDone: { backgroundColor: "transparent" },
    nodePayoutDone: { backgroundColor: "transparent" },
    nodeDot: { width: 4, height: 4, borderRadius: 2, backgroundColor: COLORS.subtle },

    meter: {
      marginTop: 10,
      height: 4,
      borderRadius: 999,
      overflow: "hidden",
      backgroundColor: FILLS[1],
    },
    meterFill: { height: "100%", borderRadius: 999, overflow: "hidden" },

    actionBlock: { marginTop: 14 },
    doneRow: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 8,
      paddingVertical: 10,
      borderRadius: 16,
      backgroundColor: FILLS[1],
    },
    doneMark: {
      width: 16,
      height: 16,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: "rgba(52, 211, 153, 0.2)",
    },
    doneText: { color: COLORS.textSoft, fontSize: 12.5, fontWeight: "700" },
    footnote: { marginTop: 8, textAlign: "center", color: COLORS.subtle, fontSize: 10.5, lineHeight: 15 },

    reward: { borderRadius: 24, overflow: "hidden", alignItems: "center", paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4 },
    rewardWash: {
      position: "absolute",
      top: 0,
      left: 0,
      right: 0,
      height: 140,
      overflow: "hidden",
    },
    medallionWrap: { width: 116, height: 116, alignItems: "center", justifyContent: "center" },
    burstCoin: {
      position: "absolute",
      width: 24,
      height: 24,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    medallion: {
      width: 80,
      height: 80,
      borderRadius: 26,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    rewardEyebrow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 4 },
    rewardEyebrowText: { color: COLORS.warning, fontSize: 11, fontWeight: "900", letterSpacing: 1.6 },
    rewardCoins: { marginTop: 10, color: COLORS.text, fontSize: 34, fontWeight: "900", lineHeight: 36, fontVariant: ["tabular-nums"] },
    rewardTitle: { marginTop: 4, color: COLORS.text, fontSize: 14, fontWeight: "700" },
    rewardBody: {
      marginTop: 10,
      maxWidth: 260,
      textAlign: "center",
      color: COLORS.textSoft,
      fontSize: 12.5,
      lineHeight: 19,
    },
    cycleChip: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      marginTop: 12,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: FILLS[1],
    },
    cycleChipText: { color: COLORS.textSoft, fontSize: 11, fontWeight: "700" },
    rewardCta: { marginTop: 20 },
  });
