"use client";

import { useState } from "react";
import {
  ChevronDown,
  Crown,
  Diamond,
  LockKeyhole,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  User,
} from "lucide-react";
import VerificationCenter from "@/components/membership/VerificationCenter";
import {
  MANUAL_RENEWAL_COPY,
  MEMBERSHIP_POLICY,
  membershipPurchaseCopy,
  type BadgeType,
  type MembershipState,
} from "@/shared/membership";

function dateLabel(value?: string | null) {
  return value
    ? new Date(value).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        year: "numeric",
      })
    : "—";
}

export default function CoinMembershipStatus({
  state,
  onExplorePlan,
}: {
  state: MembershipState | null;
  onExplorePlan: (badge?: BadgeType) => void;
}) {
  const [membershipView, setMembershipView] = useState<"cycle" | "verification">("cycle");

  const policy = state?.policy ?? MEMBERSHIP_POLICY;
  const tier = state?.tier ?? "free";
  const usage = state?.usage;
  const TierIcon = tier === "gold" ? Crown : tier === "premium" ? Diamond : User;

  const baseGold = MEMBERSHIP_POLICY.plans.gold.price.toLocaleString();
  const baseDays = MEMBERSHIP_POLICY.period_days;
  const upgradeDetail = membershipPurchaseCopy("premium", "gold")
    .detail.replace(baseGold, policy.plans.gold.price.toLocaleString())
    .replace(`${baseDays}-day`, `${policy.period_days}-day`);

  const usageMeters = usage
    ? [
        { label: "New chats today", used: usage.chat_unlocks, limit: usage.chat_limit },
        { label: "Hint unlocks", used: usage.hints, limit: usage.hint_limit },
      ].filter((item) => item.limit > 0)
    : [
        { label: "New chats today", used: 0, limit: policy.plans.free.chat_unlocks },
      ];

  return (
    <section
      id="your-membership"
      className={`coins-membership-status coins-tier-${tier}`}
      aria-label="Your membership"
    >
      <div className="coins-section-heading">
        <h2>Your membership</h2>
        <span>{policy.plans[tier].name}</span>
      </div>

      <div className="coins-membership-grid">
        <div className="coins-status-card">
          <div className="coins-status-head">
            <span className="coins-status-icon" aria-hidden="true">
              <TierIcon size={18} />
            </span>
            <div className="coins-status-copy">
              <strong>{policy.plans[tier].name}</strong>
              <p>
                {state
                  ? `${state.permanent_unlocks} conversations permanently unlocked`
                  : `${policy.plans.free.chat_unlocks} new chats a day, refilling at midnight UTC`}
              </p>
            </div>
            {state?.subscription ? (
              <span className="coins-status-pill">Renews {dateLabel(state.subscription.expires_at)}</span>
            ) : (
              <span className="coins-status-pill">Free plan</span>
            )}
          </div>

          {state?.next_subscription ? (
            <p className="coins-status-scheduled">
              Renewal scheduled for {dateLabel(state.next_subscription.starts_at)}
            </p>
          ) : null}

          <div className="coins-status-tabs" role="group" aria-label="Membership information">
            <button
              type="button"
              className="coins-status-tab"
              aria-pressed={membershipView === "cycle"}
              onClick={() => setMembershipView("cycle")}
            >
              <Sparkles size={14} aria-hidden="true" />
              <span>This cycle</span>
            </button>
            <button
              type="button"
              className="coins-status-tab"
              aria-pressed={membershipView === "verification"}
              onClick={() => setMembershipView("verification")}
            >
              <ShieldCheck size={14} aria-hidden="true" />
              <span>Verification</span>
            </button>
          </div>

          {membershipView === "cycle" ? (
            <div className="coins-usage-list">
              {usageMeters.map((item) => (
                <div key={item.label}>
                  <div className="coins-usage-row-top">
                    <strong>{item.label}</strong>
                    <span>
                      {item.used} / {item.limit}
                    </span>
                  </div>
                  <div
                    className="coins-usage-bar"
                    role="progressbar"
                    aria-label={item.label}
                    aria-valuenow={Math.min(item.used, item.limit)}
                    aria-valuemin={0}
                    aria-valuemax={item.limit}
                  >
                    <span style={{ width: `${Math.min(100, (item.used / item.limit) * 100)}%` }} />
                  </div>
                </div>
              ))}
              {(!usage || usage.hint_limit === 0) ? (
                <div className="coins-usage-inline">
                  <span>Hint unlocks</span>
                  <strong>{policy.hint_coin_cost} coins each</strong>
                </div>
              ) : null}
              <p className="coins-usage-foot">
                {usage
                  ? `Refreshes ${dateLabel(usage.cycle_end)} · unused allowances do not roll over`
                  : "Unused monthly allowances do not roll over."}
              </p>
            </div>
          ) : (
            <VerificationCenter compact onMembershipNeeded={onExplorePlan} />
          )}
        </div>

        <details className="coins-reassurance">
          <summary>
            <span className="coins-reassurance-icon" aria-hidden="true">
              <LockKeyhole size={16} />
            </span>
            <span className="coins-reassurance-title">Nothing you’ve built gets left behind</span>
            <ChevronDown size={16} className="coins-reassurance-chevron" aria-hidden="true" />
          </summary>
          <div className="coins-reassurance-body">
            <div className="coins-reassurance-item">
              <span className="coins-reassurance-bullet" aria-hidden="true">
                <LockKeyhole size={13} />
              </span>
              <p>
                <strong>Permanent chats:</strong> Once unlocked, a chat never relocks after a message, restart, device switch or membership expiry.
              </p>
            </div>
            <div className="coins-reassurance-item">
              <span className="coins-reassurance-bullet" aria-hidden="true">
                <MessageCircle size={13} />
              </span>
              <p>
                <strong>Everything stays intact:</strong> Posts, messages, friendships, voice notes and free stickers remain yours when a membership ends.
              </p>
            </div>
            <div className="coins-reassurance-item">
              <span className="coins-reassurance-bullet" aria-hidden="true">
                <RefreshCw size={13} />
              </span>
              <p>
                <strong>No surprise charges:</strong> {MANUAL_RENEWAL_COPY} An early same-tier renewal starts after your current period.
              </p>
            </div>
            <div className="coins-reassurance-item">
              <span className="coins-reassurance-bullet" aria-hidden="true">
                <ShieldCheck size={13} />
              </span>
              <p>
                <strong>Upgrades & verification:</strong> {upgradeDetail} Verification always needs separate approval.
              </p>
            </div>
          </div>
        </details>
      </div>
    </section>
  );
}
