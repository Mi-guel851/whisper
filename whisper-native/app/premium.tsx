import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { LinearGradient } from "expo-linear-gradient";
import Animated, { Extrapolation, FadeInDown, LinearTransition, cancelAnimation, interpolate, interpolateColor, useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming, type SharedValue } from "react-native-reanimated";
import { useReducedMotion } from "@/components/ui/useReducedMotion";
import { useTheme } from "@/lib/ThemeProvider";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { Screen } from "@/components/Screen";
import { GlassCard } from "@/components/GlassCard";
import { GradientButton } from "@/components/GradientButton";
import { AnimatedDisclosure } from "@/components/membership/AnimatedDisclosure";
import { VerificationCenter } from "@/components/membership/VerificationCenter";
import { purchaseMembership, useMembership } from "@/lib/membership";
import { useToast } from "@/lib/toast";
import { COLORS, GRADIENT_COLORS, MEMBERSHIP_TIER_TOKENS, RADIUS, useStyles } from "@/lib/theme";
import { MANUAL_RENEWAL_COPY, MEMBERSHIP_HEADLINE, MEMBERSHIP_TIERS, MEMBERSHIP_POLICY, membershipActionLabel, membershipPurchaseCopy, newRequestKey, planFor, type MembershipTier } from "../../shared/membership";

const benefits = (tier: MembershipTier, policy = MEMBERSHIP_POLICY) => {
  const p = policy.plans[tier];
  return [
    ["chatbubbles-outline", `${p.chat_unlocks} private chat unlocks each cycle`],
    ["lock-open-outline", "Unlocked conversations stay permanent"],
    ["sparkles-outline", tier === "free" ? `Hints · ${policy.hint_coin_cost} coins each` : `${p.hints} included hints each cycle`],
    ["mic-outline", "Free text, voice notes and all stickers"],
    ["image-outline", tier === "free" ? `Chat photos · ${policy.chat_photo_coin_cost} coins each` : "Chat photos included"],
    ["videocam-outline", p.calls ? "Voice and video calls included" : "Calls with Premium or Gold"],
    ["images-outline", `${p.feed_photos} public feed photos per post`],
    ["shield-checkmark-outline", tier === "gold" ? "Separate Blue or White verification review" : tier === "premium" ? "Separate Blue verification review" : "Anonymous messaging always included"],
  ] as const;
};
function planActionLabel(current: MembershipTier, target: "premium" | "gold", scheduled: boolean) {
  const existing = membershipActionLabel(current, target, scheduled);
  if (current === target) return scheduled ? existing : "Renew";
  if (current === "gold" && target === "premium") return existing;
  return target === "premium" ? "Get Premium" : "Get Gold";
}
const dateLabel = (value?: string | null) => value ? new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";

function TierGradientLayer({ index, slide, colors }: { index: number; slide: SharedValue<number>; colors: readonly [string, string] }) {
  const style = useAnimatedStyle(() => ({ opacity: interpolate(slide.value, [index - 1, index, index + 1], [0, 1, 0], Extrapolation.CLAMP) }));
  return <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, style]}><LinearGradient colors={colors} style={StyleSheet.absoluteFill} /></Animated.View>;
}
function TierGradient({ slide, mode }: { slide: SharedValue<number>; mode: "light" | "dark" }) {
  return <>{MEMBERSHIP_TIERS.map((tier, index) => <TierGradientLayer key={tier} index={index} slide={slide} colors={[MEMBERSHIP_TIER_TOKENS[mode][tier].accent1, MEMBERSHIP_TIER_TOKENS[mode][tier].accent2]} />)}</>;
}

function UsageProgress({ label, used, limit, reduced }: { label: string; used: number; limit: number; reduced: boolean }) {
  const styles = useStyles(makeStyles);
  const progress = useSharedValue(0);
  useEffect(() => { progress.value = withTiming(Math.min(100, used / limit * 100), { duration: reduced ? 0 : 500 }); }, [used, limit, reduced, progress]);
  const fillStyle = useAnimatedStyle(() => ({ width: `${progress.value}%` }));
  return <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{min: 0, max: limit, now: Math.min(used, limit)}}><Animated.View style={[styles.fill, fillStyle]} /></View>;
}

export default function MembershipScreen() {
  const styles = useStyles(makeStyles);
  const { resolvedTheme } = useTheme();
  const reducedMotion = useReducedMotion();
  const slide = useSharedValue(1);
  const shimmer = useSharedValue(-1);
  const [switchWidth, setSwitchWidth] = useState(0);
  const shimmerStyle = useAnimatedStyle(() => ({ opacity: 0.16, transform: [{ translateX: shimmer.value * 400 }, { rotate: "18deg" }] }));
  const slideStyle = useAnimatedStyle(() => ({ transform: [{ translateX: slide.value * switchWidth / 3 }] }));
  const palette = MEMBERSHIP_TIER_TOKENS[resolvedTheme];
  const tierFrameStyle = useAnimatedStyle(() => ({
    borderColor: interpolateColor(slide.value, [0, 1, 2], [palette.free.border, palette.premium.border, palette.gold.border]),
    backgroundColor: interpolateColor(slide.value, [0, 1, 2], [palette.free.wash, palette.premium.wash, palette.gold.wash]),
  }));
  const priceStyle = useAnimatedStyle(() => ({ color: interpolateColor(slide.value, [0, 1, 2], [palette.free.icon, palette.premium.icon, palette.gold.icon]) }));
  const { state, loading, error, refresh } = useMembership();
  const { showToast } = useToast();
  const [selected, setSelected] = useState<"premium" | "gold" | null>(null);
  const [chosenPlan, setChosenPlan] = useState<MembershipTier | null>(null);
  const activePlan = chosenPlan ?? (state?.tier === "gold" ? "gold" : "premium");
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState<"cycle" | "verification">("cycle");
  const [reassurance, setReassurance] = useState(false);
  const [busy, setBusy] = useState(false);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const request = useRef({ tier: "", key: "" });
  const scrollRef = useRef<ScrollView>(null);
  const tier = state?.tier ?? "free";
  const theme = MEMBERSHIP_TIER_TOKENS[resolvedTheme][activePlan];
  useEffect(() => { slide.value = withTiming(MEMBERSHIP_TIERS.indexOf(activePlan), { duration: reducedMotion ? 0 : 250 }); }, [activePlan, reducedMotion, slide]);
  useEffect(() => { cancelAnimation(shimmer); shimmer.value = -1; if (activePlan === "gold" && !reducedMotion) shimmer.value = withSequence(withTiming(1, {duration: 900}), withRepeat(withSequence(withTiming(-1, {duration: 0}), withTiming(1, {duration: 12000})), -1, false)); return () => cancelAnimation(shimmer); }, [activePlan, reducedMotion, shimmer]);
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
    <ScrollView ref={scrollRef} contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await refresh(); setRefreshing(false); }} tintColor={COLORS.cyan} />}>
      <View style={styles.header}><Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={() => router.back()} style={styles.iconButton}><Ionicons name="arrow-back" size={21} color={COLORS.text} /></Pressable><View style={styles.brandGroup}><View style={styles.brandIcon}><Ionicons name="chatbubble-outline" size={18} color={COLORS.contrast} /></View><Text style={styles.brand}>Whisper</Text></View><Pressable accessibilityRole="button" accessibilityLabel={`My coins ${state?.balance.toLocaleString() ?? "—"}, open coin store`} onPress={() => router.push("/coins")} style={styles.coinLink}><Text style={styles.coinLinkText}>My coins {state?.balance.toLocaleString() ?? "—"}</Text></Pressable></View>
      <View style={styles.hero}><Text style={styles.headline}>{MEMBERSHIP_HEADLINE.split(". ")[0]}.{"\n"}<Text style={styles.accentHeadline}>{MEMBERSHIP_HEADLINE.split(". ")[2]}</Text></Text><Text style={styles.subtitle}>More conversations, discoveries and ways to be yourself. Your identity stays yours.</Text></View>
      {error && <GlassCard style={styles.section}><Text style={styles.error}>{error}</Text><GradientButton label="Try again" variant="glass" onPress={() => void refresh()} /></GlassCard>}
      <View style={styles.switcher} accessibilityRole="tablist" onLayout={e => setSwitchWidth(Math.max(0, e.nativeEvent.layout.width - 8))}><Animated.View pointerEvents="none" style={[styles.slideHighlight, { width: switchWidth / 3 }, slideStyle]}><TierGradient slide={slide} mode={resolvedTheme} /></Animated.View>{MEMBERSHIP_TIERS.map(t => <Pressable key={t} accessibilityRole="tab" accessibilityState={{selected: activePlan === t}} onPress={() => { setChosenPlan(t); setExpanded(false); }} style={styles.switchButton}><Ionicons name={t === "free" ? "person-outline" : t === "premium" ? "diamond-outline" : "ribbon-outline"} size={16} color={activePlan === t ? theme.onAccent : COLORS.text} /><Text style={[styles.switchText, activePlan === t && { color: theme.onAccent }]}>{t[0].toUpperCase() + t.slice(1)}</Text></Pressable>)}</View>
      {(() => { const plan = state?.policy.plans[activePlan] ?? planFor(activePlan); const rows = [
        ["chatbubbles-outline", "Chat unlocks", `${plan.chat_unlocks} / cycle`],
        ["sparkles-outline", "Hint unlocks", plan.hints ? `${plan.hints} included` : `${state?.policy.hint_coin_cost ?? MEMBERSHIP_POLICY.hint_coin_cost} coins each`],
        ["images-outline", "Public feed photos", `${plan.feed_photos} / post`],
        ["videocam-outline", "Voice and video calls", plan.calls ? "Included" : "With Premium"],
      ] as const; return <Animated.View key={activePlan} entering={reducedMotion ? undefined : FadeInDown.duration(250).withInitialValues({transform:[{translateY:8}]})} layout={reducedMotion ? undefined : LinearTransition.duration(250)} style={[styles.tierFrame, tierFrameStyle]}><GlassCard material="frost" padding={18} noBorder>
        <View style={styles.planHeader}><View style={[styles.planIcon, {backgroundColor: theme.tint}]}><Ionicons name={activePlan === "gold" ? "ribbon-outline" : activePlan === "premium" ? "diamond-outline" : "person-outline"} size={23} color={theme.icon} /></View><View style={styles.planHeaderText}><Text style={styles.cardTitle} numberOfLines={1}>{plan.name}</Text><Text style={styles.body} numberOfLines={1}>{activePlan === "free" ? "A private place to start connecting." : activePlan === "premium" ? "More conversations. More discovery." : "Our fullest way to connect and share."}</Text></View>{tier === activePlan ? <View style={styles.pill}><Text style={styles.pillText}>Current plan</Text></View> : activePlan === "premium" ? <View style={styles.pill}><Text style={styles.pillText}>Popular</Text></View> : null}</View>
        <View style={styles.price}><Animated.Text style={[styles.priceNumber, priceStyle]}>{plan.price ? plan.price.toLocaleString() : "Free"}</Animated.Text>{plan.price > 0 && <Text style={styles.body}>coins / {state?.policy.period_days ?? MEMBERSHIP_POLICY.period_days} days</Text>}</View>
        <View style={styles.benefits}>{rows.map(([icon,label,value]) => <View key={label} style={styles.benefit}><View style={[styles.benefitIcon, {backgroundColor: theme.tint}]}><Ionicons name={icon} size={16} color={theme.icon} /></View><Text style={styles.benefitText}>{label}</Text><Text style={styles.rowValue}>{value}</Text></View>)}<AnimatedDisclosure open={expanded}><View style={styles.benefits}>{benefits(activePlan, state?.policy).filter((_, i) => [1, 3, 4, 7].includes(i)).map(([icon,label]) => <View key={label} style={styles.benefit}><View style={[styles.benefitIcon, {backgroundColor: theme.tint}]}><Ionicons name={icon} size={16} color={theme.icon} /></View><Text style={styles.benefitText}>{label}</Text></View>)}</View></AnimatedDisclosure></View>
        <Pressable accessibilityRole="button" accessibilityState={{expanded}} aria-expanded={expanded} onPress={() => setExpanded(!expanded)} style={styles.disclosure}><Text style={styles.switchText}>{expanded ? "Fewer features" : "All features"}</Text></Pressable>
        {activePlan === "free" ? <GradientButton label="Keep connecting" variant="glass" onPress={() => router.push("/public-feed")} /> : <Pressable accessibilityRole="button" accessibilityState={{ disabled: loading || !state || (tier === "gold" && activePlan === "premium") || (tier === activePlan && Boolean(state?.next_subscription)) }} disabled={loading || !state || (tier === "gold" && activePlan === "premium") || (tier === activePlan && Boolean(state?.next_subscription))} onPress={() => openPurchase(activePlan)} style={({pressed}) => [styles.tierAction, { opacity: loading || !state || (tier === "gold" && activePlan === "premium") || (tier === activePlan && Boolean(state?.next_subscription)) ? .5 : 1, transform: [{scale: pressed ? .97 : 1}] }]}><TierGradient slide={slide} mode={resolvedTheme} /><Text style={[styles.switchText, {color:theme.onAccent}]}>{planActionLabel(tier, activePlan, Boolean(state?.next_subscription))}</Text></Pressable>}
        {activePlan === "gold" && !reducedMotion && <Animated.View pointerEvents="none" style={[styles.shimmer, shimmerStyle]}><LinearGradient colors={["transparent", theme.icon, "transparent"]} style={StyleSheet.absoluteFill} /></Animated.View>}
      </GlassCard></Animated.View>; })()}
      <GlassCard style={styles.section}><View style={styles.statusRow}><View style={styles.planHeaderText}><Text style={styles.summaryTitle}>Your membership</Text><Text style={styles.body}>{(state?.policy ?? MEMBERSHIP_POLICY).plans[tier].name}</Text></View>{state?.subscription && <View style={styles.pill}><Text style={styles.pillText}>Renews {dateLabel(state.subscription.expires_at)}</Text></View>}</View>
        {state?.next_subscription && <Text style={styles.fine}>Renewal scheduled for {dateLabel(state.next_subscription.starts_at)}</Text>}{state && <Text style={styles.fine}>{state.permanent_unlocks} conversations permanently unlocked</Text>}
        <View style={styles.switcher}>{(["cycle", "verification"] as const).map(v => <Pressable key={v} accessibilityRole="button" accessibilityState={{selected: view === v}} style={[styles.switchButton, view === v && styles.switchActive]} onPress={() => setView(v)}><Text style={styles.switchText}>{v === "cycle" ? "This cycle" : "Verification"}</Text></Pressable>)}</View>
        {view === "cycle" ? state?.usage && [{label:"Chat unlocks",used:state.usage.chat_unlocks,limit:state.usage.chat_limit},{label:"Hint unlocks",used:state.usage.hints,limit:state.usage.hint_limit}].filter(item => item.limit > 0).map(item => <View key={item.label} style={styles.usage}><View style={styles.statusRow}><Text style={styles.benefitText}>{item.label}</Text><Text style={styles.body}>{item.used} / {item.limit}</Text></View><UsageProgress label={item.label} used={item.used} limit={item.limit} reduced={reducedMotion} /></View>) : <VerificationCenter compact onMembershipNeeded={badge => { setChosenPlan(badge === "white" ? "gold" : "premium"); scrollRef.current?.scrollTo({ y: 0, animated: !reducedMotion }); }} />}
        {view === "cycle" && state?.usage && <Text style={styles.fine}>Refreshes {dateLabel(state.usage.cycle_end)} · unused allowances do not roll over</Text>}
      </GlassCard>
      <GlassCard style={styles.section}><Pressable accessibilityRole="button" accessibilityState={{expanded:reassurance}} aria-expanded={reassurance} onPress={() => setReassurance(!reassurance)} style={styles.disclosure}><Text style={styles.summaryTitle}>Nothing you’ve built gets left behind</Text><Ionicons name={reassurance ? "chevron-up" : "chevron-down"} size={18} color={COLORS.text} /></Pressable><AnimatedDisclosure open={reassurance}><Text style={styles.body}>Unlocked conversations stay permanent.</Text><Text style={styles.body}>Posts, messages, friendships and media remain intact when a membership ends.</Text><Text style={styles.body}>{MANUAL_RENEWAL_COPY}</Text><Text style={styles.fine}>{membershipPurchaseCopy("premium", "gold").detail.replace("2,000", (state?.policy ?? MEMBERSHIP_POLICY).plans.gold.price.toLocaleString()).replace("30-day", `${(state?.policy ?? MEMBERSHIP_POLICY).period_days}-day`)} Verification always needs separate approval. Fair-use and moderation limits apply to everyone.</Text></AnimatedDisclosure></GlassCard>
      <GlassCard style={styles.section}><View style={styles.statusRow}><View style={styles.planHeaderText}><Text style={styles.summaryTitle}>Need coins?</Text><Text style={styles.body}>Visit the Whisper Coins store.</Text></View><Pressable accessibilityRole="button" onPress={() => router.push("/coins")} style={styles.disclosure}><Text style={styles.switchText}>Buy coins</Text></Pressable></View></GlassCard>
      <View style={styles.footerLinks}><Pressable accessibilityRole="link" style={styles.footerLink} onPress={() => router.push("/terms")}><Text style={styles.footer}>Terms</Text></Pressable><Pressable accessibilityRole="link" style={styles.footerLink} onPress={() => router.push("/privacy")}><Text style={styles.footer}>Privacy</Text></Pressable><Pressable accessibilityRole="link" style={styles.footerLink} onPress={() => router.push("/coins")}><Text style={styles.footer}>Whisper Coins</Text></Pressable></View>
    </ScrollView>
    <Modal visible={Boolean(selected)} transparent animationType="fade" onRequestClose={() => { if (!busy) setSelected(null); }}>
      <View style={styles.modalBackdrop}><View style={styles.modalCard}><Text style={styles.eyebrow}>ONE MANUAL PURCHASE</Text><Text style={styles.modalTitle}>{selected ? membershipPurchaseCopy(tier, selected).title : "Confirm membership"}</Text>{selected && <><View style={styles.price}><Text style={styles.priceNumber}>{(state?.policy ?? MEMBERSHIP_POLICY).plans[selected].price.toLocaleString()}</Text><Text style={styles.body}>coins · {(state?.policy ?? MEMBERSHIP_POLICY).period_days} days</Text></View><Text style={styles.body}>{membershipPurchaseCopy(tier, selected).detail.replace("2,000", (state?.policy ?? MEMBERSHIP_POLICY).plans.gold.price.toLocaleString()).replaceAll("30-day", `${(state?.policy ?? MEMBERSHIP_POLICY).period_days}-day`).replaceAll("30 days", `${(state?.policy ?? MEMBERSHIP_POLICY).period_days} days`)}</Text><Text style={styles.fine}>Available balance: {state?.balance.toLocaleString() ?? "—"} coins. Your existing chats and posts stay intact. No badge is granted automatically.</Text>{purchaseError && <Text style={styles.error}>{purchaseError}</Text>}{purchaseError?.includes("coins") && <GradientButton label="Open coin store" variant="glass" onPress={() => { setSelected(null); router.push("/coins"); }} />}<View style={styles.modalActions}><GradientButton label="Not now" variant="glass" disabled={busy} onPress={() => setSelected(null)} /><GradientButton label="Confirm purchase" loading={busy} onPress={() => void confirm()} /></View></>}</View></View>
    </Modal>
  </Screen>;
}
const makeStyles = () => StyleSheet.create({
  content: { padding: 16, paddingBottom: 120, maxWidth: 760, width: "100%", alignSelf: "center" }, header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }, brand: { color: COLORS.text, fontSize: 14, fontWeight: "700" }, iconButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center" }, coinLink: { minHeight: 44, flexDirection: "row", gap: 5, alignItems: "center", padding: 8 }, coinLinkText: { color: COLORS.cyan, fontSize: 12, fontWeight: "700" },
  hero: { alignItems: "center", paddingVertical: 18, paddingHorizontal: 6 }, eyebrow: { color: COLORS.cyan, fontSize: 12, fontWeight: "800", letterSpacing: 1.2 }, headline: { color: COLORS.text, fontSize: 28, lineHeight: 33, fontWeight: "800", letterSpacing: -1.5, textAlign: "center", marginVertical: 17 }, subtitle: { color: COLORS.textSoft, fontSize: 13, lineHeight: 21, textAlign: "center", maxWidth: 480 }, trust: { flexDirection: "row", gap: 6, alignItems: "center", marginTop: 18 }, trustText: { color: COLORS.muted, fontSize: 10 },
  section: { marginBottom: 18 }, sectionHeading: { marginBottom: 18, marginTop: 10 }, sectionTitle: { color: COLORS.text, fontSize: 26, fontWeight: "800", letterSpacing: -0.7, marginTop: 7 }, cardTitle: { color: COLORS.text, fontSize: 16, fontWeight: "800", letterSpacing: -0.5, marginVertical: 2 }, statusRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }, body: { color: COLORS.textSoft, fontSize: 12, lineHeight: 19 }, fine: { color: COLORS.muted, fontSize: 12, lineHeight: 16, marginVertical: 7 }, renewal: { color: COLORS.cyan, fontSize: 12, fontWeight: "700", marginTop: 8 },
  pill: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 99, borderWidth: 1, borderColor: COLORS.border, backgroundColor: COLORS.surface }, pillText: { color: COLORS.textSoft, fontSize: 12, fontWeight: "700" }, plan: { marginBottom: 16 }, goldPlan: { borderColor: COLORS.purple }, planIcon: { width: 44, height: 44, borderRadius: 14, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.surface }, benefits: { gap: 13, marginVertical: 20 }, benefit: { flexDirection: "row", gap: 10, alignItems: "center" }, benefitText: { color: COLORS.text, fontSize: 12, fontWeight: "600", flex: 1 }, price: { flexDirection: "row", alignItems: "baseline", gap: 8, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 15, marginBottom: 16 }, priceNumber: { color: COLORS.text, fontSize: 31, fontWeight: "800", letterSpacing: -1 }, usage: { marginTop: 17 }, track: { height: 7, borderRadius: 99, backgroundColor: COLORS.border, overflow: "hidden", marginTop: 6 }, fill: { height: "100%", backgroundColor: COLORS.cyan, borderRadius: 99 },
  tierFrame: { borderWidth: 1, borderRadius: 24, marginBottom: 16, overflow: "hidden" },
  brandGroup: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, minWidth: 0 }, brandIcon: { width: 36, height: 36, borderRadius: 11, alignItems: "center", justifyContent: "center", backgroundColor: COLORS.purple, flexShrink: 0 },
  shimmer: { position: "absolute", top: 0, bottom: 0, width: 60 },
  footerLink: { minHeight: 44, justifyContent: "center" },
  footerLinks: { flexDirection: "row", justifyContent: "center", gap: 20, paddingVertical: 12 },
  slideHighlight: { position: "absolute", top: 4, bottom: 4, left: 4, borderRadius: 10, overflow: "hidden" }, tierAction: { minHeight: 48, overflow: "hidden", borderRadius: 12, alignItems: "center", justifyContent: "center" },
  accentHeadline: { color: COLORS.cyan }, switcher: { flexDirection: "row", borderWidth: 1, borderColor: COLORS.border, borderRadius: 14, padding: 4, marginVertical: 12 }, switchButton: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", flexDirection: "row", gap: 8, borderRadius: 10 }, switchActive: { backgroundColor: COLORS.surface }, switchText: { color: COLORS.text, fontSize: 12, fontWeight: "700" }, planHeader: { flexDirection: "row", alignItems: "center", gap: 10 }, planHeaderText: { flex: 1, minWidth: 0 }, summaryTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800", flexShrink: 1 }, benefitIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: COLORS.surface, alignItems: "center", justifyContent: "center", flexShrink: 0 }, rowValue: { color: COLORS.text, fontSize: 12, fontWeight: "700", textAlign: "right" }, disclosure: { minHeight: 44, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, paddingHorizontal: 12, marginBottom: 8 },
  error: { color: COLORS.danger, fontSize: 12, lineHeight: 18, marginVertical: 10 }, footer: { color: COLORS.muted, fontSize: 12, textAlign: "center", marginTop: 12 }, modalBackdrop: { flex: 1, backgroundColor: "rgba(0,0,0,.65)", alignItems: "center", justifyContent: "center", padding: 22 }, modalCard: { width: "100%", maxWidth: 460, backgroundColor: COLORS.card, borderRadius: RADIUS.xl, borderWidth: 1, borderColor: COLORS.border, padding: 24 }, modalTitle: { color: COLORS.text, fontSize: 25, fontWeight: "800", letterSpacing: -0.6, marginVertical: 13 }, modalActions: { gap: 9, marginTop: 16 },
});
