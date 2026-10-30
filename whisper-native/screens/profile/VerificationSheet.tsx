import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { Sheet } from "@/components/Sheet";
import { Spinner } from "@/components/Spinner";
import { GradientButton } from "@/components/GradientButton";
import { Toggle } from "@/components/Toggle";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { EligibilityCheck } from "@/components/verification/EligibilityCheck";
import { fetchWallet } from "@/lib/coins";
import { scheduleIdleTask } from "@/lib/idleTask";
import { vibrate } from "@/lib/haptics";
import { setAccountVerification } from "@/lib/account";
import { useSession } from "@/lib/session";
import { verificationEligibleAt } from "@/lib/verificationEligibility";
import { COLORS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { useToast } from "@/lib/toast";
import {
  VERIFICATION_COST,
  VERIFICATION_PERIOD,
  applyForVerification,
  daysUntil,
  fetchMyVerificationStatus,
  formatVerifiedUntil,
  isLiveExpiry,
  setVerificationAutoRenew,
  type VerificationStatus,
} from "@/lib/verification";

/**
 * The verification centre — the native twin of the web `VerificationModal`.
 *
 *   pitch → apply (600 coins) → submitted → pending → verdict, plus history
 *
 * What it NEVER does: show a badge after payment. Paying buys a REVIEW. The
 * seal appears when a Whisper Official approves the application, and only
 * while `expires_at` is still in the future — every phase is recomputed from
 * the server's own status, and `isLiveExpiry` is the second lock that stops a
 * lapsed row from painting a badge.
 *
 * The confirmation after applying is a PHASE, not a toast: `refresh({ keepPhase })`
 * re-reads the status underneath without overwriting the screen the user is
 * looking at, which is what makes "thanks for applying" survive the round trip
 * that returns "pending".
 *
 * Money is named everywhere it can be charged: the cost sits on the button,
 * the balance sits above it, and a wallet that cannot cover the fee turns the
 * button into a route to the coin store rather than a failure the user has to
 * decode.
 */

type Phase = "loading" | "pitch" | "applying" | "submitted" | "pending" | "active" | "rejected" | "expired";

/**
 * WHAT THE BADGE ACTUALLY BUYS — mirrors the web `PERKS` list word for word.
 *
 * Every line is a privilege the code enforces today (600 characters and the
 * featured flag in app/api/coins/feed-post/route.ts, four photos per post via
 * 202610010001_verified_feed_photo_galleries.sql), because a perks list is a
 * promise and a promise the product does not keep is a refund.
 *
 * It closes with PERK_CLOSER — "and lots more…" — for the user who skims: the
 * point of the line is to leave something unlisted.
 */
const PERKS = [
  "A verified badge beside your name on your profile, your public posts and every reply",
  "Public posts up to 600 characters — standard accounts stop at 280",
  "Up to 4 photos on one public post: photo galleries come with the badge",
  "Flag your public posts as featured so more people see them",
  "Reviewed by a real person at Whisper Officials, not a bot",
  `Badge stays live for ${VERIFICATION_PERIOD} — renew in a tap, auto-renew optional`,
];

/** Last line of the perks list: intrigue, not a feature. */
const PERK_CLOSER = "and lots more…";

function phaseFromStatus(status: VerificationStatus | null): Phase {
  if (!status) return "pitch";

  if (status.verified && isLiveExpiry(status.expiresAt)) return "active";

  const latest = status.latest;
  if (!latest) return "pitch";

  switch (latest.status) {
    case "pending":
      return "pending";
    case "approved":
      /* Approved but past expiry (the sweep has not run yet) reads as expired. */
      return isLiveExpiry(latest.expires_at) ? "active" : "expired";
    case "rejected":
      return "rejected";
    case "expired":
      return "expired";
    default:
      return "pitch";
  }
}

export function VerificationSheet({
  visible,
  onClose,
  onStatusChange,
  onOpenCoins,
}: {
  visible: boolean;
  onClose: () => void;
  /** Fired with fresh status so the profile can repaint its own badge row. */
  onStatusChange?: (status: VerificationStatus | null) => void;
  /** The coin store — where a short wallet has to be sent to. */
  onOpenCoins?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { userId, user } = useSession();
  const eligibleAt = verificationEligibleAt(user?.created_at);
  const tooNew = Boolean(eligibleAt && eligibleAt.getTime() > Date.now());
  const { showToast } = useToast();

  const [status, setStatus] = useState<VerificationStatus | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<string | null>(null);
  /* One charge per completed check — see submitApplication. */
  const submittingRef = useRef(false);
  const [submittedAt, setSubmittedAt] = useState<string | null>(null);
  const [autoRenew, setAutoRenew] = useState(false);
  const [savingAutoRenew, setSavingAutoRenew] = useState(false);
  const [balance, setBalance] = useState<number | null>(null);

  const refresh = useCallback(
    async (options?: { keepPhase?: boolean }) => {
      const fresh = await fetchMyVerificationStatus();
      setStatus(fresh);
      if (fresh && userId) setAccountVerification(userId, fresh.verified);
      if (!options?.keepPhase) setPhase(phaseFromStatus(fresh));
      onStatusChange?.(fresh);
      return fresh;
    },
    [onStatusChange, userId]
  );

  /* THE SHEET LOADS AFTER IT HAS ARRIVED — 2026-10-30.
     This sheet opens on a spring from the bottom of the screen. The two reads
     below (verification status, wallet) plus the three setState calls they
     cause used to start on the mount commit, so the first frames of the spring
     and a full re-render of the sheet's content were competing for the JS
     thread — the sheet appeared to stutter open. Deferring to the first idle
     slot lets the spring be the only work in flight; the sheet's skeleton is
     on screen in the meantime.

     `refresh()` is deliberately NOT what runs here: this effect also seeds
     `autoRenew` and `balance`, which `refresh()` does not touch. The loader is
     wrapped as written, keeping its own `cancelled` guard exactly as it was. */
  useEffect(() => {
    if (!visible) return;
    let cancelled = false;

    const task = scheduleIdleTask(() => {
      void (async () => {
        setError(null);
        const [fresh, wallet] = await Promise.all([
          fetchMyVerificationStatus(),
          userId ? fetchWallet(userId).catch(() => null) : Promise.resolve(null),
        ]);
        if (cancelled) return;
        setStatus(fresh);
        setAutoRenew(Boolean(fresh?.autoRenew));
        setPhase(phaseFromStatus(fresh));
        setBalance(wallet?.balance ?? null);
      })();
    });

    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [visible, userId]);

  const shortfall = balance === null ? 0 : Math.max(0, VERIFICATION_COST - balance);

  /**
   * The charge, once the eligibility check has finished. never called straight
   * from the button — `apply` below only starts the check.
   */
  const submitApplication = useCallback(async () => {
    /* A ref, not state: the check fires from a timer, and a re-render landing
       between the timer and this callback must not spend 600 coins twice. */
    if (submittingRef.current) return;
    submittingRef.current = true;

    const result = await applyForVerification(autoRenew);
    submittingRef.current = false;

    if (result.ok) {
      /* Pending review — the honest state after payment. No badge here. */
      setSubmittedAt(new Date().toISOString());
      setPhase("submitted");
      if (typeof result.balance === "number") setBalance(result.balance);
      showToast("Application submitted — Whisper Officials are reviewing it.", { variant: "success" });
      void refresh({ keepPhase: true });
      return;
    }

    setError(result.error);
    setPhase(phaseFromStatus(status));
    /* A short wallet gets the same toast as any other refusal: the inline
       note under the button is what carries the "top up" next step, so the
       toast must not pretend the money moved. */
    showToast(result.error, { variant: "error" });
  }, [autoRenew, refresh, showToast, status]);

  /**
   * The button starts the check; it never buys anything itself.
   *
   * Twenty seconds of visible eligibility checking run before the apply call is
   * sent (components/verification/EligibilityCheck.tsx), so closing the sheet
   * mid-check costs nothing and a double tap cannot buy the badge twice.
   */
  const apply = useCallback(() => {
    if (phase === "applying") return;
    vibrate("tap");
    setError(null);
    setPhase("applying");
  }, [phase]);

  /* Before applying the switch is local state that rides along with the
     payment; once an application or badge exists it persists immediately. */
  const toggleAutoRenew = useCallback(async () => {
    const next = !autoRenew;
    /* `Toggle` owns its own haptic; a second one here reads as a stutter. */
    setAutoRenew(next);
    if (phase !== "active" && phase !== "pending" && phase !== "submitted") return;

    setSavingAutoRenew(true);
    const ok = await setVerificationAutoRenew(next);
    setSavingAutoRenew(false);
    if (!ok) {
      setAutoRenew(!next);
      showToast("Couldn't update auto-renew. Try again.", { variant: "error" });
      return;
    }
    showToast(next ? "Auto-renew on — your badge will re-apply itself." : "Auto-renew off.", {
      variant: "success",
    });
  }, [autoRenew, phase, showToast]);

  const buyable = phase === "pitch" || phase === "rejected" || phase === "expired";
  const remaining = daysUntil(status?.expiresAt);
  const history = (status?.history ?? []).slice(0, 5);

  const title = phase === "submitted" ? "You're all set" : "Get Verified";

  const applyLabel =
    phase === "rejected"
      ? `Apply again — ${VERIFICATION_COST} coins`
      : phase === "expired"
        ? `Get verified again — ${VERIFICATION_COST} coins`
        : `Apply & pay ${VERIFICATION_COST} coins`;

  return (
    <Sheet
      variant="page"
      visible={visible}
      onClose={onClose}
      title={title}
      subtitle="Whisper Officials review every verification application."
      scroll
    >
      <View style={styles.body}>
        {phase === "loading" ? (
          <View style={styles.centred}>
            <Spinner size={26} />
            <Text style={styles.centredText}>Checking your status…</Text>
          </View>
        ) : null}

        {phase === "applying" ? (
          <EligibilityCheck key="applying" cost={VERIFICATION_COST} onDone={() => void submitApplication()} />
        ) : null}

        {phase === "submitted" ? (
          <View style={styles.panel}>
            <LinearGradient
              colors={GRADIENT_COLORS}
              start={GRADIENT_START}
              end={GRADIENT_END}
              style={styles.seal}
            >
              <Ionicons name="checkmark" size={30} color="#ffffff" />
            </LinearGradient>

            <Text style={styles.confirmTitle}>Thanks for applying</Text>
            <Text style={styles.confirmCopy}>
              Your application has been submitted and is now being reviewed by Whisper Officials. Your
              badge appears on your profile the moment it&apos;s approved — you&apos;ll get a notification
              either way.
            </Text>

            <View style={styles.receipt}>
              <ReceiptRow label="Status" value="Pending review" tone="warning" icon="time-outline" />
              <ReceiptRow
                label="Coins paid"
                value={`${VERIFICATION_COST}`}
                tone="text"
                icon="diamond-outline"
              />
              <ReceiptRow
                label="Submitted"
                value={
                  submittedAt
                    ? new Date(submittedAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
                    : "Just now"
                }
                tone="text"
                icon="paper-plane-outline"
              />
            </View>

            <View style={styles.actions}>
              <Pressable
                onPress={() => {
                  vibrate("tap");
                  onClose();
                }}
                style={styles.secondaryAction}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>Done</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  vibrate("tap");
                  void refresh();
                }}
                style={styles.primaryAction}
                accessibilityRole="button"
              >
                <LinearGradient
                  colors={GRADIENT_COLORS}
                  start={GRADIENT_START}
                  end={GRADIENT_END}
                  style={StyleSheet.absoluteFill}
                />
                <Text style={styles.primaryText}>View status</Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        {phase === "pending" ? (
          <View style={styles.panel}>
            <PhaseLead
              tone="warning"
              icon="time-outline"
              title="Application under review"
              body="Your application is being reviewed by Whisper Officials. You'll receive a notification once the review is completed."
            />

            {status?.latest?.submitted_at ? (
              <View style={styles.receipt}>
                <ReceiptRow
                  label={`Submitted ${new Date(status.latest.submitted_at).toLocaleDateString()}`}
                  value={`${status.latest.amount_paid ?? VERIFICATION_COST} coins paid`}
                  tone="text"
                  icon="diamond-outline"
                />
              </View>
            ) : null}

            <AutoRenewRow
              value={autoRenew}
              busy={savingAutoRenew}
              disabled={false}
              onToggle={() => void toggleAutoRenew()}
            />
          </View>
        ) : null}

        {phase === "active" ? (
          <View style={styles.panel}>
            <PhaseLead
              tone="success"
              icon="sparkles"
              title="You're Verified"
              badge
              body={
                autoRenew
                  ? `When your verification ends, ${VERIFICATION_COST} coins are charged and a new application is submitted for you.`
                  : "After your verification ends, the badge expires automatically. Apply again to stay verified."
              }
            />

            <View style={styles.receipt}>
              <ReceiptRow
                label="Verified until"
                value={formatVerifiedUntil(status?.expiresAt ?? status?.latest?.expires_at ?? null)}
                tone="text"
                icon="calendar-outline"
              />
              <ReceiptRow
                label="Time left"
                value={remaining === 1 ? "1 day" : `${remaining} days`}
                tone={remaining <= 2 ? "warning" : "text"}
                icon="hourglass-outline"
              />
              <ReceiptRow
                label="Auto-renew"
                value={autoRenew ? "On" : "Off"}
                tone="text"
                icon="refresh-outline"
              />
            </View>

            <AutoRenewRow
              value={autoRenew}
              busy={savingAutoRenew}
              disabled={false}
              onToggle={() => void toggleAutoRenew()}
            />
          </View>
        ) : null}

        {/* PITCH — also the rejected and expired faces: same pitch, one line
            of explanation for why the user is back here. */}
        {buyable ? (
          <View style={styles.panel}>
            <View style={styles.lead}>
              <View style={[styles.leadIcon, styles.leadIconViolet]}>
                <Ionicons name="shield-checkmark-outline" size={20} color={COLORS.violet} />
              </View>
              <Text style={styles.leadBody}>
                {phase === "rejected"
                  ? "Your last application wasn't approved — you can submit a new one anytime."
                  : phase === "expired"
                    ? "Your verification has ended — reapply to get your badge back."
                    : "Stand out on Whisper with a Whisper Officials–approved badge next to your name."}
              </Text>
            </View>

            {phase === "rejected" && status?.latest?.rejection_reason ? (
              <View style={[styles.note, styles.noteDanger]}>
                <Ionicons name="close-circle-outline" size={15} color={COLORS.danger} />
                <Text style={styles.noteText}>
                  <Text style={styles.noteStrong}>Why it wasn&apos;t approved: </Text>
                  {status.latest.rejection_reason}
                </Text>
              </View>
            ) : null}

            <View style={styles.perks}>
              {PERKS.map((perk) => (
                <View key={perk} style={styles.perkRow}>
                  <Ionicons name="checkmark-circle" size={15} color={COLORS.success} />
                  <Text style={styles.perkText}>{perk}</Text>
                </View>
              ))}
              {/* No tick: this line is not a claim, it is the promise that the
                  list above is not the whole list. */}
              <View style={styles.perkRow}>
                <Ionicons name="sparkles-outline" size={15} color={COLORS.muted} />
                <Text style={[styles.perkText, styles.perkCloser]}>{PERK_CLOSER}</Text>
              </View>
            </View>

            <View style={styles.note}>
              <Ionicons name="shield-outline" size={15} color={COLORS.cyan} />
              <Text style={styles.noteText}>
                Payment does not guarantee approval — every application is reviewed by Whisper Officials,
                and the badge only appears after approval.
              </Text>
            </View>

            <AutoRenewRow
              value={autoRenew}
              busy={savingAutoRenew}
              disabled={false}
              onToggle={() => void toggleAutoRenew()}
            />

            {error ? (
              <View style={[styles.note, styles.noteWarning]} role="alert">
                <Ionicons name="alert-circle-outline" size={15} color={COLORS.warning} />
                <Text style={styles.noteText}>{error}</Text>
              </View>
            ) : null}

            {/* The wallet line: what this costs and what the user holds, side
                by side, before anything is charged. */}
            <View style={styles.walletRow}>
              <Text style={styles.walletLabel}>Cost</Text>
              <Text style={styles.walletCost}>{VERIFICATION_COST} coins</Text>
            </View>
            {balance !== null ? (
              <View style={styles.walletRow}>
                <Text style={styles.walletLabel}>Your balance</Text>
                <Text style={[styles.walletValue, shortfall > 0 && styles.walletShort]}>
                  {balance} coins
                </Text>
              </View>
            ) : null}

            <View style={styles.note}>
              <Ionicons name="calendar-outline" size={15} color={COLORS.cyan} />
              <Text style={styles.noteText}>
                Your Whisper account must be at least one month old to apply.
                {tooNew && eligibleAt ? ` You can apply from ${eligibleAt.toLocaleDateString()}. No coins will be charged before then.` : ""}
              </Text>
            </View>
            {shortfall > 0 && !tooNew ? (
              <GradientButton
                label={`Get ${shortfall} more coins`}
                icon="diamond-outline"
                size="lg"
                fullWidth
                onPress={() => {
                  vibrate("tap");
                  onClose();
                  onOpenCoins?.();
                }}
              />
            ) : (
              <GradientButton
                label={tooNew ? "Available after one month" : applyLabel}
                disabled={tooNew}
                icon="diamond-outline"
                size="lg"
                fullWidth
                onPress={() => void apply()}
              />
            )}
            {shortfall > 0 ? (
              <Text style={styles.shortfallNote}>
                Verification costs {VERIFICATION_COST} coins. Top up and come back — nothing has been
                charged.
              </Text>
            ) : null}
          </View>
        ) : null}

        {history.length > 0 && !buyable ? (
          <View style={styles.historyBlock}>
            <View style={styles.historyTitleRow}>
              <Ionicons name="time-outline" size={12} color={COLORS.muted} />
              <Text style={styles.historyTitle}>Verification history</Text>
            </View>
            {history.map((application) => (
              <View key={application.id} style={styles.historyRow}>
                <View style={styles.historyStatus}>
                  <Ionicons
                    name={
                      application.status === "approved"
                        ? "shield-checkmark-outline"
                        : application.status === "pending"
                          ? "time-outline"
                          : application.status === "rejected"
                            ? "close-circle-outline"
                            : "hourglass-outline"
                    }
                    size={13}
                    color={
                      application.status === "approved"
                        ? COLORS.success
                        : application.status === "pending"
                          ? COLORS.warning
                          : application.status === "rejected"
                            ? COLORS.danger
                            : COLORS.muted
                    }
                  />
                  <Text style={styles.historyStatusText}>
                    {application.status.charAt(0).toUpperCase() + application.status.slice(1)}
                  </Text>
                </View>
                <Text style={styles.historyMeta} numberOfLines={1}>
                  {application.submitted_at ? new Date(application.submitted_at).toLocaleDateString() : "—"}
                  {` · ${application.amount_paid ?? VERIFICATION_COST} coins`}
                  {application.status === "approved" && application.expires_at
                    ? ` · until ${new Date(application.expires_at).toLocaleDateString()}`
                    : ""}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </Sheet>
  );
}

/* ── pieces ──────────────────────────────────────────────────────────────── */

function PhaseLead({
  tone,
  icon,
  title,
  body,
  badge = false,
}: {
  tone: "warning" | "success";
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
  badge?: boolean;
}) {
  const styles = useStyles(makeStyles);
  const color = tone === "warning" ? COLORS.warning : COLORS.success;
  return (
    <View style={styles.lead}>
      <View style={[styles.leadIcon, { borderColor: color, backgroundColor: `${color}1f` }]}>
        <Ionicons name={icon} size={20} color={color} />
      </View>
      <View style={styles.leadCopy}>
        <View style={styles.leadTitleRow}>
          <Text style={styles.leadTitle}>{title}</Text>
          {badge ? <VerifiedBadge size={16} /> : null}
        </View>
        <Text style={styles.leadBody}>{body}</Text>
      </View>
    </View>
  );
}

function AutoRenewRow({
  value,
  busy,
  disabled,
  onToggle,
}: {
  value: boolean;
  busy: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.autoRenew}>
      <View style={styles.autoRenewIcon}>
        <Ionicons name="refresh-outline" size={14} color={COLORS.cyan} />
      </View>
      <View style={styles.autoRenewCopy}>
        <Text style={styles.autoRenewTitle}>Auto-renew</Text>
        <Text style={styles.autoRenewBody}>
          When your badge expires, pay {VERIFICATION_COST} coins again and re-apply automatically. If
          your wallet can&apos;t cover it, nothing is charged and we&apos;ll let you know.
        </Text>
      </View>
      <Toggle value={value} onChange={onToggle} disabled={disabled || busy} />
    </View>
  );
}

function ReceiptRow({
  label,
  value,
  tone,
  icon,
}: {
  label: string;
  value: string;
  tone: "text" | "warning";
  icon: keyof typeof Ionicons.glyphMap;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.receiptRow}>
      <View style={styles.receiptIcon}>
        <Ionicons name={icon} size={14} color={COLORS.cyan} />
      </View>
      <Text style={styles.receiptLabel} numberOfLines={1}>
        {label}
      </Text>
      <Text style={[styles.receiptValue, tone === "warning" ? { color: COLORS.warning } : null]}>
        {value}
      </Text>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    body: { gap: 14, paddingBottom: 8 },

    centred: { alignItems: "center", justifyContent: "center", gap: 8, paddingVertical: 34 },
    centredTitle: { color: COLORS.text, fontSize: 14.5, fontWeight: "800" },
    centredText: { color: COLORS.muted, fontSize: 12.5 },

    panel: { gap: 12 },

    lead: { flexDirection: "row", alignItems: "flex-start", gap: 11 },
    leadIcon: {
      width: 40,
      height: 40,
      borderRadius: 12,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
    },
    leadIconViolet: { borderColor: "rgba(139,92,246,0.32)", backgroundColor: "rgba(139,92,246,0.14)" },
    leadCopy: { flex: 1, gap: 3, minWidth: 0 },
    leadTitleRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    leadTitle: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
    leadBody: { flex: 1, color: COLORS.muted, fontSize: 12.5, lineHeight: 18 },

    perks: {
      gap: 2,
      padding: 8,
      borderRadius: RADIUS.lg,
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
    },
    perkRow: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 5, paddingHorizontal: 4 },
    perkText: { flex: 1, color: COLORS.text, fontSize: 12.5, fontWeight: "600" },
    perkCloser: { color: COLORS.muted, fontStyle: "italic", fontWeight: "500" },

    note: {
      flexDirection: "row",
      alignItems: "flex-start",
      gap: 8,
      padding: 11,
      borderRadius: RADIUS.md,
      backgroundColor: "rgba(34,211,238,0.08)",
      borderWidth: 1,
      borderColor: "rgba(34,211,238,0.14)",
    },
    noteDanger: { backgroundColor: COLORS.dangerSoft, borderColor: COLORS.danger },
    noteWarning: { backgroundColor: "rgba(245,158,11,0.09)", borderColor: "rgba(245,158,11,0.3)" },
    noteText: { flex: 1, color: COLORS.muted, fontSize: 11.5, lineHeight: 17 },
    noteStrong: { color: COLORS.text, fontWeight: "800" },

    autoRenew: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      padding: 11,
      borderRadius: RADIUS.md,
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
    },
    autoRenewIcon: {
      width: 28,
      height: 28,
      borderRadius: 9,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.cyanSoft,
    },
    autoRenewCopy: { flex: 1, gap: 3, minWidth: 0 },
    autoRenewTitle: { color: COLORS.text, fontSize: 12.5, fontWeight: "800" },
    autoRenewBody: { color: COLORS.muted, fontSize: 11, lineHeight: 16 },

    walletRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
    walletLabel: { color: COLORS.muted, fontSize: 12.5, fontWeight: "600" },
    walletCost: { color: COLORS.text, fontSize: 13.5, fontWeight: "800" },
    walletValue: { color: COLORS.text, fontSize: 13.5, fontWeight: "800" },
    walletShort: { color: COLORS.danger },
    shortfallNote: { color: COLORS.muted, fontSize: 11, lineHeight: 16, textAlign: "center" },

    receipt: {
      gap: 2,
      padding: 8,
      borderRadius: RADIUS.lg,
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
    },
    receiptRow: { flexDirection: "row", alignItems: "center", gap: 9, minHeight: 36, paddingHorizontal: 5 },
    receiptIcon: {
      width: 24,
      height: 24,
      borderRadius: 8,
      alignItems: "center",
      justifyContent: "center",
      backgroundColor: COLORS.cyanSoft,
    },
    receiptLabel: { flex: 1, color: COLORS.muted, fontSize: 12.5, fontWeight: "600" },
    receiptValue: { maxWidth: "52%", color: COLORS.text, fontSize: 12.5, fontWeight: "800", textAlign: "right" },

    seal: {
      width: 62,
      height: 62,
      borderRadius: 31,
      alignItems: "center",
      justifyContent: "center",
      alignSelf: "center",
    },
    confirmTitle: { color: COLORS.text, fontSize: 17, fontWeight: "900", textAlign: "center" },
    confirmCopy: { color: COLORS.muted, fontSize: 12.5, lineHeight: 19, textAlign: "center" },

    actions: { flexDirection: "row", gap: 10 },
    secondaryAction: {
      flex: 1,
      height: 44,
      borderRadius: RADIUS.md,
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
      backgroundColor: GLASS.buttonSecondary.bg,
    },
    secondaryText: { color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
    primaryAction: {
      flex: 1,
      height: 44,
      borderRadius: RADIUS.md,
      overflow: "hidden",
      alignItems: "center",
      justifyContent: "center",
      borderWidth: 1,
      borderColor: GLASS.borderStrong,
    },
    primaryText: { color: "#ffffff", fontSize: 13.5, fontWeight: "800" },

    historyBlock: {
      gap: 4,
      padding: 10,
      borderRadius: RADIUS.lg,
      backgroundColor: GLASS.buttonSecondary.bg,
      borderWidth: 1,
      borderColor: GLASS.buttonSecondary.border,
    },
    historyTitleRow: { flexDirection: "row", alignItems: "center", gap: 6 },
    historyTitle: { color: COLORS.muted, fontSize: 11, fontWeight: "800", letterSpacing: 0.4 },
    historyRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 8,
      paddingVertical: 5,
      borderTopWidth: 1,
      borderTopColor: GLASS.border,
    },
    historyStatus: { flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 0 },
    historyStatusText: { color: COLORS.text, fontSize: 11.5, fontWeight: "700" },
    historyMeta: { flex: 1, color: COLORS.muted, fontSize: 11, textAlign: "right" },
  });
