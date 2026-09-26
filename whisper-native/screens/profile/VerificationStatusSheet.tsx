import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { formatVerifiedUntil, type VerificationSummary } from "@/screens/profile/AccountOptionsSheet";
import { Sheet } from "@/components/Sheet";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { vibrate } from "@/lib/haptics";

/**
 * The native counterpart of the web VerificationModal's status view.
 *
 * The profile row is a status entry point, not a shortcut to payment. This
 * dialog opens in the centre using the shared Expo glass Sheet, explains the
 * server-computed state, and leaves the coin store as an explicit follow-up
 * action rather than navigating there immediately.
 */
export function VerificationStatusSheet({
  visible,
  onClose,
  verification,
  onOpenCoins,
}: {
  visible: boolean;
  onClose: () => void;
  verification: VerificationSummary | null;
  onOpenCoins: () => void;
}) {
  const styles = useStyles(makeStyles);
  const verified = Boolean(verification?.verified);
  const pending = Boolean(verification?.pending) && !verified;
  const expiry = verification?.expiresAt ? formatVerifiedUntil(verification.expiresAt) : "Not set";
  const autoRenew = verification?.autoRenew;

  const title = verified ? "You're Verified" : pending ? "Application under review" : "Get Verified";
  const subtitle = verified
    ? "Your Whisper Officials–approved badge is active."
    : pending
      ? "Whisper Officials are reviewing your application."
      : "Whisper Officials review every verification application.";

  return (
    <Sheet visible={visible} onClose={onClose} title={title} subtitle={subtitle} scroll={false}>
      <View style={styles.lead}>
        <LinearGradient
          colors={verified ? GRADIENT_COLORS : ["rgba(245,158,11,0.24)", "rgba(168,85,247,0.24)"]}
          start={GRADIENT_START}
          end={GRADIENT_END}
          style={styles.seal}
        >
          <Ionicons
            name={verified ? "sparkles" : pending ? "time-outline" : "shield-checkmark-outline"}
            size={25}
            color={verified ? "#ffffff" : COLORS.warning}
          />
        </LinearGradient>
        <View style={styles.leadCopy}>
          <Text style={styles.leadTitle}>
            {verified ? "Badge active" : pending ? "Pending review" : "Stand out on Whisper"}
          </Text>
          <Text style={styles.leadBody}>
            {verified
              ? "The badge appears next to your name across your profile and whispers."
              : pending
                ? "You’ll receive a notification when the review is completed."
                : "A verified badge adds trusted identity context next to your display name."}
          </Text>
        </View>
      </View>

      <View style={styles.receipt}>
        <DetailRow
          icon={verified ? "shield-checkmark-outline" : pending ? "time-outline" : "shield-outline"}
          label="Status"
          value={verified ? "Active" : pending ? "Pending review" : "Not verified"}
          valueColor={verified ? COLORS.success : pending ? COLORS.warning : COLORS.muted}
        />
        {verified ? (
          <DetailRow icon="calendar-outline" label="Verified until" value={expiry} />
        ) : null}
        {pending && verification?.latest?.submittedAt ? (
          <DetailRow
            icon="paper-plane-outline"
            label="Submitted"
            value={new Date(verification.latest.submittedAt).toLocaleDateString()}
          />
        ) : null}
        {verification?.latest?.amountPaid ? (
          <DetailRow icon="diamond-outline" label="Coins paid" value={`${verification.latest.amountPaid} coins`} />
        ) : null}
        {verified ? (
          <DetailRow
            icon="refresh-outline"
            label="Auto-renew"
            value={autoRenew === null || autoRenew === undefined ? "Not available" : autoRenew ? "On" : "Off"}
          />
        ) : null}
      </View>

      <View style={styles.note}>
        <Ionicons name="information-circle-outline" size={16} color={COLORS.cyan} />
        <Text style={styles.noteText}>
          Verification and renewal are paid securely with Whisper Coins. Nothing is charged from this status view.
        </Text>
      </View>

      <View style={styles.actions}>
        <Pressable
          style={[styles.action, styles.secondaryAction]}
          onPress={() => {
            vibrate("tap");
            onClose();
          }}
          accessibilityRole="button"
        >
          <Text style={styles.secondaryText}>Done</Text>
        </Pressable>
        <Pressable
          style={[styles.action, styles.primaryAction]}
          onPress={() => {
            vibrate("tap");
            onClose();
            onOpenCoins();
          }}
          accessibilityRole="button"
          accessibilityLabel="Open Whisper Coins"
        >
          <LinearGradient
            colors={GRADIENT_COLORS}
            start={GRADIENT_START}
            end={GRADIENT_END}
            style={StyleSheet.absoluteFill}
          />
          <Ionicons name="diamond-outline" size={15} color="#ffffff" />
          <Text style={styles.primaryText}>{verified ? "Manage" : "Get verified"}</Text>
        </Pressable>
      </View>
    </Sheet>
  );
}

function DetailRow({
  icon,
  label,
  value,
  valueColor,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  value: string;
  valueColor?: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.detailRow}>
      <View style={styles.detailIcon}>
        <Ionicons name={icon} size={15} color={valueColor ?? COLORS.cyan} />
      </View>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, valueColor ? { color: valueColor } : null]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    lead: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 4 },
    seal: { width: 54, height: 54, borderRadius: 17, alignItems: "center", justifyContent: "center" },
    leadCopy: { flex: 1, gap: 3 },
    leadTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
    leadBody: { color: COLORS.muted, fontSize: 12.5, lineHeight: 18 },
    receipt: {
      marginTop: 16,
      padding: 8,
      borderRadius: RADIUS.lg,
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
      gap: 2,
    },
    detailRow: { minHeight: 38, flexDirection: "row", alignItems: "center", gap: 9, paddingHorizontal: 5 },
    detailIcon: { width: 26, height: 26, borderRadius: 8, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.cyanSoft },
    detailLabel: { flex: 1, color: COLORS.muted, fontSize: 12.5, fontWeight: "600" },
    detailValue: { maxWidth: "52%", color: COLORS.text, fontSize: 12.5, fontWeight: "800", textAlign: "right" },
    note: { flexDirection: "row", alignItems: "flex-start", gap: 8, marginTop: 14, padding: 11, borderRadius: RADIUS.md, backgroundColor: "rgba(34,211,238,0.08)", borderWidth: 1, borderColor: "rgba(34,211,238,0.14)" },
    noteText: { flex: 1, color: COLORS.muted, fontSize: 11.5, lineHeight: 17 },
    actions: { flexDirection: "row", gap: 10, marginTop: 18 },
    action: { flex: 1, height: 44, borderRadius: RADIUS.md, overflow: "hidden", alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 6, borderWidth: 1 },
    secondaryAction: { backgroundColor: GLASS.buttonSecondary.bg, borderColor: GLASS.buttonSecondary.border },
    primaryAction: { borderColor: GLASS.borderStrong },
    secondaryText: { color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
    primaryText: { color: "#ffffff", fontSize: 13.5, fontWeight: "800" },
  });
