import React, { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from "react-native-reanimated";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { AnimatedDisclosure } from "@/components/membership/AnimatedDisclosure";
import { VerificationCenter } from "@/components/membership/VerificationCenter";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { vibrate } from "@/lib/haptics";
import { MEMBERSHIP_TIER_TOKENS, useStyles } from "@/lib/theme";
import { useTheme } from "@/lib/ThemeProvider";
import {
  WALLET_ACTION_GRADIENT,
  WALLET_DIAGONAL_END,
  WALLET_DIAGONAL_START,
  accentWash,
  cardLine,
  heroFill,
  heroLine,
  sectionAccent,
  walletCard,
  walletInk,
  walletMuted,
} from "@/lib/walletTheme";
import {
  MANUAL_RENEWAL_COPY,
  MEMBERSHIP_POLICY,
  membershipPurchaseCopy,
  type BadgeType,
  type MembershipState,
} from "../../../shared/membership";

function dateLabel(value?: string | null) {
  return value
    ? new Date(value).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "—";
}

function UsageBar({
  label,
  used,
  limit,
  reduced,
}: {
  label: string;
  used: number;
  limit: number;
  reduced: boolean;
}) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(Math.min(100, (used / Math.max(1, limit)) * 100), {
      duration: reduced ? 0 : 400,
    });
  }, [used, limit, reduced, progress]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${progress.value}%` }));

  return (
    <View
      style={styles.usageTrack}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: limit, now: Math.min(used, limit) }}
    >
      <Animated.View style={[styles.usageFill, fillStyle]}>
        <LinearGradient
          colors={WALLET_ACTION_GRADIENT}
          start={WALLET_DIAGONAL_START}
          end={WALLET_DIAGONAL_END}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>
    </View>
  );
}

export function CoinMembershipStatus({
  state,
  onExplorePlan,
}: {
  state: MembershipState | null;
  onExplorePlan: (badge?: BadgeType) => void;
}) {
  const styles = useStyles(makeStyles);
  const { resolvedTheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const [membershipView, setMembershipView] = useState<"cycle" | "verification">("cycle");
  const [reassuranceOpen, setReassuranceOpen] = useState(false);

  const policy = state?.policy ?? MEMBERSHIP_POLICY;
  const tier = state?.tier ?? "free";
  const usage = state?.usage;
  const theme = MEMBERSHIP_TIER_TOKENS[resolvedTheme][tier];
  const tierIcon =
    tier === "gold" ? "ribbon-outline" : tier === "premium" ? "diamond-outline" : "person-outline";

  const baseGold = MEMBERSHIP_POLICY.plans.gold.price.toLocaleString();
  const baseDays = MEMBERSHIP_POLICY.period_days;
  const upgradeDetail = membershipPurchaseCopy("premium", "gold")
    .detail.replace(baseGold, policy.plans.gold.price.toLocaleString())
    .replace(`${baseDays}-day`, `${policy.period_days}-day`);

  const usageMeters = usage
    ? [
        { label: "New chats today", used: usage.chat_unlocks, limit: usage.chat_limit },
        { label: "Hint unlocks", used: usage.hints, limit: usage.hint_limit },
      ].filter((item) => item.limit > 0)
    : [{ label: "New chats today", used: 0, limit: policy.plans.free.chat_unlocks }];

  return (
    <View style={styles.section} accessibilityLabel="Your membership">
      <View style={styles.sectionTitleRow}>
        <Text style={styles.sectionTitle}>Your membership</Text>
        <Text style={styles.planTag}>{policy.plans[tier].name}</Text>
      </View>

      <View style={styles.grid}>
        <View style={styles.statusCard}>
          <View style={styles.statusHead}>
            <View style={[styles.statusIcon, { backgroundColor: theme.tint }]}>
              <Ionicons name={tierIcon} size={18} color={theme.icon} />
            </View>
            <View style={styles.statusCopy}>
              <Text style={styles.statusName}>{policy.plans[tier].name}</Text>
              <Text style={styles.statusSub}>
                {state
                  ? `${state.permanent_unlocks} conversations permanently unlocked`
                  : `${policy.plans.free.chat_unlocks} new chats a day, refilling at midnight UTC`}
              </Text>
            </View>
            <View style={styles.statusPill}>
              <Text style={styles.statusPillText}>
                {state?.subscription ? `Renews ${dateLabel(state.subscription.expires_at)}` : "Free plan"}
              </Text>
            </View>
          </View>

          {state?.next_subscription ? (
            <Text style={styles.scheduledNote}>
              Renewal scheduled for {dateLabel(state.next_subscription.starts_at)}
            </Text>
          ) : null}

          <View style={styles.statusTabs} accessibilityRole="tablist">
            {(["cycle", "verification"] as const).map((tab) => {
              const active = membershipView === tab;
              return (
                <Pressable
                  key={tab}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: active }}
                  onPress={() => {
                    vibrate("tap");
                    setMembershipView(tab);
                  }}
                  style={[styles.statusTab, active && styles.statusTabActive]}
                >
                  <Ionicons
                    name={tab === "cycle" ? "sparkles-outline" : "shield-checkmark-outline"}
                    size={14}
                    color={active ? walletInk() : walletMuted()}
                  />
                  <Text style={[styles.statusTabText, active && styles.statusTabTextActive]}>
                    {tab === "cycle" ? "This cycle" : "Verification"}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {membershipView === "cycle" ? (
            <View style={styles.usageList}>
              {usageMeters.map((item) => (
                <View key={item.label}>
                  <View style={styles.usageRowTop}>
                    <Text style={styles.usageLabel}>{item.label}</Text>
                    <Text style={styles.usageCount}>
                      {item.used} / {item.limit}
                    </Text>
                  </View>
                  <UsageBar
                    label={item.label}
                    used={item.used}
                    limit={item.limit}
                    reduced={reducedMotion}
                  />
                </View>
              ))}
              {!usage || usage.hint_limit === 0 ? (
                <View style={styles.usageInline}>
                  <Text style={styles.usageInlineLabel}>Hint unlocks</Text>
                  <Text style={styles.usageInlineValue}>{policy.hint_coin_cost} coins each</Text>
                </View>
              ) : null}
              <Text style={styles.usageFoot}>
                {usage
                  ? `Refreshes ${dateLabel(usage.cycle_end)} · unused allowances do not roll over`
                  : "Unused monthly allowances do not roll over."}
              </Text>
            </View>
          ) : (
            <VerificationCenter compact onMembershipNeeded={onExplorePlan} />
          )}
        </View>

        <View style={styles.reassuranceCard}>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: reassuranceOpen }}
            onPress={() => {
              vibrate("tap");
              setReassuranceOpen((prev) => !prev);
            }}
            style={({ pressed }) => [styles.reassuranceSummary, pressed && styles.pressed]}
          >
            <View style={styles.reassuranceIcon}>
              <Ionicons name="lock-closed-outline" size={16} color={sectionAccent()} />
            </View>
            <Text style={styles.reassuranceTitle}>Nothing you’ve built gets left behind</Text>
            <Ionicons
              name={reassuranceOpen ? "chevron-up" : "chevron-down"}
              size={16}
              color={walletMuted()}
            />
          </Pressable>

          <AnimatedDisclosure open={reassuranceOpen}>
            <View style={styles.reassuranceBody}>
              <View style={styles.reassuranceItem}>
                <View style={styles.reassuranceBullet}>
                  <Ionicons name="lock-closed-outline" size={13} color={sectionAccent()} />
                </View>
                <Text style={styles.reassuranceCopy}>
                  <Text style={styles.reassuranceStrong}>Permanent chats: </Text>
                  Once unlocked, a chat never relocks after a message, restart, device switch or membership expiry.
                </Text>
              </View>
              <View style={styles.reassuranceItem}>
                <View style={styles.reassuranceBullet}>
                  <Ionicons name="chatbubble-outline" size={13} color={sectionAccent()} />
                </View>
                <Text style={styles.reassuranceCopy}>
                  <Text style={styles.reassuranceStrong}>Everything stays intact: </Text>
                  Posts, messages, friendships, voice notes and free stickers remain yours when a membership ends.
                </Text>
              </View>
              <View style={styles.reassuranceItem}>
                <View style={styles.reassuranceBullet}>
                  <Ionicons name="refresh-outline" size={13} color={sectionAccent()} />
                </View>
                <Text style={styles.reassuranceCopy}>
                  <Text style={styles.reassuranceStrong}>No surprise charges: </Text>
                  {MANUAL_RENEWAL_COPY} An early same-tier renewal starts after your current period.
                </Text>
              </View>
              <View style={styles.reassuranceItem}>
                <View style={styles.reassuranceBullet}>
                  <Ionicons name="shield-checkmark-outline" size={13} color={sectionAccent()} />
                </View>
                <Text style={styles.reassuranceCopy}>
                  <Text style={styles.reassuranceStrong}>Upgrades & verification: </Text>
                  {upgradeDetail} Verification always needs separate approval.
                </Text>
              </View>
            </View>
          </AnimatedDisclosure>
        </View>
      </View>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    section: { marginTop: 24 },
    sectionTitleRow: { flexDirection: "row", alignItems: "baseline", gap: 8, marginBottom: 12 },
    sectionTitle: {
      color: walletMuted(),
      fontSize: 12,
      lineHeight: 16,
      fontWeight: "700",
      letterSpacing: 0.9,
      textTransform: "uppercase",
    },
    planTag: { marginLeft: "auto", color: walletMuted(), fontSize: 11, fontWeight: "600" },

    grid: { gap: 12 },
    statusCard: {
      padding: 16,
      borderRadius: 16,
      backgroundColor: walletCard(),
      borderWidth: 1,
      borderColor: cardLine(),
    },
    statusHead: { flexDirection: "row", alignItems: "center", gap: 12, minWidth: 0 },
    statusIcon: {
      width: 38,
      height: 38,
      flexShrink: 0,
      borderRadius: 11,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
    },
    statusCopy: { flex: 1, minWidth: 0 },
    statusName: { color: walletInk(), fontSize: 15, lineHeight: 19, fontWeight: "800" },
    statusSub: { color: walletMuted(), fontSize: 11.5, lineHeight: 16, marginTop: 2 },
    statusPill: {
      flexShrink: 0,
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: heroFill(),
      borderWidth: 1,
      borderColor: heroLine(),
    },
    statusPillText: { color: walletMuted(), fontSize: 11, fontWeight: "700" },
    scheduledNote: { color: sectionAccent(), fontSize: 11.5, lineHeight: 16, fontWeight: "600", marginTop: 8 },

    statusTabs: {
      flexDirection: "row",
      gap: 4,
      padding: 3,
      marginVertical: 14,
      borderRadius: 12,
      backgroundColor: heroFill(),
      borderWidth: 1,
      borderColor: heroLine(),
    },
    statusTab: {
      flex: 1,
      minWidth: 0,
      minHeight: 36,
      paddingHorizontal: 8,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: "transparent",
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
    },
    statusTabActive: { backgroundColor: walletCard(), borderColor: cardLine() },
    statusTabText: { color: walletMuted(), fontSize: 12, fontWeight: "700" },
    statusTabTextActive: { color: walletInk() },

    usageList: { gap: 12 },
    usageRowTop: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      marginBottom: 6,
    },
    usageLabel: { color: walletInk(), fontSize: 12.5, lineHeight: 17, fontWeight: "600" },
    usageCount: {
      color: walletMuted(),
      fontSize: 12.5,
      lineHeight: 17,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
    },
    usageTrack: {
      height: 7,
      borderRadius: 999,
      backgroundColor: heroFill(),
      overflow: "hidden",
    },
    usageFill: { height: "100%", borderRadius: 999, overflow: "hidden" },
    usageInline: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 8,
      paddingTop: 2,
    },
    usageInlineLabel: { color: walletMuted(), fontSize: 12 },
    usageInlineValue: { color: walletInk(), fontSize: 12, fontWeight: "700" },
    usageFoot: { color: walletMuted(), fontSize: 11, lineHeight: 17, marginTop: 2 },

    reassuranceCard: {
      borderRadius: 16,
      backgroundColor: walletCard(),
      borderWidth: 1,
      borderColor: cardLine(),
      overflow: "hidden",
    },
    reassuranceSummary: {
      flexDirection: "row",
      alignItems: "center",
      gap: 12,
      paddingVertical: 14,
      paddingHorizontal: 16,
    },
    reassuranceIcon: {
      width: 32,
      height: 32,
      flexShrink: 0,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      overflow: "hidden",
      backgroundColor: accentWash(),
    },
    reassuranceTitle: {
      flex: 1,
      minWidth: 0,
      color: walletInk(),
      fontSize: 13.5,
      lineHeight: 18,
      fontWeight: "700",
    },
    reassuranceBody: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 16,
      borderTopWidth: 1,
      borderTopColor: cardLine(),
      gap: 10,
    },
    reassuranceItem: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
    reassuranceBullet: {
      width: 24,
      height: 24,
      flexShrink: 0,
      marginTop: 1,
      borderRadius: 7,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: heroFill(),
    },
    reassuranceCopy: { flex: 1, minWidth: 0, color: walletMuted(), fontSize: 12, lineHeight: 18 },
    reassuranceStrong: { color: walletInk(), fontWeight: "700" },
    pressed: { opacity: 0.85 },
  });
