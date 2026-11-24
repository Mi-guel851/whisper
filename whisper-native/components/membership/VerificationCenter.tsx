import React, { useCallback, useEffect, useRef, useState } from "react";
import { AppState, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { router } from "expo-router";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { GlassCard } from "@/components/GlassCard";
import { GradientButton } from "@/components/GradientButton";
import { AnimatedDisclosure } from "@/components/membership/AnimatedDisclosure";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { BlueEligibilityStatus } from "@/components/verification/BlueEligibilityStatus";
import { applyMemberVerification, fetchMemberVerification, watchMembership } from "@/lib/membership";
import { useSession } from "@/lib/session";
import { useToast } from "@/lib/toast";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";
import { newRequestKey, type BadgeType } from "../../../shared/membership";
import {
  canApplyForVerification, friendlyVerificationError, publicBadge,
  verificationProgress, verificationRequirements, verificationStatusLabel,
  type MemberVerificationState,
} from "../../../shared/member-verification";

export function VerificationCenter({ onMembershipNeeded, compact = false }: {
  onMembershipNeeded?: (badge?: BadgeType) => void;
  compact?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const { showToast } = useToast();
  const { userId } = useSession();
  const [state, setState] = useState<MemberVerificationState | null>(null);
  const [badge, setBadge] = useState<BadgeType>("blue");
  const [details, setDetails] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef({ badge: "blue" as BadgeType, key: newRequestKey() });
  const submittingRef = useRef(false);
  const generation = useRef(0);
  const refresh = useCallback(async () => {
    const ticket = ++generation.current;
    const next = await fetchMemberVerification();
    if (ticket !== generation.current) return;
    setState(next);
    setError(next ? null : "Verification is unavailable right now. Please try again.");
  }, []);

  useEffect(() => {
    const ticket = ++generation.current;
    void fetchMemberVerification().then(next => {
      if (ticket !== generation.current) return;
      setState(next);
      if (compact && next?.tier === "gold") setBadge("white");
      setError(next ? null : "Verification is unavailable right now. Please try again.");
    }, () => { if (ticket === generation.current) setError("Verification is unavailable right now. Please try again."); });
    const unwatch = userId ? watchMembership(userId, () => { void refresh(); }) : undefined;
    const subscription = AppState.addEventListener("change", value => { if (value === "active") void refresh(); });
    const timer = setInterval(() => { if (AppState.currentState === "active") void refresh(); }, 60_000);
    return () => { unwatch?.(); subscription.remove(); clearInterval(timer); };
  }, [refresh, userId, compact]);

  const apply = async () => {
    if (submittingRef.current || !canApplyForVerification(state, badge)) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    if (request.current.badge !== badge) request.current = { badge, key: newRequestKey() };
    try {
      const result = await applyMemberVerification(badge, request.current.key);
      if (result.success) {
        showToast("Pending Approval — the Whisper Team will review your application.");
        request.current = { badge, key: newRequestKey() };
      } else setError(friendlyVerificationError(result.error));
      await refresh();
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  if (!state) return <GlassCard style={styles.card}>
    <Text style={styles.body}>{error ?? "Checking your eligibility…"}</Text>
    {error && <GradientButton label="Try again" variant="glass" onPress={() => void refresh()} />}
  </GlassCard>;

  const isBlue = badge === "blue";
  const eligibility = state[badge];
  const pending = state.applications.find(a => a.status === "pending");
  const latest = state.applications.find(a => a.badge_type === badge);
  const active = publicBadge(state.badge);
  const alreadyVerified = active === badge || (isBlue && state.badge === "white");
  const canApply = canApplyForVerification(state, badge);
  const status = verificationStatusLabel(state, badge);
  const requirements = isBlue ? <BlueEligibilityStatus eligibility={state.blue} /> : <>
    <View style={styles.progressLabel}><Text style={styles.requirement}>{state.white.activity_days} / {state.white.required_activity_days} active days</Text>
      {!compact && <Text style={styles.body}>{verificationProgress(state.white)}%</Text>}
    </View>
    <View style={styles.track} accessibilityRole="progressbar" accessibilityLabel="Qualifying activity days"
      accessibilityValue={{ min: 0, max: state.white.required_activity_days, now: Math.min(state.white.activity_days, state.white.required_activity_days) }}>
      <View style={[styles.fill, { width: `${verificationProgress(state.white)}%` }]} />
    </View>
    <View style={styles.requirements}>{verificationRequirements(state.white).map(item => <View key={item.label} style={styles.requirementRow}>
      <Ionicons name={item.met ? "checkmark-circle" : "time-outline"} size={17} color={item.met ? COLORS.cyan : COLORS.muted} />
      <Text style={styles.requirement}>{item.label}</Text>
    </View>)}</View>
  </>;
  const action = <View style={styles.gateActions}>
    {pending ? <View style={styles.notice}><Ionicons name="time-outline" size={20} color={COLORS.cyan} /><View style={styles.flex}>
      <Text style={styles.requirement}>Pending Approval</Text><Text style={styles.fine}>Your {pending.badge_type === "white" ? "White" : "Blue"} application is under review. Payment never approves a badge; the Whisper Team must approve it separately. Your badge is not active yet.</Text>
    </View></View> : alreadyVerified ? <View style={styles.notice}><Ionicons name="shield-checkmark-outline" size={20} color={COLORS.success} /><View style={styles.flex}>
      <Text style={styles.requirement}>Active Verification</Text><Text style={styles.fine}>Your badge depends on continued membership eligibility.</Text>
    </View></View> : null}
    <GradientButton label={isBlue ? "Request Verification" : "Apply for White verification · Free"} loading={submitting}
      disabled={!canApply || submitting || Boolean(pending) || alreadyVerified} onPress={() => void apply()} />
    {!eligibility.active_membership && !pending && !alreadyVerified && <GradientButton label={`Explore ${isBlue ? "Premium" : "Gold"}`} variant="glass" onPress={() => {
      if (onMembershipNeeded) onMembershipNeeded(badge); else router.push("/coins");
    }} />}
    {!isBlue && latest?.status === "rejected" && !pending && <View style={styles.notice}><Text style={styles.body}>Rejected. {latest.rejection_reason ?? "You can apply again when eligible."}</Text></View>}
    {error && <Text style={styles.error} accessibilityRole="alert">{error}</Text>}
  </View>;
  const history = state.applications.length > 0 ? <View style={styles.history}>
    <Text style={styles.requirement}>Application history</Text>
    {state.applications.map(a => <View key={a.id} style={styles.historyRow}>
      <Text style={styles.body}>{a.badge_type === "white" ? "White" : "Blue"} · {new Date(a.submitted_at).toLocaleDateString()}</Text>
      <Text style={styles.historyStatus}>{a.status === "pending" ? "Pending Approval" : a.status === "approved" && state.badge === a.badge_type ? "Active Verification" : a.status === "rejected" ? "Rejected" : a.status === "expired" ? "Inactive / Expired" : a.status}</Text>
    </View>)}
  </View> : null;
  const segment = <View style={styles.segment} accessibilityRole="tablist">
    {(["blue", "white"] as const).map(type => <Pressable key={type} accessibilityRole="tab" accessibilityState={{ selected: badge === type }}
      onPress={() => { setBadge(type); setError(null); }} style={[styles.segmentButton, badge === type && styles.segmentActive]}>
      <VerifiedBadge type={type} size={16} label={`${type === "white" ? "White" : "Blue"} verification badge preview`} />
      <Text style={[styles.segmentText, badge === type && styles.segmentTextActive]}>{type === "blue" ? "Blue · Premium" : "White · Gold"}</Text>
    </Pressable>)}
  </View>;
  const blueCopy = "Have an active Premium or Gold plan and a clean seven-day conduct check? Request a review. An authorized Whisper administrator must approve your application before the blue badge appears.";
  const renewalCopy = "If membership expires, the blue badge becomes inactive. Renewing afterward—even automatically—does not restore it. A new eligible application and explicit administrator approval are required. An uninterrupted, already-paid renewal keeps an active badge.";

  if (compact) return <View>
    {segment}{requirements}{action}
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: details }} aria-expanded={details} onPress={() => setDetails(!details)} style={styles.detailsButton}>
      <Text style={styles.requirement}>Details</Text><Ionicons name={details ? "chevron-up" : "chevron-down"} size={18} color={COLORS.text} />
    </Pressable>
    <AnimatedDisclosure open={details}><Text style={styles.fine}>{isBlue ? renewalCopy : "Genuine activity and separate Whisper Team approval are required for White verification."}</Text>{history}
      <Pressable accessibilityRole="link" onPress={() => router.push("/community-guidelines")} style={styles.detailsButton}><Text style={styles.requirement}>Read the community guidelines</Text></Pressable>
    </AnimatedDisclosure>
  </View>;

  return <GlassCard style={styles.card}>
    <View style={styles.heading}><View style={styles.flex}>
      <Text style={styles.eyebrow}>EARNED TRUST, HUMAN REVIEWED</Text>
      <Text style={styles.title}>{isBlue ? "Blue Premium Verification" : "Verification that means something"}</Text>
      <Text style={styles.subtitle}>{isBlue ? blueCopy : "Membership opens the door. Genuine activity and Whisper Team approval earn the badge."}</Text>
    </View><VerifiedBadge type={badge} size={28} label={`${isBlue ? "Blue" : "White"} verification badge preview — separate approval required`} /></View>
    {segment}
    <View style={styles.statusLine}><Text style={styles.statusPill}>{status}</Text>
      <Pressable accessibilityRole="button" onPress={() => void refresh()} style={styles.refresh}><Ionicons name="refresh" size={14} color={COLORS.muted} /><Text style={styles.fine}>Refresh checks</Text></Pressable>
    </View>
    {requirements}
    {isBlue && <Text style={styles.fine}>Both checks are rechecked securely when you apply and again during admin review. Applying is free.</Text>}
    {action}
    {isBlue && latest?.status === "rejected" && !pending && !alreadyVerified && <View style={styles.notice}><Text style={styles.body}>Application rejected. Your badge was not activated. Submit a new request when both checks pass.</Text></View>}
    <Text style={styles.fine}>{isBlue ? renewalCopy : "Unconfirmed reports do not disqualify you. Blue and White need separate approvals. White eligibility ends when Gold ends; your content and chats stay."}</Text>
    {history}
    <Pressable accessibilityRole="link" onPress={() => router.push("/community-guidelines")} style={styles.detailsButton}><Text style={styles.requirement}>Read the community guidelines</Text></Pressable>
  </GlassCard>;
}

const makeStyles = () => StyleSheet.create({
  card: { padding: 20 }, flex: { flex: 1 },
  heading: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  eyebrow: { color: COLORS.cyan, fontSize: 10, fontWeight: "800", letterSpacing: 1.1 },
  title: { color: COLORS.text, fontSize: 23, fontWeight: "800", marginTop: 9, letterSpacing: -0.5 },
  subtitle: { color: COLORS.muted, fontSize: 13, lineHeight: 21, marginTop: 9 },
  body: { color: COLORS.textSoft, fontSize: 12, lineHeight: 19, flexShrink: 1 },
  fine: { color: COLORS.muted, fontSize: 12, lineHeight: 19, marginTop: 8 },
  gateActions: { gap: 10, marginTop: 14 },
  detailsButton: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", minHeight: 44, marginTop: 10 },
  segment: { flexDirection: "row", gap: 5, padding: 4, borderRadius: RADIUS.lg, borderWidth: 1, borderColor: COLORS.border, marginVertical: 18 },
  segmentButton: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6, padding: 11, borderRadius: 10, borderWidth: 1, borderColor: "transparent" },
  segmentActive: { backgroundColor: "rgba(56,189,248,0.18)", borderColor: COLORS.info },
  segmentText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" }, segmentTextActive: { color: COLORS.text, fontWeight: "800" },
  statusLine: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" },
  statusPill: { color: COLORS.textSoft, fontSize: 12, fontWeight: "700", backgroundColor: COLORS.surface, paddingHorizontal: 11, paddingVertical: 7, borderRadius: 999, overflow: "hidden" },
  refresh: { flexDirection: "row", alignItems: "center", gap: 6, minHeight: 44 },
  progressLabel: { flexDirection: "row", justifyContent: "space-between", marginBottom: 9 },
  track: { height: 7, borderRadius: 99, backgroundColor: COLORS.border, overflow: "hidden" },
  fill: { height: "100%", backgroundColor: COLORS.cyan, borderRadius: 99 },
  requirements: { gap: 13, marginVertical: 18 }, requirementRow: { flexDirection: "row", alignItems: "center", gap: 9 },
  requirement: { color: COLORS.text, fontSize: 12, fontWeight: "600", flex: 1 },
  notice: { flexDirection: "row", gap: 10, padding: 14, borderRadius: RADIUS.lg, backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, marginVertical: 12 },
  error: { color: COLORS.danger, fontSize: 12, lineHeight: 18, marginTop: 12 },
  history: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 15, marginTop: 10 },
  historyRow: { flexDirection: "row", justifyContent: "space-between", gap: 8, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  historyStatus: { color: COLORS.cyan, fontSize: 12, fontWeight: "700", flexShrink: 1 },
});
