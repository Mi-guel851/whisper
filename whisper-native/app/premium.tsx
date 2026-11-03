import React, { useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Screen } from "@/components/Screen";
import { GlassCard } from "@/components/GlassCard";
import { GradientButton } from "@/components/GradientButton";
import { VerificationCenter } from "@/components/membership/VerificationCenter";
import { purchaseMembership, useMembership } from "@/lib/membership";
import { useToast } from "@/lib/toast";
import { COLORS, GRADIENT_COLORS, RADIUS, useStyles } from "@/lib/theme";
import { MANUAL_RENEWAL_COPY, MEMBERSHIP_HEADLINE, MEMBERSHIP_TIERS, membershipActionLabel, membershipPurchaseCopy, newRequestKey, planFor, remainingAllowance, type MembershipTier } from "../../shared/membership";

const benefits = (tier: MembershipTier) => {
  const p = planFor(tier);
  return [
    ["chatbubbles-outline", `${p.chat_unlocks} private chat unlocks each cycle`],
    ["lock-open-outline", "Unlocked conversations stay permanent"],
    ["sparkles-outline", tier === "free" ? "Hints · 4 coins each" : `${p.hints} included hints each cycle`],
    ["mic-outline", "Free text, voice notes and all stickers"],
    ["image-outline", tier === "free" ? "Chat photos · 10 coins each" : "Chat photos included"],
    ["videocam-outline", p.calls ? "Voice and video calls included" : "Calls with Premium or Gold"],
    ["images-outline", `${p.feed_photos} public feed photos per post`],
    ["shield-checkmark-outline", tier === "gold" ? "Separate Blue or White verification review" : tier === "premium" ? "Separate Blue verification review" : "Anonymous messaging always included"],
  ] as const;
};
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";

export default function MembershipScreen() {
  const styles = useStyles(makeStyles);
  const { state, loading, error, refresh } = useMembership();
  const { showToast } = useToast();
  const [selected, setSelected] = useState<"premium" | "gold" | null>(null);
  const [busy, setBusy] = useState(false);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef({ tier: "", key: "" });
  const tier = state?.tier ?? "free";
  const openPurchase = (target: "premium" | "gold") => {
    if (request.current.tier !== target || !request.current.key) request.current = { tier: target, key: newRequestKey() };
    setSelected(target); setPurchaseError(null);
  };
  const confirm = async () => {
    if (!selected || busy) return;
    setBusy(true); setPurchaseError(null);
    const result = await purchaseMembership(selected, request.current.key);
    setBusy(false);
    if (result.success) { setSelected(null); request.current = { tier: "", key: "" }; showToast("Membership confirmed. Connect more, your way."); await refresh(); }
    else setPurchaseError(result.error ?? "Please try again.");
  };
  return <Screen padded={false}>
    <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} tintColor={COLORS.cyan} />}>
      <View style={styles.header}><Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={styles.iconButton}><Ionicons name="arrow-back" size={21} color={COLORS.text} /></Pressable><Text style={styles.brand}>Whisper membership</Text><Pressable accessibilityRole="button" accessibilityLabel="Open coin store" onPress={() => router.push("/coins")} style={styles.coinLink}><Ionicons name="add-circle-outline" size={17} color={COLORS.cyan} /><Text style={styles.coinLinkText}>Coins</Text></Pressable></View>
      <View style={styles.hero}><Text style={styles.eyebrow}>MORE CONNECTION. THE SAME PRIVACY.</Text><Text style={styles.headline}>{MEMBERSHIP_HEADLINE}</Text><Text style={styles.subtitle}>More conversations, discoveries and ways to be yourself. Your identity stays yours.</Text><View style={styles.trust}><Ionicons name="shield-checkmark-outline" size={15} color={COLORS.cyan} /><Text style={styles.trustText}>Anonymous by design · Manual renewal only</Text></View></View>
      {error && <GlassCard style={styles.section}><Text style={styles.error}>{error}</Text><GradientButton label="Try again" variant="glass" onPress={() => void refresh()} /></GlassCard>}
      {state && <GlassCard style={styles.section}><Text style={styles.eyebrow}>YOUR MEMBERSHIP</Text><View style={styles.statusRow}><Text style={styles.cardTitle}>{planFor(tier).name}</Text><View style={styles.pill}><Text style={styles.pillText}>{state.subscription?.status === "active" ? "Active" : "Free plan"}</Text></View></View><Text style={styles.body}>{state.subscription ? `${dateLabel(state.subscription.starts_at)} – ${dateLabel(state.subscription.expires_at)}` : "Free forever. Upgrade when you want more room to connect."}</Text><Text style={styles.fine}>{state.permanent_unlocks} conversations permanently unlocked</Text>{state.next_subscription ? <Text style={styles.renewal}>Renewal scheduled for {dateLabel(state.next_subscription.starts_at)}</Text> : state.subscription ? <GradientButton label="Renew manually" variant="glass" size="sm" onPress={() => openPurchase(state.subscription!.tier)} /> : null}</GlassCard>}
      <View style={styles.sectionHeading}><Text style={styles.eyebrow}>FIND YOUR KIND OF MORE</Text><Text style={styles.sectionTitle}>Benefits first. Coins second.</Text><Text style={styles.fine}>30-day cycles · Gold allowances replace Premium, never stack</Text></View>
      {MEMBERSHIP_TIERS.map(planTier => <GlassCard key={planTier} style={[styles.plan, planTier === "gold" && styles.goldPlan]}>
        <View style={styles.statusRow}><View style={styles.planIcon}><Ionicons name={planTier === "gold" ? "diamond-outline" : planTier === "premium" ? "sparkles-outline" : "chatbubbles-outline"} size={23} color={COLORS.cyan} /></View>{tier === planTier && <View style={styles.pill}><Text style={styles.pillText}>Current plan</Text></View>}</View>
        <Text style={styles.cardTitle}>{planFor(planTier).name}</Text><Text style={styles.body}>{planTier === "free" ? "A private place to start connecting." : planTier === "premium" ? "More conversations. More discovery." : "Our fullest way to connect and share."}</Text>
        <View style={styles.benefits}>{benefits(planTier).map(([icon, label]) => <View key={label} style={styles.benefit}><Ionicons name={icon} size={16} color={COLORS.cyan} /><Text style={styles.benefitText}>{label}</Text></View>)}</View>
        <View style={styles.price}><Text style={styles.priceNumber}>{planTier === "free" ? "Free" : planFor(planTier).price.toLocaleString()}</Text>{planTier !== "free" && <Text style={styles.body}>coins / 30 days</Text>}</View>
        {planTier === "free" ? <GradientButton label="Keep connecting" variant="glass" onPress={() => router.push("/public-feed")} /> : <GradientButton label={membershipActionLabel(tier, planTier, Boolean(state?.next_subscription))} variant={planTier === "gold" ? "primary" : "glass"} disabled={loading || !state || (tier === "gold" && planTier === "premium") || (tier === planTier && Boolean(state?.next_subscription))} onPress={() => openPurchase(planTier)} />}
      </GlassCard>)}
      {state?.usage && <GlassCard style={styles.section}><Text style={styles.eyebrow}>THIS CYCLE</Text><Text style={styles.cardTitle}>Your room to connect</Text>{[{ label: "Private chat unlocks", used: state.usage.chat_unlocks, limit: state.usage.chat_limit }, { label: "Included hints", used: state.usage.hints, limit: state.usage.hint_limit }].map(item => <View key={item.label} style={styles.usage}><View style={styles.statusRow}><Text style={styles.benefitText}>{item.label}</Text><Text style={styles.fine}>{item.limit ? `${remainingAllowance(item.used, item.limit)} left` : "4 coins per hint"}</Text></View><View style={styles.track}><View style={[styles.fill, { width: `${item.limit ? Math.min(100, item.used / item.limit * 100) : 0}%` }]} /></View><Text style={styles.fine}>{item.used} of {item.limit} used · Refreshes {dateLabel(state.usage.cycle_end)}</Text></View>)}</GlassCard>}
      <VerificationCenter />
      <GlassCard style={styles.section}><Text style={styles.cardTitle}>Nothing you’ve built gets left behind.</Text><Text style={styles.body}>Posts, messages, friendships and unlocked chats remain intact when a membership ends. {MANUAL_RENEWAL_COPY}</Text><Text style={styles.fine}>Premium to Gold costs the full 2,000 coins and starts a fresh period immediately. No prorated refunds or credits. Verification always needs separate approval. Fair-use and moderation limits apply to everyone.</Text></GlassCard>
      <Text style={styles.footer}>Whisper · Connection without exposure</Text>
    </ScrollView>
    <Modal visible={Boolean(selected)} transparent animationType="fade" onRequestClose={() => { if (!busy) setSelected(null); }}>
      <View style={styles.modalBackdrop}><View style={styles.modalCard}><Text style={styles.eyebrow}>ONE MANUAL PURCHASE</Text><Text style={styles.modalTitle}>{selected ? membershipPurchaseCopy(tier, selected).title : "Confirm membership"}</Text>{selected && <><View style={styles.price}><Text style={styles.priceNumber}>{membershipPurchaseCopy(tier, selected).price.toLocaleString()}</Text><Text style={styles.body}>coins · 30 days</Text></View><Text style={styles.body}>{membershipPurchaseCopy(tier, selected).detail}</Text><Text style={styles.fine}>Available balance: {state?.balance.toLocaleString() ?? "—"} coins. Your existing chats and posts stay intact. No badge is granted automatically.</Text>{purchaseError && <Text style={styles.error}>{purchaseError}</Text>}{purchaseError?.includes("coins") && <GradientButton label="Open coin store" variant="glass" onPress={() => { setSelected(null); router.push("/coins"); }} />}<View style={styles.modalActions}><GradientButton label="Not now" variant="glass" disabled={busy} onPress={() => setSelected(null)} /><GradientButton label="Confirm purchase" loading={busy} onPress={() => void confirm()} /></View></>}</View></View>
    </Modal>
  </Screen>;
}
const makeStyles = () => StyleSheet.create({
  content: { padding: 18, paddingBottom: 50, maxWidth: 760, width: "100%", alignSelf: "center" }, header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }, brand: { color: COLORS.text, fontSize: 14, fontWeight: "700" }, iconButton: { padding: 8 }, coinLink: { flexDirection: "row", gap: 5, alignItems: "center", padding: 8 }, coinLinkText: { color: COLORS.cyan, fontSize: 12, fontWeight: "700" },
  hero: { alignItems: "center", paddingVertical: 24, paddingHorizontal: 6 }, eyebrow: { color: COLORS.cyan, fontSize: 9, fontWeight: "800", letterSpacing: 1.2 }, headline: { color: COLORS.text, fontSize: 37, lineHeight: 41, fontWeight: "800", letterSpacing: -1.5, textAlign: "center", marginVertical: 17 }, subtitle: { color: COLORS.textSoft, fontSize: 13, lineHeight: 21, textAlign: "center", maxWidth: 480 }, trust: { flexDirection: "row", gap: 6, alignItems: "center", marginTop: 18 }, trustText: { color: COLORS.muted, fontSize: 10 },
  section: { marginBottom: 18 }, sectionHeading: { marginBottom: 18, marginTop: 10 }, sectionTitle: { color: COLORS.text, fontSize: 26, fontWeight: "800", letterSpacing: -0.7, marginTop: 7 }, cardTitle: { color: COLORS.text, fontSize: 23, fontWeight: "800", letterSpacing: -0.5, marginVertical: 9 }, statusRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }, body: { color: COLORS.textSoft, fontSize: 12, lineHeight: 19 }, fine: { color: COLORS.muted, fontSize: 10, lineHeight: 16, marginVertical: 7 }, renewal: { color: COLORS.cyan, fontSize: 12, fontWeight: "700", marginTop: 8 },
  pill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface }, pillText: { color: COLORS.textSoft, fontSize: 9, fontWeight: "700" }, plan: { marginBottom: 16 }, goldPlan: { borderColor: COLORS.purple }, planIcon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.surface }, benefits: { gap: 13, marginVertical: 20 }, benefit: { flexDirection: "row", gap: 10, alignItems: "center" }, benefitText: { color: COLORS.text, fontSize: 12, fontWeight: "600", flex: 1 }, price: { flexDirection: "row", alignItems: "baseline", gap: 8, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 15, marginBottom: 16 }, priceNumber: { color: COLORS.text, fontSize: 31, fontWeight: "800", letterSpacing: -1 }, usage: { marginTop: 17 }, track: { height: 7, borderRadius: 99, backgroundColor: COLORS.border, overflow: "hidden", marginTop: 6 }, fill: { height: "100%", backgroundColor: COLORS.cyan, borderRadius: 99 },
  error: { color: COLORS.danger, fontSize: 12, lineHeight: 18, marginVertical: 10 }, footer: { color: COLORS.muted, fontSize: 10, textAlign: "center", marginTop: 12 }, modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,.65)", alignItems: "center", justifyContent: "center", padding: 22 }, modalCard: { width: "100%", maxWidth: 460, backgroundColor: COLORS.card, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, padding: 24 }, modalTitle: { color: COLORS.text, fontSize: 25, fontWeight: "800", letterSpacing: -0.6, marginVertical: 13 }, modalActions: { gap: 9, marginTop: 16 },
});
