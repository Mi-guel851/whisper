import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useState } from "react";
import {
  Alert,
  Pressable,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { Sheet } from "@/components/Sheet";
import { resetBadges } from "@/lib/badges";
import { vibrate } from "@/lib/haptics";
import { detachNotifications } from "@/lib/push";
import { whisperLink } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { useTheme, type ThemePreference } from "@/lib/ThemeProvider";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import type { Profile } from "@/lib/types";

/**
 * The account options sheet — the profile tab's "⋯" menu.
 *
 * Rows match the web account panel: 48pt tinted icon, title + subtitle stacked
 * left, optional trailing value, chevron on the right. The sheet follows the
 * live light/dark palette. Coin Store is the only purchase door from here;
 * Settings no longer carries a buy button.
 */

export type VerificationSummary = {
  verified: boolean;
  expiresAt: string | null;
  pending: boolean;
  autoRenew?: boolean | null;
  latest?: {
    submittedAt?: string | null;
    amountPaid?: number | null;
  } | null;
};

/** "Sep 24, 2026" — the exact shape the verification copy uses everywhere. */
export function formatVerifiedUntil(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function tone(darkBg: string, lightBg: string, darkFg: string, lightFg: string) {
  const light = GLASS.tint === "light";
  return { bg: light ? lightBg : darkBg, fg: light ? lightFg : darkFg };
}

export function AccountOptionsSheet({
  visible,
  onClose,
  profile,
  verification,
  onAskAi,
  onOpenVerification,
}: {
  visible: boolean;
  onClose: () => void;
  profile: Profile | null;
  verification: VerificationSummary | null;
  onAskAi: () => void;
  onOpenVerification: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { signOut } = useSession();
  const { themeId, setThemeId, resolvedTheme } = useTheme();
  const [appearanceOpen, setAppearanceOpen] = useState(false);

  React.useEffect(() => {
    if (!visible) setAppearanceOpen(false);
  }, [visible]);

  const go = (route: Parameters<typeof router.push>[0]) => {
    vibrate("tap");
    onClose();
    requestAnimationFrame(() => router.push(route));
  };

  const doSignOut = async () => {
    onClose();
    try {
      detachNotifications();
      resetBadges();
    } catch {
      /* Sign-out does not depend on detach. */
    }
    await signOut();
  };

  const confirmSignOut = () => {
    vibrate("warning");
    Alert.alert("Log out of Whisper?", "You can sign back in anytime.", [
      { text: "Cancel", style: "cancel" },
      { text: "Log Out", style: "destructive", onPress: () => void doSignOut() },
    ]);
  };

  const shareProfile = () => {
    vibrate("tap");
    onClose();
    void Share.share({
      message: `Send me an anonymous Whisper 👻\n${whisperLink(profile?.username)}`,
    }).catch(() => {});
  };

  const verified = Boolean(verification?.verified);
  const verifiedCopy = verified
    ? `Verified until ${formatVerifiedUntil(verification?.expiresAt)}`
    : verification?.pending
      ? "Application in review"
      : "Badge is paid in coins, approved by moderators";

  const themeLabel = themeId === "system" ? "System" : resolvedTheme === "light" ? "Light" : "Dark";

  const violet = tone("rgba(139,92,246,0.22)", "rgba(109,63,224,0.12)", "#C4B5FD", "#6D3FE0");
  const blue = tone("rgba(59,130,246,0.22)", "rgba(37,99,235,0.12)", "#93C5FD", "#2563EB");
  const orange = tone("rgba(249,115,22,0.22)", "rgba(194,98,10,0.12)", "#FB923C", "#C2620A");
  const slate = tone("rgba(148,163,184,0.16)", "rgba(22,23,44,0.06)", "#CBD5E1", "#5F6684");
  const green = tone("rgba(34,197,94,0.20)", "rgba(18,161,80,0.12)", "#4ADE80", "#12A150");
  const pink = tone("rgba(236,72,153,0.20)", "rgba(211,61,146,0.10)", "#F9A8D4", "#D33D92");
  const gold = tone("rgba(245,158,11,0.20)", "rgba(194,98,10,0.12)", "#FBBF24", "#C2620A");
  const teal = tone("rgba(45,212,191,0.18)", "rgba(13,116,212,0.10)", "#5EEAD4", "#0D74D4");
  const sky = tone("rgba(56,189,248,0.18)", "rgba(13,116,212,0.10)", "#7DD3FC", "#0D74D4");
  const amber = tone("rgba(251,191,36,0.18)", "rgba(194,98,10,0.10)", "#FDE68A", "#C2620A");

  const footer = (
    <View style={styles.footerBlock}>
      <Pressable
        onPress={() => go("/coins")}
        style={styles.coinButton}
        accessibilityRole="button"
        accessibilityLabel="Open the coin store"
      >
        <LinearGradient colors={GRADIENT_COLORS} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.coinButtonFill}>
          <Ionicons name="star" size={16} color={COLORS.contrast} />
          <Text style={styles.coinButtonText}>Coin Store</Text>
          <Ionicons name="chevron-forward" size={16} color={COLORS.contrast} />
        </LinearGradient>
      </Pressable>

      <Pressable
        onPress={confirmSignOut}
        style={styles.logoutButton}
        accessibilityRole="button"
        accessibilityLabel="Log out"
      >
        <Ionicons name="log-out-outline" size={17} color="#FFFFFF" />
        <Text style={styles.logoutText}>Log out</Text>
      </Pressable>
    </View>
  );

  return (
    <Sheet visible={visible} onClose={onClose} showClose={false} scroll footer={footer}>
      <SectionLabel label="Profile" />
      <SheetOptionRow
        icon="sparkles"
        title="Whispers AI"
        subtitle="Ask how anything works"
        iconBg={violet.bg}
        iconColor={violet.fg}
        onPress={() => {
          vibrate("tap");
          onClose();
          onAskAi();
        }}
      />
      <SheetOptionRow
        icon="create-outline"
        title="Write a whisper"
        subtitle="Share something with the feed"
        iconBg={blue.bg}
        iconColor={blue.fg}
        onPress={() => go("/create-whisper")}
      />
      <SheetOptionRow
        icon="color-palette"
        title="Appearance"
        subtitle={themeLabel}
        trailing={themeLabel}
        iconBg={orange.bg}
        iconColor={orange.fg}
        onPress={() => {
          vibrate("tap");
          setAppearanceOpen((open) => !open);
        }}
      />
      {appearanceOpen ? (
        <View style={styles.themeRow}>
          {(
            [
              { id: "dark", label: "Dark" },
              { id: "light", label: "Light" },
              { id: "system", label: "System" },
            ] as { id: ThemePreference; label: string }[]
          ).map((choice) => {
            const active = choice.id === themeId;
            return (
              <Pressable
                key={choice.id}
                onPress={() => {
                  vibrate("select");
                  setThemeId(choice.id);
                }}
                style={[styles.themeChip, active && styles.themeChipActive]}
                accessibilityRole="button"
                accessibilityLabel={`Theme: ${choice.label}`}
              >
                <Text style={[styles.themeChipText, active && styles.themeChipTextActive]}>{choice.label}</Text>
                {active ? <Ionicons name="checkmark" size={13} color={COLORS.violet} /> : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <SheetOptionRow
        icon="settings-outline"
        title="Settings"
        subtitle="Notifications, wallet, haptics"
        iconBg={slate.bg}
        iconColor={slate.fg}
        onPress={() => go("/settings")}
      />
      <SheetOptionRow
        icon="stats-chart"
        title="Analytics"
        subtitle="Reach and reactions"
        iconBg={green.bg}
        iconColor={green.fg}
        onPress={() => go("/analytics")}
      />
      <SheetOptionRow
        icon="share-social-outline"
        title="Share profile"
        subtitle={whisperLink(profile?.username)}
        iconBg={pink.bg}
        iconColor={pink.fg}
        onPress={shareProfile}
      />

      <SectionLabel label="Account" />
      <SheetOptionRow
        icon={verified ? "checkmark" : "diamond-outline"}
        title="Whisper Verified"
        subtitle={verifiedCopy}
        iconBg={gold.bg}
        iconColor={gold.fg}
        onPress={() => {
          vibrate("tap");
          onClose();
          requestAnimationFrame(onOpenVerification);
        }}
      />
      <SheetOptionRow
        icon="shield-checkmark-outline"
        title="Privacy & Security"
        subtitle="Anonymous by design"
        iconBg={teal.bg}
        iconColor={teal.fg}
        onPress={() => go("/settings")}
      />
      <SheetOptionRow
        icon="notifications-outline"
        title="Notifications"
        subtitle="What reaches your phone"
        iconBg={sky.bg}
        iconColor={sky.fg}
        onPress={() => go("/settings")}
      />

      <SectionLabel label="Support" />
      <SheetOptionRow
        icon="bulb-outline"
        title="Feedback"
        subtitle="Tell us what to fix"
        iconBg={amber.bg}
        iconColor={amber.fg}
        onPress={() => go("/feedback")}
      />
      <SheetOptionRow
        icon="headset-outline"
        title="Contact Support"
        subtitle="We answer every message"
        iconBg={violet.bg}
        iconColor={violet.fg}
        onPress={() => go("/support")}
      />
      <SheetOptionRow
        icon="document-text-outline"
        title="Community Guidelines"
        subtitle="The rules of the room"
        iconBg={slate.bg}
        iconColor={slate.fg}
        onPress={() => go({ pathname: "/legal", params: { slug: "guidelines" } })}
      />
      <SheetOptionRow
        icon="shield-outline"
        title="Privacy Policy"
        subtitle="What we collect — as little as possible"
        iconBg={teal.bg}
        iconColor={teal.fg}
        onPress={() => go({ pathname: "/legal", params: { slug: "privacy" } })}
      />
      <SheetOptionRow
        icon="reader-outline"
        title="Terms of Service"
        subtitle="The agreement you accepted"
        iconBg={slate.bg}
        iconColor={slate.fg}
        onPress={() => go({ pathname: "/legal", params: { slug: "terms" } })}
      />
    </Sheet>
  );
}

function SectionLabel({ label }: { label: string }) {
  const styles = useStyles(makeStyles);
  return <Text style={styles.sectionLabel}>{label}</Text>;
}

function SheetOptionRow({
  icon,
  title,
  subtitle,
  trailing,
  onPress,
  iconBg,
  iconColor,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  trailing?: string;
  onPress: () => void;
  iconBg: string;
  iconColor: string;
}) {
  const styles = useStyles(makeStyles);

  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
      onPress={() => {
        vibrate("tap");
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      <View style={[styles.rowIcon, { backgroundColor: iconBg }]}>
        <Ionicons name={icon} size={22} color={iconColor} />
      </View>
      <View style={styles.rowText}>
        <Text style={styles.rowTitle} numberOfLines={1}>
          {title}
        </Text>
        {subtitle ? (
          <Text style={styles.rowSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : null}
      </View>
      {trailing ? (
        <Text style={styles.rowTrailing} numberOfLines={1}>
          {trailing}
        </Text>
      ) : null}
      <Ionicons name="chevron-forward" size={18} color={COLORS.subtle} />
    </Pressable>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    sectionLabel: {
      color: COLORS.subtle,
      fontSize: 11,
      fontWeight: "700",
      letterSpacing: 1.4,
      textTransform: "uppercase",
      marginTop: 6,
      marginBottom: 2,
    },
    row: {
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "center",
      gap: 14,
      paddingVertical: 12,
      minHeight: 64,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: GLASS.border,
    },
    rowPressed: { opacity: 0.7 },
    rowIcon: {
      width: 48,
      height: 48,
      borderRadius: 14,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: { color: COLORS.text, fontSize: 16, fontWeight: "600" },
    rowSubtitle: { color: COLORS.muted, fontSize: 13, fontWeight: "500" },
    rowTrailing: { color: COLORS.muted, fontSize: 14, fontWeight: "500", flexShrink: 0, marginRight: 2 },
    themeRow: {
      flexDirection: "row",
      gap: 8,
      paddingLeft: 62,
      paddingVertical: 8,
    },
    themeChip: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      height: 32,
      borderRadius: 16,
      backgroundColor: FILLS[1],
      borderWidth: 1,
      borderColor: GLASS.border,
    },
    themeChipActive: {
      backgroundColor: COLORS.cyanSoft,
      borderColor: GLASS.borderStrong,
    },
    themeChipText: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
    themeChipTextActive: { color: COLORS.violet },
    footerBlock: { gap: 10 },
    coinButton: { borderRadius: RADIUS.pill, overflow: "hidden" },
    coinButtonFill: {
      height: 52,
      borderRadius: RADIUS.pill,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
    },
    coinButtonText: { color: COLORS.contrast, fontSize: 16, fontWeight: "700" },
    logoutButton: {
      height: 48,
      borderRadius: RADIUS.pill,
      backgroundColor: COLORS.danger,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
    },
    logoutText: { color: "#FFFFFF", fontSize: 15, fontWeight: "700" },
  });
