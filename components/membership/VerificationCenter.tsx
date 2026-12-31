"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Clock3, RefreshCw, ShieldCheck } from "lucide-react";
import { applyMemberVerification, fetchMemberVerification, watchMembership } from "@/lib/membership";
import { supabase } from "@/lib/supabase/client";
import { newRequestKey, type BadgeType } from "@/shared/membership";
import {
  canApplyForVerification, friendlyVerificationError, publicBadge,
  verificationProgress, verificationRequirements, verificationStatusLabel,
  type MemberVerificationState,
} from "@/shared/member-verification";
import { useToast } from "@/components/ToastProvider";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import BlueEligibilityStatus from "@/components/verification/BlueEligibilityStatus";

/** Shared approval queue; purchasing membership never approves an application. */
export default function VerificationCenter({ onMembershipNeeded, compact = false }: {
  onMembershipNeeded?: (badge?: BadgeType) => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const { showToast } = useToast();
  const [state, setState] = useState<MemberVerificationState | null>(null);
  const [badge, setBadge] = useState<BadgeType>("blue");
  const [loading, setLoading] = useState(true);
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
    setLoading(false);
    setError(next ? null : "Verification is unavailable right now. Please try again.");
  }, []);

  useEffect(() => {
    let active = true;
    let unwatch: (() => void) | undefined;
    const load = () => { void refresh(); };
    const ticket = ++generation.current;
    void fetchMemberVerification().then(next => {
      if (!active || ticket !== generation.current) return;
      setState(next);
      if (compact && next?.tier === "gold") setBadge("white");
      setLoading(false);
      setError(next ? null : "Verification is unavailable right now. Please try again.");
    }, () => { if (active) { setLoading(false); setError("Verification is unavailable right now. Please try again."); } });
    void supabase.auth.getSession().then(({ data }) => {
      if (active && data.session?.user.id) unwatch = watchMembership(data.session.user.id, load);
    }, () => {});
    const visible = () => { if (!document.hidden) load(); };
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", visible);
    const timer = window.setInterval(visible, 60_000);
    return () => {
      active = false;
      unwatch?.();
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh, compact]);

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

  if (loading) return <section className="membership-card verification-center" aria-busy="true">
    <RefreshCw className="membership-spin" size={20} /> Checking your eligibility…
  </section>;
  if (!state) return <section className="membership-card verification-center">
    <p role="alert">{error}</p>
    <button type="button" className="membership-secondary" onClick={() => void refresh()}>Try again</button>
  </section>;

  const eligibility = state[badge];
  const isBlue = badge === "blue";
  const pending = state.applications.find(a => a.status === "pending");
  const latest = state.applications.find(a => a.badge_type === badge);
  const active = publicBadge(state.badge);
  const alreadyVerified = active === "official" || active === badge || (isBlue && state.badge === "white");
  const canApply = canApplyForVerification(state, badge);
  const status = verificationStatusLabel(state, badge);
  const exploreMembership = () => {
    if (onMembershipNeeded) onMembershipNeeded(badge);
    else router.push("/coins#membership-plans");
  };
  const requirements = isBlue ? <BlueEligibilityStatus eligibility={state.blue} /> : <>
    <div className="verification-progress-copy">
      <strong>{state.white.activity_days} of {state.white.required_activity_days} activity days</strong>
      {!compact && <span>{verificationProgress(state.white)}%</span>}
    </div>
    <div className="membership-progress" role="progressbar" aria-label="Qualifying activity days"
      aria-valuenow={Math.min(state.white.activity_days, state.white.required_activity_days)} aria-valuemin={0} aria-valuemax={state.white.required_activity_days}>
      <span style={{ width: `${verificationProgress(state.white)}%` }} />
    </div>
    <ul className="verification-requirements">
      {verificationRequirements(state.white).map(item => <li key={item.label} className={item.met ? "is-met" : ""}>
        {item.met ? <Check size={16} /> : <Clock3 size={16} />}<span>{item.label}</span>
      </li>)}
    </ul>
  </>;
  const action = <div className="verification-gate-actions">
    {pending ? <div className="membership-notice" role="status"><Clock3 size={18} /><div>
      <strong>Pending Approval</strong>
      <p>{pending.badge_type === "white" ? "White" : "Blue"} application submitted {new Date(pending.submitted_at).toLocaleDateString()}. The Whisper Team will review it. Your badge is not active yet.</p>
    </div></div> : alreadyVerified ? <div className="membership-notice" role="status"><ShieldCheck size={18} /><div>
      <strong>Active Verification</strong><p>{active === "official" ? "Your official badge is active." : "Your badge stays active only while its membership eligibility continues."}</p>
    </div></div> : null}
    <button type="button" className="membership-primary" disabled={!canApply || submitting || Boolean(pending) || alreadyVerified} onClick={() => void apply()}>
      {submitting ? "Submitting…" : isBlue ? "Request Verification" : "Apply for White verification · Free"}
    </button>
    {!eligibility.active_membership && !pending && !alreadyVerified && <button type="button" className="membership-secondary" onClick={exploreMembership}>
      Explore {isBlue ? "Premium" : "Gold"}
    </button>}
    {!isBlue && latest?.status === "rejected" && !pending && <div className="membership-notice">
      <strong>Rejected</strong><p>{latest.rejection_reason || "You can apply again when eligible."}</p>
    </div>}
    {error && <p className="membership-error" role="alert">{error}</p>}
  </div>;
  const explanation = isBlue
    ? "Have an active Premium or Gold plan and a clean seven-day conduct check? Request a review. The Whisper Team must approve your application before the blue badge appears."
    : "Membership opens the door. Genuine activity and Whisper Team approval earn the badge. Only genuine messages, meaningful posts and accepted friendships count once per UTC day.";
  const history = state.applications.length > 0 ? <details className="verification-history">
    <summary>Application history</summary>
    {state.applications.map(a => <div key={a.id}>
      <span>{a.badge_type === "white" ? "White" : "Blue"} · {new Date(a.submitted_at).toLocaleDateString()}</span>
      <strong>{a.status === "pending" ? "Pending Approval" : a.status === "approved" && state.badge === a.badge_type ? "Active Verification" : a.status === "rejected" ? "Rejected" : a.status === "expired" ? "Inactive / Expired" : a.status}</strong>
    </div>)}
  </details> : null;
  const segment = <div className="membership-segment" role="tablist" aria-label="Verification badge">
    {(["blue", "white"] as const).map(type => <button key={type} type="button" role="tab" aria-selected={badge === type}
      onClick={() => { setBadge(type); setError(null); }}>
      <VerifiedBadge type={type} size="compact" title={`${type === "white" ? "White" : "Blue"} verification badge preview`} />{type === "blue" ? "Blue · Premium" : "White · Gold"}
    </button>)}
  </div>;

  if (compact) return <div className="verification-compact" id="verification">
    {segment}{requirements}{action}{history}
    <Link className="membership-text-link" href="/community-guidelines">Read the community guidelines</Link>
  </div>;

  return <section className="membership-card verification-center" id="verification">
    <div className="membership-section-heading">
      <div><span className="membership-eyebrow"><ShieldCheck size={15} /> Earned trust, human reviewed</span>
        <h2>{isBlue ? "Blue Premium Verification" : "Verification that means something"}</h2>
        <p>{explanation}</p>
      </div>
      <VerifiedBadge type={badge} size="compact" title={`${isBlue ? "Blue" : "White"} verification badge preview — separate approval required`} />
    </div>
    {segment}
    <div className="verification-status-line"><span className={`verification-status-pill ${alreadyVerified ? "is-active" : pending ? "is-pending" : ""}`}>{status}</span>
      <button type="button" className="membership-text-link" onClick={() => void refresh()}><RefreshCw size={13} /> Refresh checks</button>
    </div>
    {requirements}
    {isBlue && <p className="membership-fine">Payment never approves a badge. Separate human approval by the Whisper Team is required. Both checks are rechecked securely when you apply and again when your application is under review. Applying is free.</p>}
    {action}
    {isBlue && latest?.status === "rejected" && !pending && !alreadyVerified && <div className="membership-notice" role="status"><div>
      <strong>Application rejected</strong><p>Your badge was not activated. You can submit a new request once both eligibility checks pass.</p>
    </div></div>}
    <p className="membership-fine">{isBlue
      ? "If membership expires, the blue badge becomes inactive. Renewing afterward—even automatically—does not restore it. A new eligible application and explicit Whisper Team approval are required. An uninterrupted, already-paid renewal keeps an active badge."
      : "An unconfirmed report does not disqualify you. Blue and White require separate approvals. White eligibility ends when Gold ends; your content and conversations stay."}</p>
    {history}
    <Link className="membership-text-link" href="/community-guidelines">Read the community guidelines</Link>
  </section>;
}
