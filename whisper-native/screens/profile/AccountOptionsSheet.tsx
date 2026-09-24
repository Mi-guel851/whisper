import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";

import { Sheet } from "@/components/Sheet";
import { resetBadges } from "@/lib/badges";
import { vibrate } from "@/lib/haptics";
import { detachNotifications } from "@/lib/push";
import { useSession } from "@/lib/session";
import { useTheme } from "@/lib/ThemeProvider";
import { COLORS, GLASS, useStyles } from "@/lib/theme";
import type { Profile } from "@/lib/types";

/**
 * The account options sheet — the profile tab's "⋯" menu.
 *
 * Native port of the web `ProfileOptionsSheet` own-mode: the seven links the
 * old profile page listed (Appearance → Terms of Service), each a 36pt purple
 * icon well + label/subtitle + right chevron, then a quiet red Logout pill.
 * No Coin Store banner, no AI/analytics/share shortcuts — those live elsewhere.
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

/** "Sep 24, 2026" — kept for VerificationStatusSheet's imports. */
export function formatVerifiedUntil(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

type AccountRow = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  route: Parameters<typeof router.push>[0];
};

/** Web `ACCOUNT_LINKS`, same order and copy. */
const ACCOUNT_ROWS: AccountRow[] = [
  { icon: "color-palette", title: "Appearance", subtitle: "", route: "/appearance" },
  { icon: "settings-outline", title: "Settings", subtitle: "Adjust account preferences", route: "/settings" },
  { icon: "bulb-outline", title: "Feedback", subtitle: "Share your thoughts", route: "/feedback" },
  { icon: "headset-outline", title: "Contact Support", subtitle: "Get help with your account", route: "/contact-support" },
  { icon: "document-text-outline", title: "Community Guidelines", subtitle: "Read the rules", route: "/community-guidelines" },
  { icon: "shield-outline", title: "Privacy Policy", subtitle: "How your data is handled", route: "/privacy" },
  { icon: "reader-outline", title: "Terms of Service", subtitle: "Read the app terms", route: "/terms" },
];

export function AccountOptionsSheet({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
  /** Accepted so ProfileScreen's call site stays unchanged; unused here. */
  profile?: Profile | null;
  verification?: VerificationSummary | null;
  onAskAi?: () => void;
  onOpenVerification?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { signOut } = useSession();
  const { themeId, resolvedTheme } = useTheme();

  const themeLabel = themeId === "system" ? "System" : resolvedTheme === "light" ? "Light" : "Dark";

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

  const footer = (
    <View style={styles.footerBlock}>
      <View style={styles.footerDivider} />
      <View style={styles.logoutWrap}>
        <Pressable
          onPress={confirmSignOut}
          style={({ pressed }) => [styles.logoutButton, pressed && styles.logoutPressed]}
          accessibilityRole="button"
          accessibilityLabel="Logout"
        >
          <Ionicons name="log-out-outline" size={16} color={COLORS.danger} />
          <Text style={styles.logoutText}>Logout</Text>
        </Pressable>
      </View>
    </View>
  );

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Account options"
      subtitle="Everything the old profile page listed, in one place."
      showClose
      scroll
      footer={footer}
    >
      <View style={styles.list}>
        {ACCOUNT_ROWS.map((row, index) => {
          const subtitle = row.title === "Appearance" ? themeLabel : row.subtitle;
          const isLast = index === ACCOUNT_ROWS.length - 1;
          return (
            <View key={row.title}>
              <Pressable
                style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
                onPress={() => go(row.route)}
                accessibilityRole="button"
                accessibilityLabel={row.title}
              >
                <View style={styles.rowIcon}>
                  <Ionicons name={row.icon} size={18} color={iconFg()} />
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {row.title}
                  </Text>
                  {subtitle ? (
                    <Text style={styles.rowSubtitle} numberOfLines={1}>
                      {subtitle}
                    </Text>
                  ) : null}
                </View>
                <Ionicons name="chevron-forward" size={14} color="#BBBBBB" style={styles.rowChevron} />
                {isLast ? null : <View style={styles.rowDivider} />}
              </Pressable>
            </View>
          );
        })}
      </View>
    </Sheet>
  );
}

/** Spec's #7C5CFC / #EDE9FF on light; a dark-safe violet pair on dark. */
function iconFg(): string {
  return GLASS.tint === "light" ? "#7C5CFC" : "#C4B5FD";
}

function iconBg(): string {
  return GLASS.tint === "light" ? "#EDE9FF" : "rgba(139,92,246,0.20)";
}

const makeStyles = () =>
  StyleSheet.create({
    list: { paddingTop: 4 },
    row: {
      flexDirection: "row",
      flexWrap: "nowrap",
      alignItems: "center",
      gap: 12,
      minHeight: 64,
      paddingVertical: 10,
    },
    rowPressed: { opacity: 0.72 },
    rowIcon: {
      width: 36,
      height: 36,
      borderRadius: 10,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
      backgroundColor: iconBg(),
    },
    rowText: { flex: 1, minWidth: 0, gap: 2 },
    rowTitle: { color: COLORS.text, fontSize: 15, fontWeight: "600" },
    rowSubtitle: { color: COLORS.muted, fontSize: 12, fontWeight: "400" },
    rowChevron: { flexShrink: 0, marginRight: 2 },
    /* Inset hairline: starts after the icon well (36 + 12 gap), not the edge. */
    rowDivider: {
      position: "absolute",
      left: 48,
      right: 0,
      bottom: 0,
      height: 1,
      backgroundColor: GLASS.tint === "light" ? "#E5E5EA" : GLASS.border,
    },
    footerBlock: { paddingTop: 0 },
    footerDivider: {
      height: 1,
      backgroundColor: GLASS.tint === "light" ? "#E5E5EA" : GLASS.border,
      marginVertical: 8,
    },
    logoutWrap: {
      alignItems: "center",
      paddingBottom: 24,
      paddingTop: 4,
    },
    logoutButton: {
      width: 160,
      height: 44,
      borderRadius: 22,
      backgroundColor: GLASS.tint === "light" ? "#FFFFFF" : "rgba(255,255,255,0.06)",
      borderWidth: 1,
      borderColor: GLASS.tint === "light" ? "#EEEEEE" : GLASS.border,
      alignItems: "center",
      justifyContent: "center",
      flexDirection: "row",
      gap: 8,
    },
    logoutPressed: { opacity: 0.85 },
    logoutText: { color: COLORS.danger, fontSize: 15, fontWeight: "600" },
  });
