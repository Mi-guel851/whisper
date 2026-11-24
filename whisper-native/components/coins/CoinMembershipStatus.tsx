import { cancelAnimation } from "react-native-reanimated";
import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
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
  
return () => { cancelAnimation(progress); };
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
  onManage,
  onOpenVerification,
  onThisCycle,
  previewTier,
  part = "all",
}: {
  state: MembershipState | null;
  onExplorePlan: (badge?: BadgeType) => void;
  onManage?: () => void;
  onOpenVerification?: () => void;
  onThisCycle?: () => void;
  previewTier?: "free" | "premium" | "gold";
  part?: "all" | "hero" | "details";
}) {
  const styles = useStyles(makeStyles);
  const { resolvedTheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const [membershipView, setMembershipView] = useState<"cycle" | "verification">("cycle");
  const [reassuranceOpen, setReassuranceOpen] = useState(false);

  const policy = state?.policy ?? MEMBERSHIP_POLICY;
  const tier = previewTier ?? state?.tier ?? "free";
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

  const active = Boolean(state?.subscription && state.subscription.status === "active");
  const chatsUsed = usage?.chat_unlocks ?? 0;
  const chatsLimit = usage?.chat_limit ?? policy.plans[tier].chat_unlocks;
  const hintsUsed = usage?.hints ?? 0;
  const hintsLimit = usage?.hint_limit ?? 0;
  const slabColors = [theme.surface1, theme.surface2] as [string, string];

  const hero = (
    <View style={styles.slab} accessibilityLabel="Your membership">
      <LinearGradient colors={slabColors as [string, string]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <Ionicons name={tier === "gold" ? "ribbon" : tier === "premium" ? "diamond" : "person"} size={88} color="rgba(255,255,255,0.16)" style={styles.watermark} />
      <View style={styles.slabTop}>
        <View style={[styles.slabMark, { backgroundColor: theme.tint }]}>
          <Ionicons name={tierIcon} size={20} color={theme.icon} />
        </View>
        <View style={styles.slabId} pointerEvents="none">
          <Text style={[styles.slabName, { color: theme.icon }]}>{policy.plans[tier].name}</Text>
          <Text style={[styles.slabSub, { color: theme.icon }]}>{tier === "free" ? "Free plan" : "Premium membership"}</Text>
        </View>
        <View style={[styles.activePill, { backgroundColor: theme.tint, borderColor: theme.border }]}>
          <Text style={[styles.activePillText, { color: theme.icon }]}>{active && tier === (state?.tier ?? "free") ? "Active" : tier === "free" ? "Free" : "Preview"}</Text>
        </View>
      </View>
      <View style={styles.stats}>
        <View style={styles.stat}>
          <Ionicons name="chatbubble-outline" size={16} color={theme.icon} />
          <Text style={[styles.statValue, { color: theme.icon }]}>{state?.permanent_unlocks ?? 0}</Text>
          <Text style={[styles.statLabel, { color: theme.icon }]}>Conversations{"\n"}(Unlocked)</Text>
        </View>
        <View style={[styles.stat, styles.statSplit, { borderLeftColor: theme.divider }]}>
          <Ionicons name="key-outline" size={16} color={theme.icon} />
          <Text style={[styles.statValue, { color: theme.icon }]}>{hintsLimit > 0 ? `${hintsUsed} / ${hintsLimit}` : "—"}</Text>
          <Text style={[styles.statLabel, { color: theme.icon }]}>Hint unlocks</Text>
        </View>
        <View style={[styles.stat, styles.statSplit, { borderLeftColor: theme.divider }]}>
          <Ionicons name="chatbubble-ellipses-outline" size={16} color={theme.icon} />
          <Text style={[styles.statValue, { color: theme.icon }]}>{chatsUsed} / {chatsLimit}</Text>
          <Text style={[styles.statLabel, { color: theme.icon }]}>New chats today</Text>
        </View>
      </View>
      <View style={[styles.renew, { backgroundColor: theme.tint, borderColor: theme.border, borderWidth: 1 }]}>
        <Ionicons name="calendar-outline" size={16} color={theme.icon} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={[styles.renewTitle, { color: theme.icon }]}>{state?.subscription ? `Renews ${dateLabel(state.subscription.expires_at)}` : "No renewal scheduled"}</Text>
          <Text style={[styles.renewSub, { color: theme.icon }]}>
            {state?.next_subscription
              ? `Renewal scheduled for ${dateLabel(state.next_subscription.starts_at)}`
              : state?.subscription
                ? "Renewal scheduled for the end of this period"
                : "Manage opens the plans"}
          </Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => { vibrate("tap"); onManage?.(); }} style={styles.manage}>
          <Text style={styles.manageText}>Manage</Text>
        </Pressable>
      </View>
    </View>
  );

  const details = (
    <View>
      <View style={styles.shortcuts}>
        <Pressable accessibilityRole="button" onPress={() => { vibrate("tap"); onThisCycle?.(); }} style={styles.shortcut}>
          <View style={styles.shortcutIcon}><Ionicons name="refresh-outline" size={16} color={sectionAccent()} /></View>
          <Text style={styles.shortcutText} numberOfLines={1}>This cycle</Text>
          <Ionicons name="chevron-forward" size={16} color={walletMuted()} />
        </Pressable>
        <Pressable accessibilityRole="button" onPress={() => { vibrate("tap"); onOpenVerification?.(); }} style={styles.shortcut}>
          <View style={styles.shortcutIcon}><Ionicons name="shield-checkmark-outline" size={16} color={sectionAccent()} /></View>
          <Text style={styles.shortcutText} numberOfLines={1}>Verification</Text>
          <Ionicons name="chevron-forward" size={16} color={walletMuted()} />
        </Pressable>
      </View>

      <View style={styles.usageCard}>
        <View style={styles.usageHead}>
          <LinearGradient colors={WALLET_ACTION_GRADIENT} start={WALLET_DIAGONAL_START} end={WALLET_DIAGONAL_END} style={styles.usageMark} />
          <Text style={styles.usageHeading}>Your Usage</Text>
        </View>
        <View style={styles.usageList}>
          {usageMeters.map((item) => (
            <View key={item.label} style={styles.usageMeter}>
              <View style={styles.usageRowTop}>
                <Text style={styles.usageLabel} numberOfLines={1}>{item.label}</Text>
                <Text style={styles.usageCount}>{item.used} / {item.limit}</Text>
              </View>
              <UsageBar label={item.label} used={item.used} limit={Math.max(1, item.limit)} reduced={reducedMotion} />
            </View>
          ))}
        </View>
        <View style={styles.usageFoot}>
          <Ionicons name="refresh-outline" size={14} color={walletMuted()} />
          <Text style={styles.usageFootText}>
            {usage ? `Refreshes ${dateLabel(usage.cycle_end)} · Unused allowances do not roll over` : "Unused allowances do not roll over"}
          </Text>
        </View>
      </View>

      <View style={styles.reassuranceCard}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: reassuranceOpen }}
          onPress={() => { vibrate("tap"); setReassuranceOpen((prev) => !prev); }}
          style={styles.reassuranceSummary}
        >
          <View style={styles.reassuranceIcon}><Ionicons name="lock-closed-outline" size={16} color={sectionAccent()} /></View>
          <Text style={styles.reassuranceTitle}>Nothing you’ve built gets left behind</Text>
          <Ionicons name={reassuranceOpen ? "chevron-up" : "chevron-down"} size={16} color={walletMuted()} />
        </Pressable>
        <AnimatedDisclosure open={reassuranceOpen}>
          <View style={styles.reassuranceBody}>
            <Text style={styles.reassuranceCopy}>{MANUAL_RENEWAL_COPY} {upgradeDetail} Verification always needs separate approval.</Text>
            <Pressable accessibilityRole="button" onPress={() => onExplorePlan()}><Text style={styles.manageText}>See plans</Text></Pressable>
          </View>
        </AnimatedDisclosure>
      </View>
    </View>
  );

  if (part === "hero") return hero;
  if (part === "details") return details;
  return (
    <View>
      {hero}
      {details}
    </View>
  );
}


const makeStyles = () =>
  StyleSheet.create({
    slab: { marginTop: 4, marginBottom: 14, padding: 16, borderRadius: 22, overflow: "hidden" },
    watermark: { position: "absolute", right: 12, top: 8 },
    slabTop: { minHeight: 48, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    slabMark: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center" },
    slabId: { position: "absolute", left: 56, right: 56, alignItems: "center" },
    slabName: { fontSize: 18, lineHeight: 22, fontWeight: "800", textAlign: "center" },
    slabSub: { fontSize: 13, lineHeight: 17, marginTop: 2, textAlign: "center", opacity: 0.82 },
    activePill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999, backgroundColor: "rgba(255,255,255,0.16)", borderWidth: 1, borderColor: "rgba(255,255,255,0.22)" },
    activePillText: { color: "#fff", fontSize: 12, fontWeight: "700" },
    stats: { flexDirection: "row", marginTop: 16 },
    stat: { flex: 1, alignItems: "center", gap: 2 },
    statSplit: { borderLeftWidth: 1, borderLeftColor: "rgba(255,255,255,0.22)" },
    statValue: { color: "#fff", fontSize: 16, lineHeight: 20, fontWeight: "800" },
    statLabel: { color: "rgba(255,255,255,0.78)", fontSize: 11, lineHeight: 14, textAlign: "center" },
    renew: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 14, padding: 10, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.12)" },
    renewTitle: { color: "#fff", fontSize: 13, lineHeight: 17, fontWeight: "700" },
    renewSub: { color: "rgba(255,255,255,0.75)", fontSize: 11, lineHeight: 14, marginTop: 1 },
    manage: { paddingHorizontal: 14, minHeight: 34, borderRadius: 999, alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.18)" },
    manageText: { color: "#fff", fontSize: 13, fontWeight: "700" },
    shortcuts: { flexDirection: "row", alignItems: "stretch", gap: 10, marginTop: 14 },
    shortcut: { flex: 1, minWidth: 0, minHeight: 56, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12, paddingVertical: 10, borderRadius: 16, borderWidth: 1, borderColor: cardLine(), backgroundColor: walletCard() },
    shortcutIcon: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: accentWash(true), flexShrink: 0 },
    shortcutText: { flex: 1, minWidth: 0, color: walletInk(), fontSize: 13, lineHeight: 16, fontWeight: "700" },
    usageCard: { marginTop: 14, padding: 16, borderRadius: 18, borderWidth: 1, borderColor: cardLine(), backgroundColor: walletCard(), gap: 14 },
    usageHead: { flexDirection: "row", alignItems: "center", gap: 10, minHeight: 24 },
    usageMark: { width: 18, height: 18, borderRadius: 6, flexShrink: 0 },
    usageHeading: { flex: 1, color: walletInk(), fontSize: 16, lineHeight: 20, fontWeight: "800" },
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

    usageList: { gap: 14 },
    usageMeter: { gap: 8 },
    usageRowTop: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      minHeight: 20,
    },
    usageLabel: { flex: 1, minWidth: 0, color: walletInk(), fontSize: 14, lineHeight: 18, fontWeight: "700" },
    usageCount: {
      flexShrink: 0,
      minWidth: 72,
      color: walletMuted(),
      fontSize: 13,
      lineHeight: 18,
      fontWeight: "700",
      fontVariant: ["tabular-nums"],
      textAlign: "right",
    },
    usageTrack: {
      height: 8,
      borderRadius: 999,
      backgroundColor: accentWash(false),
      overflow: "hidden",
    },
    usageFill: { height: "100%", borderRadius: 999, overflow: "hidden" },
    usageInline: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      gap: 12,
      minHeight: 20,
    },
    usageInlineLabel: { color: walletMuted(), fontSize: 14, lineHeight: 18 },
    usageInlineValue: { color: walletInk(), fontSize: 13, lineHeight: 18, fontWeight: "700" },
    usageFoot: { flexDirection: "row", alignItems: "flex-start", gap: 8 },
    usageFootText: { flex: 1, minWidth: 0, color: walletMuted(), fontSize: 12, lineHeight: 16 },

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
