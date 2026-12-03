"use client";

import { useState } from "react";
import {
  Calendar,
  ChevronDown,
  ChevronRight,
  Crown,
  Diamond,
  KeyRound,
  LockKeyhole,
  MessageCircle,
  RefreshCw,
  ShieldCheck,
  User,
} from "lucide-react";
import {
  MANUAL_RENEWAL_COPY,
  MEMBERSHIP_POLICY,
  membershipPurchaseCopy,
  type BadgeType,
  type MembershipState,
  type MembershipTier,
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

function MembershipTierIcon({
  tier,
  size,
  className,
}: {
  tier: MembershipTier;
  size?: number;
  className?: string;
}) {
  if (tier === "gold") return <Crown size={size} className={className} aria-hidden="true" />;
  if (tier === "premium") return <Diamond size={size} className={className} aria-hidden="true" />;
  return <User size={size} className={className} aria-hidden="true" />;
}

export default function CoinMembershipStatus({
  state,
  onExplorePlan,
  onManage,
  onOpenVerification,
  previewTier,
  part = "all",
}: {
  state: MembershipState | null;
  onExplorePlan: (badge?: BadgeType) => void;
  onManage?: () => void;
  onOpenVerification?: () => void;
  previewTier?: MembershipTier;
  part?: "all" | "hero" | "details";
}) {
  const [reassuranceOpen, setReassuranceOpen] = useState(false);
  const policy = state?.policy ?? MEMBERSHIP_POLICY;
  const tier = previewTier ?? state?.tier ?? "free";
  const usage = state?.usage;
  const plan = policy.plans[tier];
  const active = Boolean(state?.subscription && state.subscription.status === "active");
  const chatsUsed = usage?.chat_unlocks ?? 0;
  const chatsLimit = usage?.chat_limit ?? plan.chat_unlocks;
  const hintsUsed = usage?.hints ?? 0;
  const hintsLimit = usage?.hint_limit ?? 0;

  const baseGold = MEMBERSHIP_POLICY.plans.gold.price.toLocaleString();
  const baseDays = MEMBERSHIP_POLICY.period_days;
  const upgradeDetail = membershipPurchaseCopy("premium", "gold")
    .detail.replace(baseGold, policy.plans.gold.price.toLocaleString())
    .replace(`${baseDays}-day`, `${policy.period_days}-day`);

  const usageMeters = [
    { label: "New chats today", used: chatsUsed, limit: Math.max(1, chatsLimit) },
    ...(hintsLimit > 0 ? [{ label: "Hint unlocks", used: hintsUsed, limit: hintsLimit }] : []),
  ];

  const hero = (
    <section className={`coins-member-slab coins-tier-${tier}`} aria-label="Your membership">
      <MembershipTierIcon tier={tier} className="coins-member-watermark" />
      <div className="coins-member-top">
        <span className="coins-member-mark" aria-hidden="true">
          <MembershipTierIcon tier={tier} size={20} />
        </span>
        <div className="coins-member-id">
          <h2>{plan.name}</h2>
          <p>{tier === "free" ? "Free plan" : "Premium membership"}</p>
        </div>
        <span className="coins-member-active">{active ? "Active" : tier === "free" ? "Free" : "Active"}</span>
      </div>
      <div className="coins-member-stats">
        <div>
          <MessageCircle size={16} aria-hidden="true" />
          <strong>{state?.permanent_unlocks ?? 0}</strong>
          <span>Conversations<br />(Unlocked)</span>
        </div>
        <div>
          <KeyRound size={16} aria-hidden="true" />
          <strong>{hintsLimit > 0 ? `${hintsUsed} / ${hintsLimit}` : "—"}</strong>
          <span>Hint unlocks</span>
        </div>
        <div>
          <MessageCircle size={16} aria-hidden="true" />
          <strong>{chatsUsed} / {chatsLimit}</strong>
          <span>New chats today</span>
        </div>
      </div>
      <div className="coins-member-renew">
        <Calendar size={16} aria-hidden="true" />
        <div>
          <strong>
            {state?.subscription ? `Renews ${dateLabel(state.subscription.expires_at)}` : "No renewal scheduled"}
          </strong>
          <span>
            {state?.next_subscription
              ? `Renewal scheduled for ${dateLabel(state.next_subscription.starts_at)}`
              : state?.subscription
                ? "Renewal scheduled for the end of this period"
                : "Manage opens the plans"}
          </span>
        </div>
        <button type="button" onClick={onManage}>Manage</button>
      </div>
    </section>
  );

  const details = (
    <section className="coins-member-details" aria-label="Membership details">
      <div className="coins-shortcuts">
        <button type="button" className="coins-shortcut" onClick={() => document.getElementById("your-usage")?.scrollIntoView({ behavior: "smooth", block: "start" })}>
          <span className="coins-shortcut-icon" aria-hidden="true"><RefreshCw size={16} /></span>
          <span className="coins-shortcut-label">This cycle</span>
          <ChevronRight className="coins-shortcut-chevron" size={16} aria-hidden="true" />
        </button>
        <button type="button" className="coins-shortcut" onClick={onOpenVerification}>
          <span className="coins-shortcut-icon" aria-hidden="true"><ShieldCheck size={16} /></span>
          <span className="coins-shortcut-label">Verification</span>
          <ChevronRight className="coins-shortcut-chevron" size={16} aria-hidden="true" />
        </button>
      </div>

      <div id="your-usage" className="coins-usage-card">
        <div className="coins-usage-head">
          <span className="coins-usage-mark" aria-hidden="true" />
          <h2>Your Usage</h2>
        </div>
        <div className="coins-usage-list">
          {usageMeters.map((item) => (
            <div key={item.label} className="coins-usage-meter">
              <div className="coins-usage-row-top">
                <strong>{item.label}</strong>
                <span className="coins-usage-count">{item.label === "New chats today" ? chatsUsed : hintsUsed} / {item.label === "New chats today" ? chatsLimit : hintsLimit}</span>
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
        </div>
        {hintsLimit === 0 ? (
          <div className="coins-usage-inline">
            <span>Hint unlocks</span>
            <strong>{policy.hint_coin_cost} coins each</strong>
          </div>
        ) : null}
        <p className="coins-usage-foot">
          <RefreshCw size={14} aria-hidden="true" />
          <span>
            {usage
              ? `Refreshes ${dateLabel(usage.cycle_end)} · Unused allowances do not roll over`
              : "Unused allowances do not roll over"}
          </span>
        </p>
      </div>

      <details className="coins-reassurance" open={reassuranceOpen} onToggle={(event) => setReassuranceOpen(event.currentTarget.open)}>
        <summary>
          <span className="coins-reassurance-icon" aria-hidden="true"><LockKeyhole size={16} /></span>
          <span className="coins-reassurance-title">Nothing you’ve built gets left behind</span>
          <ChevronDown size={16} className="coins-reassurance-chevron" aria-hidden="true" />
        </summary>
        <div className="coins-reassurance-body">
          <p>Permanent chats stay unlocked. Posts, messages and friendships stay when a membership ends.</p>
          <p>{MANUAL_RENEWAL_COPY} {upgradeDetail} Verification always needs separate approval.</p>
          <button type="button" className="coins-reassurance-link" onClick={() => onExplorePlan()}>See plans</button>
        </div>
      </details>
    </section>
  );

  if (part === "hero") return hero;
  if (part === "details") return details;
  return (
    <>
      {hero}
      {details}
    </>
  );
}
