import { borderlessPopupStyle } from "@/lib/popupChrome";
import { useCallPriority } from "@/lib/useCallPriority";
import React, { useEffect, useRef, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { router, usePathname } from "expo-router";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { GradientButton } from "@/components/GradientButton";
import { Sheet } from "@/components/Sheet";
import { useMembership } from "@/lib/membership";
import { useSession } from "@/lib/session";
import { kvGetAsync, kvSetAsync } from "@/lib/storage";
import { invalidateVerifiedUser } from "@/lib/verified";
import { isAnnouncementPromptOpen, isIntroPromptPending, isTermsPromptOpen, subscribePromptState } from "@/lib/promptBus";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";
import { PREMIUM_REMINDER_WINDOW_MS, premiumExpiryReminder, premiumReminderDismissalKey } from "../../../shared/membership";

/** Optional reminder; the existing membership hook owns all server reads.
 * Dismissal is scoped to account + paid subscription, never to the old badge.
 * No purchase, renewal, coin deduction or badge activation happens here. */
export default function PremiumExpirationReminder() {
  const callBusy = useCallPriority();
  const styles = useStyles(makeStyles);
  const pathname = usePathname();
  const { userId } = useSession();
  const { state, refresh } = useMembership();
  const [ready, setReady] = useState(false);
  const [promptPending, setPromptPending] = useState(true);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const previousMembership = useRef("");
  const reminder = premiumExpiryReminder(state);
  const dismissalKey = userId && reminder ? premiumReminderDismissalKey(userId, reminder.subscriptionId) : null;

  useEffect(() => {
    const readPrompts = () => setPromptPending(isIntroPromptPending() || isTermsPromptOpen() || isAnnouncementPromptOpen());
    const unsubscribe = subscribePromptState(readPrompts);
    const timer = setTimeout(() => { setReady(true); readPrompts(); }, 2_000);
    return () => { unsubscribe(); clearTimeout(timer); };
  }, []);
  useEffect(() => {
    if (!dismissalKey) return;
    let active = true;
    void kvGetAsync(dismissalKey).then(value => {
      if (!active) return;
      setDismissedKey(value ? dismissalKey : null);
      setLoadedKey(dismissalKey);
    }, () => { if (active) { setDismissedKey(null); setLoadedKey(dismissalKey); } });
    return () => { active = false; };
  }, [dismissalKey]);

  const subscriptionId = state?.subscription?.id;
  const subscriptionStatus = state?.subscription?.status;
  useEffect(() => {
    const signature = `${userId ?? ""}:${subscriptionId ?? ""}:${subscriptionStatus ?? ""}`;
    if (userId && previousMembership.current && previousMembership.current !== signature) invalidateVerifiedUser(userId);
    previousMembership.current = signature;
  }, [userId, subscriptionId, subscriptionStatus]);
  const expiresAt = state?.subscription?.expires_at;
  const serverTime = state?.server_time;
  useEffect(() => {
    if (!expiresAt || !serverTime || state?.subscription?.status !== "active") return;
    const remaining = Date.parse(expiresAt) - Date.parse(serverTime);
    if (!Number.isFinite(remaining) || remaining <= 0) return;
    const delay = Math.min(2_147_483_647, Math.max(1, remaining > PREMIUM_REMINDER_WINDOW_MS ? remaining - PREMIUM_REMINDER_WINDOW_MS : remaining));
    const timer = setTimeout(() => { void refresh(); }, delay);
    return () => clearTimeout(timer);
  }, [expiresAt, serverTime, state?.subscription?.status, refresh]);

  const hiddenRoute = ["/login", "/signup", "/banned", "/change-password", "/complete-profile"].includes(pathname) || pathname.startsWith("/u/") || pathname.startsWith("/chat/");
  const visible = Boolean(reminder && dismissalKey && loadedKey === dismissalKey && dismissedKey !== dismissalKey && ready && !promptPending && !hiddenRoute);
  const dismiss = () => {
    if (!dismissalKey) return;
    setDismissedKey(dismissalKey);
    void kvSetAsync(dismissalKey, "1").catch(() => {});
  };
  const go = (route: "/coins" | "/premium") => { dismiss(); router.push(route); };
  if (!reminder) return null;
  const planName = reminder.tier === "gold" ? "Whisper Gold" : "Whisper Premium";
  const date = new Date(reminder.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  return <Sheet visible={visible && !callBusy} onClose={dismiss} title="A friendly heads-up" scroll maxHeightRatio={0.88}>
    <View style={borderlessPopupStyle(styles.content)}>
      <View style={borderlessPopupStyle(styles.icon)}><Ionicons name={reminder.tier === "gold" ? "ribbon-outline" : "diamond-outline"} size={29} color={COLORS.info} /></View>
      <Text style={styles.title}>Your {planName} ends soon</Text>
      <Text style={styles.message}>Keep connecting your way. Your membership ends on {date}. Renewing is entirely your choice.</Text>
      <View style={borderlessPopupStyle(styles.facts)}>
        <View style={borderlessPopupStyle(styles.fact)}><Text style={styles.label}>Expiration date</Text><Text style={styles.value}>{date}</Text></View>
        <View style={borderlessPopupStyle(styles.fact)}><Text style={styles.label}>Renewal price</Text><Text style={styles.value}>{reminder.renewalPrice.toLocaleString()} coins</Text></View>
        <View style={borderlessPopupStyle([styles.fact, styles.lastFact])}><Text style={styles.label}>Available balance</Text><Text style={[styles.value, reminder.shortfall > 0 && styles.short]}>{reminder.balance.toLocaleString()} coins</Text></View>
      </View>
      <Text style={styles.note}>{reminder.autoRenew
        ? reminder.shortfall > 0 ? `Automatic renewal needs ${reminder.shortfall.toLocaleString()} more coins. Top up before the renewal date to avoid a gap.` : "Keep enough coins available for your upcoming automatic renewal."
        : "Renewal in Whisper is manual. No coins are deducted automatically; make sure you have enough coins if you choose to renew."}</Text>
      <Text style={styles.note}>If membership lapses, Blue Premium Verification becomes inactive. A later renewal requires a new application and administrator approval.</Text>
      <GradientButton label="Manage renewal" onPress={() => go("/premium")} />
      <GradientButton label="Get coins" variant="glass" onPress={() => go("/coins")} />
      <Pressable accessibilityRole="button" accessibilityLabel="Dismiss expiration reminder" onPress={dismiss} style={borderlessPopupStyle(styles.later)}><Text style={styles.laterText}>Not now</Text></Pressable>
      <Text style={styles.fine}>Close this and keep using Whisper. We won’t ask again for this subscription cycle on this device.</Text>
    </View>
  </Sheet>;
}
const makeStyles = () => StyleSheet.create({
  content: { gap: 12, paddingBottom: 8 },
  icon: { width: 60, height: 60, borderRadius: 20, alignItems: "center", justifyContent: "center", alignSelf: "center", backgroundColor: COLORS.cyanSoft, marginBottom: 3 },
  title: { color: COLORS.text, fontSize: 24, lineHeight: 30, fontWeight: "800", textAlign: "center", letterSpacing: -0.5 },
  message: { color: COLORS.textSoft, fontSize: 14, lineHeight: 22, textAlign: "center" },
  facts: { borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.card, borderRadius: RADIUS.lg, paddingHorizontal: 14, marginVertical: 5 },
  fact: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  lastFact: { borderBottomWidth: 0 },
  label: { color: COLORS.muted, fontSize: 12, flexShrink: 1 }, value: { color: COLORS.text, fontSize: 12, fontWeight: "700", textAlign: "right", flexShrink: 1 },
  short: { color: COLORS.danger },
  note: { color: COLORS.muted, fontSize: 12, lineHeight: 19 },
  later: { minHeight: 44, alignItems: "center", justifyContent: "center" }, laterText: { color: COLORS.textSoft, fontSize: 13, fontWeight: "600" },
  fine: { color: COLORS.muted, fontSize: 11, lineHeight: 17, textAlign: "center" },
});
