"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowDown,
  BadgeCheck,
  Camera,
  ChevronDown,
  Crown,
  Diamond,
  Image as ImageIcon,
  LockKeyhole,
  MessageCircle,
  MessageSquare,
  Mic,
  Phone,
  ShieldCheck,
  Sparkles,
  User,
  X,
} from "lucide-react";
import Modal from "@/components/Modal";
import { purchaseMembership } from "@/lib/membership";
import {
  MEMBERSHIP_HEADLINE,
  MEMBERSHIP_POLICY,
  MEMBERSHIP_TIERS,
  MESSAGE_PRIVACY_CARD_COPY,
  isPaidTier,
  membershipActionLabel,
  membershipPurchaseCopy,
  newRequestKey,
  type MembershipState,
  type MembershipTier,
} from "@/shared/membership";

function planActionLabel(current: MembershipTier, target: "premium" | "gold", scheduled: boolean) {
  const existing = membershipActionLabel(current, target, scheduled);
  if (current === target) return scheduled ? existing : "Renew";
  if (current === "gold" && target === "premium") return existing;
  return target === "premium" ? "Get Premium" : "Get Gold";
}

function formatPurchaseDetail(detail: string, goldPrice: number, periodDays: number) {
  const baseGold = MEMBERSHIP_POLICY.plans.gold.price.toLocaleString();
  const baseDays = MEMBERSHIP_POLICY.period_days;
  return detail
    .replace(baseGold, goldPrice.toLocaleString())
    .replaceAll(`${baseDays}-day`, `${periodDays}-day`)
    .replaceAll(`${baseDays} days`, `${periodDays} days`);
}

export default function CoinMembershipPlans({
  state,
  loading,
  error,
  activePlan,
  onSelectPlan,
  balance,
  onRetry,
  onPurchased,
  onTopUpNeeded,
  onToast,
}: {
  state: MembershipState | null;
  loading: boolean;
  error: string | null;
  activePlan: MembershipTier;
  onSelectPlan: (tier: MembershipTier) => void;
  balance: number;
  onRetry: () => void;
  onPurchased: () => Promise<void>;
  onTopUpNeeded: () => void;
  onToast: (message: string) => void;
}) {
  const [selected, setSelected] = useState<"premium" | "gold" | null>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
  const request = useRef({ tier: "", key: "" });

  const policy = state?.policy ?? MEMBERSHIP_POLICY;
  const tier = state?.tier ?? "free";
  const periodDays = policy.period_days;

  const openPurchase = (target: "premium" | "gold") => {
    if (request.current.tier !== target || !request.current.key) {
      request.current = { tier: target, key: newRequestKey() };
    }
    setSelected(target);
    setPurchaseError(null);
  };

  const confirm = async () => {
    if (!selected || busy) return;
    setBusy(true);
    setPurchaseError(null);
    const result = await purchaseMembership(selected, request.current.key);
    setBusy(false);
    if (result.success) {
      setSelected(null);
      request.current = { tier: "", key: "" };
      onToast(
        result.replayed
          ? "Your membership purchase was already confirmed."
          : "Your membership is confirmed. Connect more, your way."
      );
      await onPurchased();
    } else {
      setPurchaseError(result.error ?? "Please try again.");
    }
  };

  return (
    <section
      id="membership-plans"
      className={`coins-membership-plans coins-tier-${activePlan}`}
      aria-label="Membership Plans"
    >
      <div className="coins-section-heading">
        <h2>Membership Plans</h2>
        <span>{periodDays} days · manual renewal</span>
      </div>
      <p className="coins-section-hint">{MEMBERSHIP_HEADLINE}</p>

      {!loading && error ? (
        <div className="coins-membership-alert" role="alert">
          <span>{error}</span>
          <button type="button" className="coins-membership-retry" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : null}

      <div
        className="coins-tier-switch"
        role="tablist"
        aria-label="Choose a membership plan"
        onKeyDown={(e) => {
          const i = MEMBERSHIP_TIERS.indexOf(activePlan);
          const next =
            e.key === "ArrowRight"
              ? (i + 1) % 3
              : e.key === "ArrowLeft"
                ? (i + 2) % 3
                : e.key === "Home"
                  ? 0
                  : e.key === "End"
                    ? 2
                    : -1;
          if (next >= 0) {
            e.preventDefault();
            const target = MEMBERSHIP_TIERS[next];
            onSelectPlan(target);
            document.getElementById(`plan-tab-${target}`)?.focus();
          }
        }}
      >
        <span
          className="coins-tier-switch-thumb"
          style={{ transform: `translateX(${MEMBERSHIP_TIERS.indexOf(activePlan) * 100}%)` }}
          aria-hidden="true"
        />
        {MEMBERSHIP_TIERS.map((t) => {
          const TabIcon = t === "free" ? User : t === "premium" ? Diamond : Crown;
          return (
            <button
              id={`plan-tab-${t}`}
              key={t}
              type="button"
              role="tab"
              className="coins-tier-tab"
              aria-selected={activePlan === t}
              aria-controls={`plan-panel-${t}`}
              tabIndex={activePlan === t ? 0 : -1}
              onClick={() => onSelectPlan(t)}
            >
              <TabIcon size={15} aria-hidden="true" />
              <span>{t[0].toUpperCase() + t.slice(1)}</span>
            </button>
          );
        })}
      </div>

      <div className="coins-plans-grid">
        {MEMBERSHIP_TIERS.map((planTier) => {
          const plan = policy.plans[planTier];
          const current = tier === planTier;
          const more = Boolean(expanded[planTier]);
          const PlanIcon = planTier === "gold" ? Crown : planTier === "premium" ? Diamond : User;

          const primaryRows = [
            { label: "New chats", value: `${plan.chat_unlocks} / day`, Icon: MessageCircle },
            {
              label: "Hint unlocks",
              value: plan.hints ? `${plan.hints} included` : `${policy.hint_coin_cost} coins each`,
              Icon: Sparkles,
            },
            { label: "Public feed photos", value: `${plan.feed_photos} / post`, Icon: ImageIcon },
            { label: "Voice & video calls", value: plan.calls ? "Included" : "With Premium", Icon: Phone },
          ];

          const extraRows = [
            { label: "Permanent unlocked chats", value: "Always kept", Icon: LockKeyhole },
            { label: "Text, voice notes & stickers", value: "Free", Icon: Mic },
            {
              label: "Chat photos",
              value: planTier === "free" ? `${policy.chat_photo_coin_cost} coins each` : "Included",
              Icon: Camera,
            },
            { label: "Anonymous messaging", value: "Always included", Icon: MessageSquare },
            {
              label: "Verification opportunity",
              value:
                planTier === "gold"
                  ? "Blue or White review"
                  : planTier === "premium"
                    ? "Blue review"
                    : "Not yet eligible",
              Icon: BadgeCheck,
            },
          ];

          const disabled =
            loading ||
            !state ||
            (tier === "gold" && planTier === "premium") ||
            (current && Boolean(state?.next_subscription));

          return (
            <article
              id={`plan-panel-${planTier}`}
              role="tabpanel"
              aria-labelledby={`plan-tab-${planTier}`}
              key={`${planTier}-${activePlan === planTier ? "active" : "idle"}`}
              className={`coins-plan-card coins-tier-${planTier}${activePlan === planTier ? " is-selected" : ""}`}
              onClick={() => {
                if (activePlan !== planTier) onSelectPlan(planTier);
              }}
            >
              <div className="coins-plan-head">
                <span className="coins-plan-badge-icon" aria-hidden="true">
                  <PlanIcon size={20} />
                </span>
                <div className="coins-plan-title-wrap">
                  <h3>{plan.name}</h3>
                  <p>
                    {planTier === "free"
                      ? "A private place to start connecting."
                      : planTier === "premium"
                        ? "More conversations. More discovery."
                        : "Our fullest way to connect and share."}
                  </p>
                </div>
                {current ? (
                  <span className="coins-plan-pill">Current plan</span>
                ) : planTier === "premium" ? (
                  <span className="coins-plan-pill">Popular</span>
                ) : null}
              </div>

              {/* The plate under the head: the plan's own price (or "Free") at
                  display size, with the same {periodDays}-day window the section
                  heading and the purchase sheet state — read from the live
                  policy, never typed here. No extra label is added around it:
                  the figure is the point of the row. */}
              <div className="coins-plan-price">
                <strong>{plan.price === 0 ? "Free" : plan.price.toLocaleString()}</strong>
                {plan.price !== 0 ? <span>coins / {periodDays} days</span> : null}
              </div>

              <ul className="coins-plan-features">
                {primaryRows.map((row) => (
                  <li key={row.label} className="coins-plan-feature">
                    <span className="coins-plan-feature-icon" aria-hidden="true">
                      <row.Icon size={16} />
                    </span>
                    <span className="coins-plan-feature-label">{row.label}</span>
                    <strong className="coins-plan-feature-value">{row.value}</strong>
                  </li>
                ))}
                {isPaidTier(planTier) && (
                  <li className="coins-plan-feature">
                    <span className="coins-plan-feature-icon" aria-hidden="true">
                      <LockKeyhole size={16} />
                    </span>
                    <div className="coins-plan-feature-label coins-plan-feature-copy">
                      <strong>{MESSAGE_PRIVACY_CARD_COPY.name}</strong>
                      <span>{MESSAGE_PRIVACY_CARD_COPY.description}</span>
                      <span>{MESSAGE_PRIVACY_CARD_COPY.requirement}</span>
                    </div>
                  </li>
                )}
              </ul>

              <div
                id={`extra-features-${planTier}`}
                className={`coins-plan-extra${more ? " is-open" : ""}`}
                aria-hidden={!more}
              >
                <div>
                  <ul className="coins-plan-features">
                    {extraRows.map((row) => (
                      <li key={row.label} className="coins-plan-feature">
                        <span className="coins-plan-feature-icon" aria-hidden="true">
                          <row.Icon size={16} />
                        </span>
                        <span className="coins-plan-feature-label">{row.label}</span>
                        <strong className="coins-plan-feature-value">{row.value}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              <div className="coins-plan-actions">
                <button
                  type="button"
                  className="coins-plan-toggle"
                  aria-expanded={more}
                  aria-controls={`extra-features-${planTier}`}
                  onClick={() => setExpanded((prev) => ({ ...prev, [planTier]: !more }))}
                >
                  <span>{more ? "Fewer features" : "All features"}</span>
                  <ChevronDown size={15} aria-hidden="true" />
                </button>

                {planTier === "free" ? (
                  <Link href="/public-feed" className="coins-plan-cta coins-plan-cta--secondary">
                    Keep connecting
                  </Link>
                ) : (
                  <button
                    type="button"
                    className="coins-plan-cta"
                    disabled={disabled}
                    onClick={() => openPurchase(planTier)}
                  >
                    {planActionLabel(tier, planTier, Boolean(state?.next_subscription))}
                  </button>
                )}
              </div>
            </article>
          );
        })}
      </div>

      <p className="coins-plan-footnote">
        Gold replaces Premium allowances; benefits never stack. Hint unlocks reveal coarse metadata, not an identity. Every tier keeps fair-use, moderation and upload safety limits. Verification always requires a separate approval.
      </p>

      <Modal
        open={Boolean(selected)}
        onClose={() => {
          if (!busy) setSelected(null);
        }}
        title={selected ? membershipPurchaseCopy(tier, selected).title : "Confirm membership"}
        description="One manual purchase. No automatic renewal."
        size="md"
      >
        {selected ? (
          <div className="coins-membership-confirm">
            <div className="coins-membership-confirm-price">
              <strong>{policy.plans[selected].price.toLocaleString()}</strong>
              <span>Whisper Coins · {periodDays} days</span>
            </div>
            <p className="coins-membership-confirm-copy">
              {formatPurchaseDetail(
                membershipPurchaseCopy(tier, selected).detail,
                policy.plans.gold.price,
                periodDays
              )}
            </p>
            <div className="coins-membership-confirm-notice">
              <ShieldCheck size={17} aria-hidden="true" />
              <span>Your existing chats, messages and posts stay intact. Verification is not included automatically.</span>
            </div>
            <p className="coins-membership-confirm-fine">
              Available balance: {(state?.balance ?? balance).toLocaleString()} coins. The server confirms your balance and price before any deduction.
            </p>
            {purchaseError ? (
              <p className="coins-membership-confirm-error" role="alert">
                {purchaseError}
              </p>
            ) : null}
            {purchaseError?.includes("coins") ? (
              <button
                type="button"
                className="coins-membership-confirm-topup"
                onClick={() => {
                  setSelected(null);
                  onTopUpNeeded();
                }}
              >
                <span>Top up Whisper Coins</span>
                <ArrowDown size={14} aria-hidden="true" />
              </button>
            ) : null}
            <div className="coins-membership-confirm-actions">
              <button
                type="button"
                className="coins-membership-confirm-cancel"
                disabled={busy}
                onClick={() => setSelected(null)}
              >
                <X size={15} aria-hidden="true" />
                <span>Not now</span>
              </button>
              <button
                type="button"
                className="coins-membership-confirm-submit"
                disabled={busy}
                onClick={() => void confirm()}
              >
                {busy ? "Confirming…" : "Confirm manual purchase"}
              </button>
            </div>
          </div>
        ) : null}
      </Modal>
    </section>
  );
}
