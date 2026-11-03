"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Crown, Diamond, User, Image as ImageIcon, LockKeyhole, MessageCircle, Mic, Phone, ShieldCheck, Sparkles, X } from "lucide-react";
import BottomNavigation from "@/components/BottomNavigation";
import Modal from "@/components/Modal";
import VerificationCenter from "@/components/membership/VerificationCenter";
import { useToast } from "@/components/ToastProvider";
import { purchaseMembership, useMembership } from "@/lib/membership";
import { MANUAL_RENEWAL_COPY, MEMBERSHIP_HEADLINE, MEMBERSHIP_TIERS, MEMBERSHIP_POLICY, membershipActionLabel, membershipPurchaseCopy, newRequestKey, planFor, type MembershipTier } from "@/shared/membership";
import "./membership.css";

const benefitRows = [
  { label: "Private chat unlocks", icon: MessageCircle, value: (tier: MembershipTier) => `${planFor(tier).chat_unlocks} / cycle` },
  { label: "Permanent unlocked chats", icon: LockKeyhole, value: () => "Always kept" },
  { label: "Sender hints", icon: Sparkles, value: (tier: MembershipTier) => tier === "free" ? "4 coins each" : `${planFor(tier).hints} included` },
  { label: "Text, voice notes & stickers", icon: Mic, value: () => "Free" },
  { label: "Chat photos", icon: ImageIcon, value: (tier: MembershipTier) => tier === "free" ? "10 coins each" : "Included" },
  { label: "Voice & video calls", icon: Phone, value: (tier: MembershipTier) => planFor(tier).calls ? "Included" : "With Premium" },
  { label: "Public feed photos", icon: ImageIcon, value: (tier: MembershipTier) => `${planFor(tier).feed_photos} / post` },
  { label: "Anonymous messaging", icon: MessageCircle, value: () => "Always included" },
  { label: "Verification opportunity", icon: BadgeCheck, value: (tier: MembershipTier) => tier === "gold" ? "Blue or White review" : tier === "premium" ? "Blue review" : "Not yet eligible" },
];

function planActionLabel(current: MembershipTier, target: "premium" | "gold", scheduled: boolean) {
  const existing = membershipActionLabel(current, target, scheduled);
  if (current === target) return scheduled ? existing : "Renew";
  if (current === "gold" && target === "premium") return existing;
  return target === "premium" ? "Get Premium" : "Get Gold";
}
function dateLabel(value?: string | null) {
  return value ? new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";
}

export default function MembershipPage() {
  const { state, loading, error, refresh } = useMembership();
  const { showToast } = useToast();
  const [selected, setSelected] = useState<"premium" | "gold" | null>(null);
  const [chosenPlan, setChosenPlan] = useState<MembershipTier | null>(null);
  const activePlan = chosenPlan ?? (state?.tier === "gold" ? "gold" : "premium");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [membershipView, setMembershipView] = useState<"cycle" | "verification">("cycle");
  const [busy, setBusy] = useState(false);
  const [purchaseError, setPurchaseError] = useState<string | null>(null);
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
    if (result.success) {
      setSelected(null); request.current = { tier: "", key: "" };
      showToast(result.replayed ? "Your membership purchase was already confirmed." : "Your membership is confirmed. Connect more, your way.");
      await refresh();
    } else setPurchaseError(result.error ?? "Please try again.");
  };
  const usage = state?.usage;
  return <main className="membership-page">
    <div className={`membership-shell tier-${activePlan}`}>
      <header className="membership-top"><Link href="/dashboard" className="membership-brand"><span className="membership-brand-mark"><MessageCircle size={20} /></span>Whisper</Link><Link href="/coins" className="membership-wallet-link">My coins <strong>{state?.balance.toLocaleString() ?? "—"}</strong></Link></header>
      <section className="membership-hero"><h1>{MEMBERSHIP_HEADLINE.split(". ")[0]}.<br /><span>{MEMBERSHIP_HEADLINE.split(". ")[2]}</span></h1><p>Make room for more conversations, more discoveries and more ways to be yourself. Your identity stays yours.</p></section>
      {error && <div className="membership-notice" role="alert"><span>{error}</span><button className="membership-secondary" onClick={() => void refresh()}>Retry</button></div>}
      <div className="membership-layout">
        <section className="membership-plan-area" aria-label="Membership plans">
          <div className="tier-switch" role="tablist" aria-label="Choose a membership plan" onKeyDown={e => { const i = MEMBERSHIP_TIERS.indexOf(activePlan); const next = e.key === "ArrowRight" ? (i + 1) % 3 : e.key === "ArrowLeft" ? (i + 2) % 3 : e.key === "Home" ? 0 : e.key === "End" ? 2 : -1; if (next >= 0) { e.preventDefault(); const t = MEMBERSHIP_TIERS[next]; setChosenPlan(t); document.getElementById(`plan-tab-${t}`)?.focus(); } }}>
            <span className="tier-switch-highlight" style={{ transform: `translateX(${MEMBERSHIP_TIERS.indexOf(activePlan) * 100}%)` }} />
            {MEMBERSHIP_TIERS.map(t => { const Icon = t === "free" ? User : t === "premium" ? Diamond : Crown; return <button id={`plan-tab-${t}`} key={t} role="tab" aria-selected={activePlan === t} aria-controls={`plan-panel-${t}`} tabIndex={activePlan === t ? 0 : -1} onClick={() => { setChosenPlan(t); requestAnimationFrame(() => document.getElementById(`plan-panel-${t}`)?.scrollIntoView({block:"nearest", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"})); }}><Icon size={16} /><span>{t[0].toUpperCase() + t.slice(1)}</span></button>; })}
          </div>
          <div className="membership-plans">{MEMBERSHIP_TIERS.map(planTier => {
            const plan = (state?.policy ?? MEMBERSHIP_POLICY).plans[planTier]; const current = tier === planTier; const more = Boolean(expanded[planTier]);
            const rows = [
              { label: "Chat unlocks", value: `${plan.chat_unlocks} / cycle`, icon: MessageCircle },
              { label: "Hint unlocks", value: plan.hints ? `${plan.hints} included` : `${(state?.policy ?? MEMBERSHIP_POLICY).hint_coin_cost} coins each`, icon: Sparkles },
              { label: "Public feed photos", value: `${plan.feed_photos} / post`, icon: ImageIcon },
              { label: "Voice & video calls", value: plan.calls ? "Included" : "With Premium", icon: Phone },
              ...benefitRows.filter(r => ["Permanent unlocked chats", "Text, voice notes & stickers", "Chat photos", "Anonymous messaging", "Verification opportunity"].includes(r.label))
            ];
            return <article id={`plan-panel-${planTier}`} role="tabpanel" aria-labelledby={`plan-tab-${planTier}`} key={planTier} className={`membership-plan membership-card tier-${planTier} ${activePlan === planTier ? "is-selected" : ""}`}>
              <div className="plan-heading"><span className="membership-plan-icon">{planTier === "gold" ? <Crown size={23} /> : planTier === "premium" ? <Diamond size={23} /> : <User size={23} />}</span><div><h3>{plan.name}</h3><p className="membership-plan-promise">{planTier === "free" ? "A private place to start connecting." : planTier === "premium" ? "More conversations. More discovery." : "Our fullest way to connect and share."}</p></div>{current ? <span className="membership-pill">Current plan</span> : planTier === "premium" ? <span className="membership-pill">Popular</span> : null}</div>
              <div className="membership-plan-price"><strong>{plan.price === 0 ? "Free" : plan.price.toLocaleString()}</strong>{plan.price !== 0 && <span>coins / {(state?.policy ?? MEMBERSHIP_POLICY).period_days} days</span>}</div>
              <ul className="membership-benefits">{rows.slice(0, 4).map(row => <li key={row.label}><span className="benefit-icon"><row.icon size={16} /></span><span className="benefit-label">{row.label}</span><strong>{typeof row.value === "function" ? row.value(planTier) : row.value}</strong></li>)}</ul>
              <div id={`extra-features-${planTier}`} className={`extra-features ${more ? "is-open" : ""}`} aria-hidden={!more}><div><ul className="membership-benefits">{rows.slice(4).map(row => <li key={row.label}><span className="benefit-icon"><row.icon size={16} /></span><span className="benefit-label">{row.label}</span><strong>{typeof row.value === "function" ? row.label === "Chat photos" && planTier === "free" ? `${(state?.policy ?? MEMBERSHIP_POLICY).chat_photo_coin_cost} coins each` : row.value(planTier) : row.value}</strong></li>)}</ul></div></div>
              <button className="membership-secondary feature-toggle" aria-expanded={more} aria-controls={`extra-features-${planTier}`} onClick={() => setExpanded(prev => ({...prev, [planTier]: !more}))}>{more ? "Fewer features" : "All features"}</button>
              {planTier === "free" ? <Link href="/public-feed" className="membership-secondary">Keep connecting</Link> : <button className="membership-primary" disabled={loading || !state || (tier === "gold" && planTier === "premium") || (current && Boolean(state?.next_subscription))} onClick={() => openPurchase(planTier)}>{planActionLabel(tier, planTier, Boolean(state?.next_subscription))}</button>}
            </article>;
          })}</div><p className="membership-fine">Gold replaces Premium allowances; benefits never stack. Every tier keeps fair-use, moderation and upload safety limits. Verification always requires a separate approval.</p>
        </section>
        <aside className="membership-aside">
          <section className="membership-card membership-summary"><div className="summary-heading"><div><h2>Your membership</h2><strong>{(state?.policy ?? MEMBERSHIP_POLICY).plans[tier].name}</strong></div>{state?.subscription && <span className="membership-pill">Renews {dateLabel(state.subscription.expires_at)}</span>}</div>
            {state?.next_subscription && <p className="membership-fine">Renewal scheduled for {dateLabel(state.next_subscription.starts_at)}</p>}
            {state && <p className="membership-fine">{state.permanent_unlocks} conversations permanently unlocked</p>}
            <div className="summary-switch" role="group" aria-label="Membership information"><button aria-pressed={membershipView === "cycle"} onClick={() => setMembershipView("cycle")}>This cycle</button><button aria-pressed={membershipView === "verification"} onClick={() => setMembershipView("verification")}>Verification</button></div>
            {membershipView === "cycle" ? <div className="summary-usage">{usage && [{ label: "Chat unlocks", used: usage.chat_unlocks, limit: usage.chat_limit }, { label: "Hint unlocks", used: usage.hints, limit: usage.hint_limit }].filter(item => item.limit > 0).map(item => <div key={item.label}><div className="verification-progress-copy"><strong>{item.label}</strong><span>{item.used} / {item.limit}</span></div><div className="membership-progress" role="progressbar" aria-label={item.label} aria-valuenow={Math.min(item.used,item.limit)} aria-valuemin={0} aria-valuemax={item.limit}><span style={{width:`${Math.min(100, item.used / item.limit * 100)}%`}} /></div></div>)}{usage && <p className="membership-fine">Refreshes {dateLabel(usage.cycle_end)} · unused allowances do not roll over</p>}</div> : <VerificationCenter compact onMembershipNeeded={badge => { const target = badge === "white" ? "gold" : "premium"; setChosenPlan(target); document.getElementById(`plan-tab-${target}`)?.focus(); }} />}
          </section>
          <details className="membership-card reassurance"><summary>Nothing you’ve built gets left behind</summary><p>Once unlocked, a chat never relocks after a message, restart, device switch or membership expiry.</p><p>Posts, messages, friendships, voice notes and free stickers remain intact when a membership ends.</p><p>{MANUAL_RENEWAL_COPY} An early same-tier renewal starts after your current period.</p><details><summary>How upgrades and verification work</summary><p>{membershipPurchaseCopy("premium", "gold").detail.replace("2,000", (state?.policy ?? MEMBERSHIP_POLICY).plans.gold.price.toLocaleString()).replace("30-day", `${(state?.policy ?? MEMBERSHIP_POLICY).period_days}-day`)} Verification always needs separate approval. Existing paid badges retain their original expiry.</p></details></details>
          <div className="membership-card coin-strip"><div><strong>Need coins?</strong><p>Visit the Whisper Coins store.</p></div><Link href="/coins" className="membership-secondary">Buy coins</Link></div>
        </aside>
      </div>
      <footer className="membership-footer"><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/coins">Whisper Coins</Link></footer>
    </div>
    <Modal open={Boolean(selected)} onClose={() => { if (!busy) setSelected(null); }} title={selected ? membershipPurchaseCopy(tier, selected).title : "Confirm membership"} description="One manual purchase. No automatic renewal." size="md">
      {selected && <div className="membership-confirm"><div className="membership-confirm-price"><strong>{(state?.policy ?? MEMBERSHIP_POLICY).plans[selected].price.toLocaleString()}</strong><span>Whisper Coins · {(state?.policy ?? MEMBERSHIP_POLICY).period_days} days</span></div><p>{membershipPurchaseCopy(tier, selected).detail.replace("2,000", (state?.policy ?? MEMBERSHIP_POLICY).plans.gold.price.toLocaleString()).replaceAll("30-day", `${(state?.policy ?? MEMBERSHIP_POLICY).period_days}-day`).replaceAll("30 days", `${(state?.policy ?? MEMBERSHIP_POLICY).period_days} days`)}</p><div className="membership-notice"><ShieldCheck size={18} /><span>Your existing chats, messages and posts stay intact. Verification is not included automatically.</span></div><p className="membership-fine">Available balance: {state?.balance.toLocaleString() ?? "—"} coins. The server confirms your balance and price before any deduction.</p>{purchaseError && <p className="membership-error" role="alert">{purchaseError}</p>}{purchaseError?.includes("coins") && <Link className="membership-text-link" href="/coins">Open the coin store <ArrowRight size={14} /></Link>}<div className="membership-confirm-actions"><button className="membership-secondary" disabled={busy} onClick={() => setSelected(null)}><X size={15} /> Not now</button><button className="membership-primary" disabled={busy} onClick={() => void confirm()}>{busy ? "Confirming…" : "Confirm manual purchase"}</button></div></div>}
    </Modal>
    <BottomNavigation />
  </main>;
}
