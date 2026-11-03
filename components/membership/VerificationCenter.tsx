"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { BadgeCheck, Check, Clock3, RefreshCw, ShieldCheck } from "lucide-react";
import { applyMemberVerification, fetchMemberVerification } from "@/lib/membership";
import { newRequestKey, type BadgeType } from "@/shared/membership";
import {
  canApplyForVerification,
  friendlyVerificationError,
  publicBadge,
  verificationProgress,
  verificationRequirements,
  type MemberVerificationState,
} from "@/shared/member-verification";
import { useToast } from "@/components/ToastProvider";
import VerifiedBadge from "@/components/verification/VerifiedBadge";

export default function VerificationCenter({
  onMembershipNeeded,
  compact = false,
}: {
  onMembershipNeeded?: (badge?: BadgeType) => void;
  compact?: boolean;
}) {
  const router = useRouter();
  const [state, setState] = useState<MemberVerificationState | null>(null);
  const [badge, setBadge] = useState<BadgeType>("blue");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const request = useRef({ badge: "blue" as BadgeType, key: newRequestKey() });
  const { showToast } = useToast();

  const refresh = useCallback(async () => {
    const next = await fetchMemberVerification();
    setState(next);
    setLoading(false);
    if (!next) setError("Verification is unavailable right now. Please try again.");
    else setError(null);
  }, []);

  useEffect(() => {
    let active = true;
    void fetchMemberVerification().then(
      (next) => {
        if (!active) return;
        setState(next);
        if (compact && next?.tier === "gold") setBadge("white");
        setLoading(false);
        setError(next ? null : "Verification is unavailable right now. Please try again.");
      },
      () => {
        if (!active) return;
        setLoading(false);
        setError("Verification is unavailable right now. Please try again.");
      }
    );
    return () => {
      active = false;
    };
  }, [compact]);

  const exploreMembership = () => {
    if (onMembershipNeeded) onMembershipNeeded(badge);
    else router.push("/coins#membership-plans");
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
      showToast("Application submitted. An administrator will review it.");
      request.current = { badge, key: newRequestKey() };
      await refresh();
    } else {
      setError(friendlyVerificationError(result.error));
    }
  };

  if (loading) {
    return (
      <section className="membership-card verification-center" aria-busy="true">
        <RefreshCw className="membership-spin" size={20} /> Loading your verification progress…
      </section>
    );
  }
  if (!state) {
    return (
      <section className="membership-card verification-center">
        <p>{error}</p>
        <button type="button" className="membership-secondary" onClick={() => void refresh()}>
          Try again
        </button>
      </section>
    );
  }

  const eligibility = state[badge];
  const pending = state.applications.find((a) => a.status === "pending");
  const latest = state.applications.find((a) => a.badge_type === badge);
  const active = publicBadge(state.badge);
  const alreadyVerifiedForBadge = active === badge || (badge === "blue" && state.badge === "white");
  const canApply = canApplyForVerification(state, badge);

  const actionBlock = pending ? (
    <div className="membership-notice">
      <Clock3 size={18} />
      <div>
        <strong>{pending.badge_type === "white" ? "White" : "Blue"} application under review</strong>
        <p>Submitted {new Date(pending.submitted_at).toLocaleDateString()}. Payment never approves a badge.</p>
      </div>
    </div>
  ) : alreadyVerifiedForBadge ? (
    <button type="button" className="membership-primary" disabled>
      Verified badge active
    </button>
  ) : canApply ? (
    <button
      type="button"
      className="membership-primary"
      disabled={busy}
      onClick={() => void apply()}
    >
      {busy ? "Submitting…" : `Apply for ${badge} verification · Free`}
    </button>
  ) : (
    <div className="verification-gate-actions">
      <button type="button" className="membership-primary" disabled>
        Requirements not met
      </button>
      {!eligibility.active_membership ? (
        <button type="button" className="membership-secondary" onClick={exploreMembership}>
          Explore {badge === "white" ? "Gold" : "Premium"}
        </button>
      ) : null}
    </div>
  );

  if (compact) {
    return (
      <div className="verification-compact" id="verification">
        <div className="membership-segment" role="group" aria-label="Verification badge">
          {(["blue", "white"] as const).map((type) => (
            <button
              key={type}
              type="button"
              aria-pressed={badge === type}
              onClick={() => {
                setBadge(type);
                setError(null);
              }}
            >
              <BadgeCheck size={16} /> {type === "blue" ? "Blue · Premium" : "White · Gold"}
            </button>
          ))}
        </div>
        <div className="verification-progress-copy">
          <strong>
            {eligibility.activity_days} / {eligibility.required_activity_days} active days
          </strong>
          {active && <VerifiedBadge type={active} size="sm" />}
        </div>
        <div
          className="membership-progress"
          role="progressbar"
          aria-label="Qualifying activity days"
          aria-valuenow={Math.min(eligibility.activity_days, eligibility.required_activity_days)}
          aria-valuemin={0}
          aria-valuemax={eligibility.required_activity_days}
        >
          <span style={{ width: `${verificationProgress(eligibility)}%` }} />
        </div>
        <ul className="verification-requirements">
          {verificationRequirements(eligibility).map((item) => (
            <li key={item.label} className={item.met ? "is-met" : ""}>
              {item.met ? <Check size={16} /> : <Clock3 size={16} />}
              <span>{item.label}</span>
            </li>
          ))}
        </ul>
        {actionBlock}
        {latest?.status === "rejected" && (
          <div className="membership-notice">
            <strong>Previous application not approved</strong>
            <p>{latest.rejection_reason || "Review the requirements and apply again when eligible."}</p>
          </div>
        )}
        {error && (
          <p className="membership-error" role="alert">
            {error}
          </p>
        )}
        <details className="verification-history">
          <summary>Details</summary>
          <p className="membership-fine">
            Membership opens the door. Genuine activity and administrator approval earn the badge. Only genuine messages, meaningful posts and accepted friendships count once per UTC day. Opening or refreshing the app never counts.
          </p>
          <p className="membership-fine">
            An unconfirmed report does not disqualify you. Blue and White require separate approvals. Badges pause when membership eligibility ends; your content and conversations stay.
          </p>
          {state.applications.length > 0 && (
            <>
              <strong>Application history</strong>
              {state.applications.map((a) => (
                <div key={a.id}>
                  <span>
                    {a.badge_type === "white" ? "White" : "Blue"} · {new Date(a.submitted_at).toLocaleDateString()}
                  </span>
                  <strong>{a.status}</strong>
                </div>
              ))}
            </>
          )}
          <Link className="membership-text-link" href="/community-guidelines">
            Read the community guidelines
          </Link>
        </details>
      </div>
    );
  }

  return (
    <section className="membership-card verification-center" id="verification">
      <div className="membership-section-heading">
        <div>
          <span className="membership-eyebrow">
            <ShieldCheck size={15} /> Earned trust, human reviewed
          </span>
          <h2>Verification that means something</h2>
          <p>Membership opens the door. Genuine activity and an administrator’s approval earn the badge.</p>
        </div>
        {active && <VerifiedBadge type={active} size="md" />}
      </div>
      <div className="membership-segment" role="tablist" aria-label="Verification badge">
        <button
          type="button"
          role="tab"
          aria-selected={badge === "blue"}
          onClick={() => {
            setBadge("blue");
            setError(null);
          }}
        >
          <BadgeCheck size={16} /> Blue · Premium
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={badge === "white"}
          onClick={() => {
            setBadge("white");
            setError(null);
          }}
        >
          <BadgeCheck size={16} /> White · Gold
        </button>
      </div>
      <div className="verification-progress-copy">
        <strong>
          {eligibility.activity_days} of {eligibility.required_activity_days} activity days
        </strong>
        <span>{verificationProgress(eligibility)}%</span>
      </div>
      <div
        className="membership-progress"
        role="progressbar"
        aria-label="Qualifying activity days"
        aria-valuenow={eligibility.activity_days}
        aria-valuemin={0}
        aria-valuemax={eligibility.required_activity_days}
      >
        <span style={{ width: `${verificationProgress(eligibility)}%` }} />
      </div>
      <p className="membership-fine">
        Only genuine messages, meaningful posts and accepted friendships count, once per UTC day. Opening or refreshing the app never counts.
      </p>
      <ul className="verification-requirements">
        {verificationRequirements(eligibility).map((item) => (
          <li key={item.label} className={item.met ? "is-met" : ""}>
            {item.met ? <Check size={16} /> : <Clock3 size={16} />}
            <span>{item.label}</span>
          </li>
        ))}
      </ul>
      {actionBlock}
      {latest?.status === "rejected" && (
        <div className="membership-notice">
          <strong>Previous application not approved</strong>
          <p>{latest.rejection_reason || "Review the requirements and apply again when eligible."}</p>
        </div>
      )}
      {error && (
        <p className="membership-error" role="alert">
          {error}
        </p>
      )}
      <p className="membership-fine">
        An unconfirmed report does not disqualify you. Blue and White require separate approvals. Badges pause when membership eligibility ends; your content and conversations stay.
      </p>
      {state.applications.length > 0 && (
        <details className="verification-history">
          <summary>Application history</summary>
          {state.applications.map((a) => (
            <div key={a.id}>
              <span>
                {a.badge_type === "white" ? "White" : "Blue"} · {new Date(a.submitted_at).toLocaleDateString()}
              </span>
              <strong>{a.status}</strong>
            </div>
          ))}
        </details>
      )}
      <Link className="membership-text-link" href="/community-guidelines">
        Read the community guidelines
      </Link>
    </section>
  );
}
