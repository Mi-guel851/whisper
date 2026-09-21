import { Ionicons } from "@expo/vector-icons";
import { BlurView } from "expo-blur";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { BLUR_METHOD } from "@/lib/blur";
import { resetBadges } from "@/lib/badges";
import { vibrate } from "@/lib/haptics";
import { detachNotifications } from "@/lib/push";
import { whisperLink } from "@/lib/profile";
import { useSession } from "@/lib/session";
import { useTheme, type ThemePreference } from "@/lib/ThemeProvider";
import { GLASS } from "@/lib/theme";
import type { Profile } from "@/lib/types";

/**
 * The account options sheet — the profile tab's "⋯" menu.
 *
 * Replaces the old long scrolling account list with a compact, grouped sheet:
 * three labelled groups (Profile / Account / Support) of the destinations the
 * app already ships, plus the two money-and-exit actions pinned to the bottom
 * where thumbs already are.
 *
 * ROUTE NOTES, because the sheet names screens the web app has and this app
 * implements slightly differently — every destination here is an *existing*
 * native route, nothing new:
 *
 *   Appearance      the theme chips live in-row (the same ThemeProvider the
 *                    settings screen's Appearance section uses — Dark/Light/
 *                    System applied instantly)
 *   Analytics       /analytics, the native engagement dashboard
 *   Whisper Verified  centered status dialog; its explicit Manage action opens
 *                    /coins when payment or renewal is needed
 *   Privacy/Notifs  /settings, which hosts the notification switches and the
 *                    privacy rows natively
 *   Legal trio      /legal?slug=…, one renderer for all three documents
 *
 * Animation: pops in place on `Animated.spring` (scale + fade) — the same
 * centered-dialog entrance every popup in the app uses.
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
  /** Opens the Whispers AI panel (the old sparkle button, now in here). */
  onAskAi: () => void;
  /** Opens the centered verification status dialog, not the coin store. */
  onOpenVerification: () => void;
}) {
  const styles = sheetStyles;
  const { signOut } = useSession();
  const { themeId, setThemeId } = useTheme();

  const [mounted, setMounted] = useState(visible);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const pop = useRef(new Animated.Value(0)).current;
  const backdrop = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (visible) {
      setMounted(true);
      setAppearanceOpen(false);
      pop.setValue(0);
      backdrop.setValue(0);
      Animated.parallel([
        Animated.spring(pop, { toValue: 1, friction: 8, tension: 65, useNativeDriver: true }),
        Animated.timing(backdrop, { toValue: 1, duration: 180, easing: Easing.out(Easing.quad), useNativeDriver: true }),
      ]).start();
      return;
    }
    if (!mounted) return;

    Animated.parallel([
      Animated.timing(pop, { toValue: 0, duration: 200, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.timing(backdrop, { toValue: 0, duration: 170, easing: Easing.in(Easing.quad), useNativeDriver: true }),
    ]).start(({ finished }) => {
      if (finished) setMounted(false);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  if (!mounted) return null;

  const go = (route: Parameters<typeof router.push>[0]) => {
    vibrate("tap");
    onClose();
    /* Let the close animation own the frame before the push transitions. */
    requestAnimationFrame(() => router.push(route));
  };

  const doSignOut = async () => {
    onClose();
    /* The settings screen's exact exit: detach this device's push listener,
       clear the tab badges, then end the session — the root layout takes the
       user to sign-in from there. */
    try {
      detachNotifications();
      resetBadges();
    } catch {
      /* Nothing about the sign-out depends on the detach succeeding. */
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

  return (
    <Modal transparent visible animationType="none" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Animated.View style={[styles.backdrop, { opacity: backdrop }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close menu" />
        </Animated.View>

        <Animated.View style={[styles.sheet, { transform: [{ scale: pop }], opacity: pop }]}>
          <BlurView
            intensity={GLASS.sheet.intensity}
            tint={GLASS.tint}
            experimentalBlurMethod={BLUR_METHOD}
            style={StyleSheet.absoluteFill}
          />
          <ScrollView style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false} bounces={false}>
            {/* --- PROFILE ------------------------------------------------ */}
            <SectionLabel label="Profile" />
            <SheetOptionRow
              icon="sparkles-outline"
              title="Whispers AI"
              subtitle="Ask how anything works"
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
              onPress={() => go("/create-whisper")}
            />
            <SheetOptionRow
              icon="color-palette-outline"
              title="Appearance"
              subtitle={themeId === "system" ? "System · follows your phone" : themeId === "light" ? "Light" : "Dark"}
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
                      {active ? <Ionicons name="checkmark" size={13} color="#c084fc" /> : null}
                    </Pressable>
                  );
                })}
              </View>
            ) : null}
            <SheetOptionRow icon="settings-outline" title="Settings" subtitle="Notifications, wallet, haptics" onPress={() => go("/settings")} />
            <SheetOptionRow icon="stats-chart-outline" title="Analytics" subtitle="Reach and reactions" onPress={() => go("/analytics")} />
            <SheetOptionRow icon="share-social-outline" title="Share profile" subtitle={whisperLink(profile?.username)} onPress={shareProfile} />

            {/* --- ACCOUNT ------------------------------------------------ */}
            <SectionLabel label="Account" />
            <SheetOptionRow
              icon="diamond-outline"
              title="Whisper Verified"
              subtitle={verifiedCopy}
              verified={verified}
              onPress={() => {
                vibrate("tap");
                onClose();
                requestAnimationFrame(onOpenVerification);
              }}
            />
            <SheetOptionRow icon="shield-checkmark-outline" title="Privacy & Security" subtitle="Anonymous by design" onPress={() => go("/settings")} />
            <SheetOptionRow icon="notifications-outline" title="Notifications" subtitle="What reaches your phone" onPress={() => go("/settings")} />

            {/* --- SUPPORT ------------------------------------------------ */}
            <SectionLabel label="Support" />
            <SheetOptionRow icon="bulb-outline" title="Feedback" subtitle="Tell us what to fix" onPress={() => go("/feedback")} />
            <SheetOptionRow icon="headset-outline" title="Contact Support" subtitle="We answer every message" onPress={() => go("/support")} />
            <SheetOptionRow icon="document-text-outline" title="Community Guidelines" subtitle="The rules of the room" onPress={() => go({ pathname: "/legal", params: { slug: "guidelines" } })} />
            <SheetOptionRow icon="shield-outline" title="Privacy Policy" subtitle="What we collect — as little as possible" onPress={() => go({ pathname: "/legal", params: { slug: "privacy" } })} />
            <SheetOptionRow icon="reader-outline" title="Terms of Service" subtitle="The agreement you accepted" onPress={() => go({ pathname: "/legal", params: { slug: "terms" } })} />
          </ScrollView>

          {/* --- Bottom actions ------------------------------------------ */}
          <View style={styles.bottomActions}>
            <Pressable
              onPress={() => go("/coins")}
              style={styles.coinButton}
              accessibilityRole="button"
              accessibilityLabel="Open the coin store"
            >
              <LinearGradient
                colors={["#22d3ee", "#a855f7"]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 0 }}
                style={styles.coinButtonFill}
              >
                <Text style={styles.coinButtonText}>💰 Coin Store</Text>
                <Ionicons name="chevron-forward" size={14} color="rgba(255,255,255,0.85)" />
              </LinearGradient>
            </Pressable>

            <Pressable
              onPress={confirmSignOut}
              style={styles.logoutButton}
              accessibilityRole="button"
              accessibilityLabel="Log out"
            >
              <Text style={styles.logoutText}>🚪 Log out</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

function SectionLabel({ label }: { label: string }) {
  const styles = sheetStyles;
  return <Text style={styles.sectionLabel}>{label}</Text>;
}

function SheetOptionRow({
  icon,
  title,
  subtitle,
  onPress,
  verified = false,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle?: string;
  onPress: () => void;
  /** Draws the icon in the gradient verified style instead of plain glass. */
  verified?: boolean;
}) {
  const styles = sheetStyles;

  const iconBox = (
    <View style={[styles.rowIcon, verified && styles.rowIconVerified]}>
      {verified ? (
        <Ionicons name="checkmark" size={16} color="#ffffff" />
      ) : (
        <Ionicons name={icon} size={16} color="#e6e1ff" />
      )}
    </View>
  );

  return (
    <Pressable
      style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
      onPress={() => {
        vibrate("tap");
        onPress();
      }}
      accessibilityRole="button"
      accessibilityLabel={title}
    >
      {verified ? (
        <LinearGradient colors={["#22d3ee", "#a855f7"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.rowIconGradient}>
          {iconBox}
        </LinearGradient>
      ) : (
        iconBox
      )}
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
      <Ionicons name="chevron-forward" size={15} color="rgba(255,255,255,0.2)" />
    </Pressable>
  );
}

const sheetStyles = StyleSheet.create({
  root: { flex: 1, justifyContent: "center", paddingHorizontal: 18 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(2,2,10,0.55)" },
  /* Centered modal dialog — pops in the middle of the screen like every other
     Whisper popup, not a slider from the bottom edge. */
  sheet: {
    alignSelf: "center",
    width: "100%",
    maxWidth: 420,
    backgroundColor: "rgba(15,10,30,0.78)",
    borderRadius: 24,
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
    maxHeight: "82%",
    overflow: "hidden",
  },
  scroll: { maxHeight: 480 },
  content: { paddingHorizontal: 16, paddingTop: 14, paddingBottom: 4 },
  sectionLabel: {
    color: "rgba(255,255,255,0.35)",
    fontSize: 10.5,
    fontWeight: "800",
    letterSpacing: 1.2,
    textTransform: "uppercase",
    marginTop: 14,
    marginBottom: 4,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 9,
    minHeight: 54,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: "rgba(255,255,255,0.05)",
  },
  rowIconGradient: { borderRadius: 10 },
  rowIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.06)",
    alignItems: "center",
    justifyContent: "center",
  },
  rowIconVerified: { backgroundColor: "transparent" },
  rowText: { flex: 1, gap: 1 },
  rowTitle: { color: "#ffffff", fontSize: 14, fontWeight: "600" },
  rowSubtitle: { color: "rgba(255,255,255,0.4)", fontSize: 12 },
  themeRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 48,
    paddingVertical: 8,
  },
  themeChip: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    height: 30,
    borderRadius: 15,
    backgroundColor: "rgba(255,255,255,0.05)",
    borderWidth: 1,
    borderColor: "rgba(255,255,255,0.08)",
  },
  themeChipActive: {
    backgroundColor: "rgba(139,92,246,0.16)",
    borderColor: "rgba(139,92,246,0.3)",
  },
  themeChipText: { color: "rgba(255,255,255,0.55)", fontSize: 11.5, fontWeight: "600" },
  themeChipTextActive: { color: "#c084fc" },
  bottomActions: { paddingHorizontal: 16, paddingTop: 6, paddingBottom: 14, gap: 8 },
  coinButton: { borderRadius: 12, overflow: "hidden" },
  coinButtonFill: {
    height: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 4,
  },
  coinButtonText: { color: "#ffffff", fontSize: 14, fontWeight: "700" },
  logoutButton: {
    height: 44,
    borderRadius: 14,
    backgroundColor: "#dc2626",
    alignItems: "center",
    justifyContent: "center",
    marginTop: 8,
  },
  logoutText: { color: "#ffffff", fontSize: 14, fontWeight: "700" },
});
