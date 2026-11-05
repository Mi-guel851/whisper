import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { router } from "expo-router";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { GlassCard } from "@/components/GlassCard";
import { GradientButton } from "@/components/GradientButton";
import { AnimatedDisclosure } from "@/components/membership/AnimatedDisclosure";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { applyMemberVerification, fetchMemberVerification } from "@/lib/membership";
import { useToast } from "@/lib/toast";
import { COLORS, RADIUS, useStyles } from "@/lib/theme";
import { newRequestKey, type BadgeType } from "../../../shared/membership";
import {
  canApplyForVerification,
  friendlyVerificationError,
  publicBadge,
  verificationProgress,
  verificationRequirements,
  type MemberVerificationState,
} from "../../../shared/member-verification";

export function VerificationCenter({
  onMembershipNeeded,
  compact = false,
}: {
  onMembershipNeeded?: (badge?: BadgeType) => void;
  compact?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const { showToast } = useToast();
  const [state, setState] = useState<MemberVerificationState | null>(null);
  const [badge, setBadge] = useState<BadgeType>("blue");
  const [details, setDetails] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef({ badge: "blue" as BadgeType, key: newRequestKey() });

  const refresh = useCallback(async () => {
    const next = await fetchMemberVerification();
    setState(next);
    setError(next ? null : "Verification is unavailable right now. Please try again.");
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (compact && state?.tier === "gold") setBadge("white");
  }, [compact, state?.tier]);

  const exploreMembership = () => {
    if (onMembershipNeeded) onMembershipNeeded(badge);
    else router.push("/coins");
  };

  const apply = async () => {
    if (busy) return;
    if (!canApplyForVerification(state, badge)) {
      setError(friendlyVerificationError("not_eligible"));
      return;
    }
    if (request.current.badge !== badge) request.current = { badge, key: newRequestKey() };
    setBusy(true);
    setError(null);
    const result = await applyMemberVerification(badge, request.current.key);
    setBusy(false);
    if (result.success) {
      showToast("Application submitted for Whisper Team review.");
      request.current = { badge, key: newRequestKey() };
      await refresh();
    } else {
      setError(friendlyVerificationError(result.error));
    }
  };

  if (!state) {
    return (
      <GlassCard style={styles.card}>
        <Text style={styles.body}>{error ?? "Loading your verification progress…"}</Text>
        {error && <GradientButton label="Try again" variant="glass" onPress={() => void refresh()} />}
      </GlassCard>
    );
  }

  const eligibility = state[badge];
  const pending = state.applications.find((a) => a.status === "pending");
  const latest = state.applications.find((a) => a.badge_type === badge);
  const active = publicBadge(state.badge);
  const alreadyVerifiedForBadge = active === badge || (badge === "blue" && state.badge === "white");
  const canApply = canApplyForVerification(state, badge);

  const actionBlock = pending ? (
    <View style={styles.notice}>
      <Ionicons name="time-outline" size={20} color={COLORS.cyan} />
      <View style={styles.flex}>
        <Text style={styles.requirement}>
          {pending.badge_type === "white" ? "White" : "Blue"} application under review
        </Text>
        <Text style={styles.fine}>Payment never approves a badge.</Text>
      </View>
    </View>
  ) : alreadyVerifiedForBadge ? (
    <GradientButton label="Verified badge active" variant="glass" disabled onPress={() => {}} />
  ) : canApply ? (
    <GradientButton
      label={`Apply for ${badge} verification · Free`}
      loading={busy}
      disabled={busy}
      onPress={() => void apply()}
    />
  ) : (
    <View style={styles.gateActions}>
      <GradientButton label="Requirements not met" variant="glass" disabled onPress={() => {}} />
      {!eligibility.active_membership ? (
        <GradientButton
          label={`Explore ${badge === "white" ? "Gold" : "Premium"}`}
          variant="glass"
          onPress={exploreMembership}
        />
      ) : null}
    </View>
  );

  if (compact) {
    return (
      <View>
        <View style={styles.segment} accessibilityRole="tablist">
          {(["blue", "white"] as const).map((type) => (
            <Pressable
              key={type}
              accessibilityRole="tab"
              accessibilityState={{ selected: badge === type }}
              onPress={() => {
                setBadge(type);
                setError(null);
              }}
              style={[styles.segmentButton, badge === type && styles.segmentActive]}
            >
              <Ionicons
                name="checkmark-circle-outline"
                size={16}
                color={badge === type ? COLORS.text : COLORS.muted}
              />
              <Text style={[styles.segmentText, badge === type && styles.segmentTextActive]}>
                {type === "blue" ? "Blue · Premium" : "White · Gold"}
              </Text>
            </Pressable>
          ))}
        </View>
        <View style={styles.progressLabel}>
          <Text style={styles.requirement}>
            {eligibility.activity_days} / {eligibility.required_activity_days} active days
          </Text>
          {active && <VerifiedBadge type={active} size={22} />}
        </View>
        <View
          style={styles.track}
          accessibilityRole="progressbar"
          accessibilityLabel="Qualifying activity days"
          accessibilityValue={{
            min: 0,
            max: eligibility.required_activity_days,
            now: Math.min(eligibility.activity_days, eligibility.required_activity_days),
          }}
        >
          <View style={[styles.fill, { width: `${verificationProgress(eligibility)}%` }]} />
        </View>
        <View style={[styles.requirements, styles.compactRequirements]}>
          {verificationRequirements(eligibility).map((item) => (
            <View key={item.label} style={[styles.requirementRow, styles.compactRequirement]}>
              <Ionicons
                name={item.met ? "checkmark-circle" : "time-outline"}
                size={17}
                color={item.met ? COLORS.cyan : COLORS.muted}
              />
              <Text style={[styles.requirement, !item.met && styles.pendingRequirement]}>
                {item.label}
              </Text>
            </View>
          ))}
        </View>
        {actionBlock}
        {latest?.status === "rejected" && (
          <View style={styles.notice}>
            <Text style={styles.body}>
              Previous application not approved. {latest.rejection_reason ?? "You can apply again when eligible."}
            </Text>
          </View>
        )}
        {error && (
          <Text style={styles.error} accessibilityRole="alert">
            {error}
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: details }}
          aria-expanded={details}
          onPress={() => setDetails(!details)}
          style={styles.detailsButton}
        >
          <Text style={styles.requirement}>Details</Text>
          <Ionicons name={details ? "chevron-up" : "chevron-down"} size={18} color={COLORS.text} />
        </Pressable>
        <AnimatedDisclosure open={details}>
          <Text style={styles.fine}>
            Membership opens the door. Genuine activity and Whisper Team approval earn the badge. Genuine messages, meaningful posts and accepted friendships count once per UTC day. App opens and refreshes never count.
          </Text>
          <Text style={styles.fine}>
            Unconfirmed reports do not disqualify you. Blue and White need separate approvals. Badges pause when eligibility ends; your content and chats stay.
          </Text>
          {state.applications.length > 0 && (
            <View style={styles.history}>
              <Text style={styles.requirement}>Application history</Text>
              {state.applications.map((a) => (
                <View key={a.id} style={styles.historyRow}>
                  <Text style={styles.body}>
                    {a.badge_type === "white" ? "White" : "Blue"} · {new Date(a.submitted_at).toLocaleDateString()}
                  </Text>
                  <Text style={styles.historyStatus}>{a.status}</Text>
                </View>
              ))}
            </View>
          )}
          <Pressable
            accessibilityRole="link"
            onPress={() => router.push("/community-guidelines")}
            style={styles.detailsButton}
          >
            <Text style={styles.requirement}>Read the community guidelines</Text>
          </Pressable>
        </AnimatedDisclosure>
      </View>
    );
  }

  return (
    <GlassCard style={styles.card}>
      <View style={styles.heading}>
        <View style={styles.flex}>
          <Text style={styles.eyebrow}>EARNED TRUST, HUMAN REVIEWED</Text>
          <Text style={styles.title}>Verification that means something</Text>
          <Text style={styles.subtitle}>
            Membership opens the door. Genuine activity and Whisper Team approval earn the badge.
          </Text>
        </View>
        {active && <VerifiedBadge type={active} size={28} />}
      </View>
      <View style={styles.segment} accessibilityRole="tablist">
        {(["blue", "white"] as const).map((type) => (
          <Pressable
            key={type}
            accessibilityRole="tab"
            accessibilityState={{ selected: badge === type }}
            onPress={() => {
              setBadge(type);
              setError(null);
            }}
            style={[styles.segmentButton, badge === type && styles.segmentActive]}
          >
            <Ionicons
              name="checkmark-circle-outline"
              size={16}
              color={badge === type ? COLORS.text : COLORS.muted}
            />
            <Text style={[styles.segmentText, badge === type && styles.segmentTextActive]}>
              {type === "blue" ? "Blue · Premium" : "White · Gold"}
            </Text>
          </Pressable>
        ))}
      </View>
      <View style={styles.progressLabel}>
        <Text style={styles.requirement}>
          {eligibility.activity_days} of {eligibility.required_activity_days} activity days
        </Text>
        <Text style={styles.body}>{verificationProgress(eligibility)}%</Text>
      </View>
      <View
        style={styles.track}
        accessibilityRole="progressbar"
        accessibilityValue={{
          min: 0,
          max: eligibility.required_activity_days,
          now: eligibility.activity_days,
        }}
      >
        <View style={[styles.fill, { width: `${verificationProgress(eligibility)}%` }]} />
      </View>
      <Text style={styles.fine}>
        Genuine messages, meaningful posts and accepted friendships count once per UTC day. App opens and refreshes never count.
      </Text>
      <View style={styles.requirements}>
        {verificationRequirements(eligibility).map((item) => (
          <View key={item.label} style={styles.requirementRow}>
            <Ionicons
              name={item.met ? "checkmark-circle" : "time-outline"}
              size={17}
              color={item.met ? COLORS.cyan : COLORS.muted}
            />
            <Text style={[styles.requirement, !item.met && styles.pendingRequirement]}>
              {item.label}
            </Text>
          </View>
        ))}
      </View>
      {actionBlock}
      {latest?.status === "rejected" && (
        <View style={styles.notice}>
          <Text style={styles.body}>
            Previous application not approved. {latest.rejection_reason ?? "You can apply again when eligible."}
          </Text>
        </View>
      )}
      {error && (
        <Text style={styles.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      <Text style={styles.fine}>
        Unconfirmed reports do not disqualify you. Blue and White need separate approvals. Badges pause when eligibility ends; your content and chats stay.
      </Text>
      {state.applications.length > 0 && (
        <View style={styles.history}>
          <Text style={styles.requirement}>Application history</Text>
          {state.applications.map((a) => (
            <View key={a.id} style={styles.historyRow}>
              <Text style={styles.body}>
                {a.badge_type === "white" ? "White" : "Blue"} · {new Date(a.submitted_at).toLocaleDateString()}
              </Text>
              <Text style={styles.historyStatus}>{a.status}</Text>
            </View>
          ))}
        </View>
      )}
    </GlassCard>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    compactRequirements: { gap: 10, marginVertical: 14 },
    compactRequirement: { width: "100%", minWidth: 0, alignItems: "center" },
    detailsButton: { flexDirection: "row", minHeight: 44, alignItems: "center", gap: 8 },
    gateActions: { gap: 8 },
    card: { marginBottom: 18 },
    flex: { flex: 1 },
    heading: { flexDirection: "row", alignItems: "flex-start", gap: 12, marginBottom: 4 },
    eyebrow: { color: COLORS.cyan, fontSize: 12, fontWeight: "800", letterSpacing: 1.1 },
    title: { color: COLORS.text, fontSize: 22, lineHeight: 26, fontWeight: "800", letterSpacing: -0.6, marginTop: 3 },
    subtitle: { color: COLORS.textSoft, fontSize: 12.5, lineHeight: 17, marginTop: 3 },
    body: { color: COLORS.textSoft, fontSize: 12, lineHeight: 18 },
    fine: { color: COLORS.muted, fontSize: 12, lineHeight: 16, marginVertical: 8 },
    segment: {
      flexDirection: "row",
      gap: 5,
      padding: 4,
      borderRadius: RADIUS.lg,
      borderWidth: 1,
      borderColor: COLORS.border,
      marginVertical: 18,
    },
    segmentButton: {
      flex: 1,
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 6,
      padding: 11,
      borderRadius: 10,
    },
    segmentActive: { backgroundColor: COLORS.surface },
    segmentText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
    segmentTextActive: { color: COLORS.text },
    progressLabel: { flexDirection: "row", justifyContent: "space-between", marginBottom: 9 },
    track: { height: 7, borderRadius: 99, backgroundColor: COLORS.border, overflow: "hidden" },
    fill: { height: "100%", backgroundColor: COLORS.cyan, borderRadius: 99 },
    requirements: { gap: 13, marginVertical: 18 },
    requirementRow: { flexDirection: "row", alignItems: "center", gap: 9 },
    requirement: { color: COLORS.text, fontSize: 12, fontWeight: "600", flex: 1 },
    pendingRequirement: { color: COLORS.textSoft },
    notice: {
      flexDirection: "row",
      gap: 10,
      padding: 14,
      borderRadius: RADIUS.lg,
      backgroundColor: COLORS.surface,
      borderWidth: 1,
      borderColor: COLORS.border,
      marginVertical: 12,
    },
    error: { color: COLORS.danger, fontSize: 12, lineHeight: 18, marginTop: 12 },
    history: { borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 15, marginTop: 10 },
    historyRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      paddingVertical: 10,
      borderBottomWidth: 1,
      borderBottomColor: COLORS.border,
    },
    historyStatus: { color: COLORS.cyan, fontSize: 12, fontWeight: "700" },
  });
