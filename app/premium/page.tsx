"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Check, ChevronRight, Crown, Image as ImageIcon, LockKeyhole, MessageCircle, Mic, Phone, RefreshCw, ShieldCheck, Sparkles, Sticker, X } from "lucide-react";
import BottomNavigation from "@/components/BottomNavigation";
import Modal from "@/components/Modal";
import VerificationCenter from "@/components/membership/VerificationCenter";
import { useToast } from "@/components/ToastProvider";
import { purchaseMembership, useMembership } from "@/lib/membership";
import { MANUAL_RENEWAL_COPY, MEMBERSHIP_HEADLINE, MEMBERSHIP_TIERS, membershipActionLabel, membershipPurchaseCopy, newRequestKey, planFor, remainingAllowance, type MembershipTier } from "@/shared/membership";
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

function dateLabel(value?: string | null) {
  return value ? new Date(value).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "—";
}

export default function MembershipPage() {
  const { state, loading, error, refresh } = useMembership();
  const { showToast } = useToast();
  const [selected, setSelected] = useState<"premium" | "gold" | null>(null);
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
    <div className="membership-shell">
      <header className="membership-top"><Link href="/dashboard" className="membership-brand"><span className="membership-brand-mark"><MessageCircle size={20} /></span>Whisper</Link><Link href="/coins" className="membership-wallet-link">Coin store <ChevronRight size={15} /></Link></header>
      <section className="membership-hero">
        <span className="membership-eyebrow"><Sparkles size={15} /> More connection. The same privacy.</span>
        <h1>{MEMBERSHIP_HEADLINE}</h1>
        <p>Make room for more conversations, more discoveries and more ways to be yourself. Your identity stays yours.</p>
        <div className="membership-trust"><span><ShieldCheck size={16} /> Anonymous by design</span><span><RefreshCw size={16} /> Manual renewal only</span><span><LockKeyhole size={16} /> Unlocked chats stay unlocked</span></div>
      </section>
      {error && <div className="membership-notice" role="alert"><span>{error}</span><button className="membership-secondary" onClick={() => void refresh()}>Retry</button></div>}
      {state && <section className="membership-status membership-card" aria-label="Current membership">
        <div><span className="membership-eyebrow">Your membership</span><h2>{planFor(tier).name}</h2><p>{state.subscription ? `${state.subscription.status === "active" ? "Active" : "Period"} · ${dateLabel(state.subscription.starts_at)} – ${dateLabel(state.subscription.expires_at)}` : "Free forever. Upgrade only when you want more room to connect."}</p></div>
        <div className="membership-status-side">{state.next_subscription ? <span className="membership-pill"><Check size={14} /> Renewal scheduled for {dateLabel(state.next_subscription.starts_at)}</span> : state.subscription ? <button className="membership-secondary" onClick={() => openPurchase(state.subscription!.tier)}>Renew manually</button> : <span className="membership-pill">No automatic deductions</span>}<small>{state.permanent_unlocks} conversations permanently unlocked</small></div>
      </section>}
      <section aria-labelledby="plans-heading">
        <div className="membership-section-heading"><div><span className="membership-eyebrow">Find your kind of more</span><h2 id="plans-heading">Benefits first. Coins second.</h2></div><span className="membership-period">30-day membership cycles</span></div>
        <div className="membership-plans">{MEMBERSHIP_TIERS.map(planTier => {
          const plan = planFor(planTier); const current = tier === planTier;
          return <article key={planTier} className={`membership-plan membership-card ${planTier === "gold" ? "is-gold" : planTier === "premium" ? "is-premium" : ""}`}>
            <div className="membership-plan-top"><span className="membership-plan-icon">{planTier === "gold" ? <Crown size={23} /> : planTier === "premium" ? <Sparkles size={23} /> : <MessageCircle size={23} />}</span>{current ? <span className="membership-pill">Current plan</span> : planTier === "gold" ? <span className="membership-pill">Room for everything</span> : null}</div>
            <h3>{plan.name}</h3><p className="membership-plan-promise">{planTier === "free" ? "A private place to start connecting." : planTier === "premium" ? "More conversations. More discovery." : "Our fullest way to connect and share."}</p>
            <ul className="membership-benefits">{benefitRows.slice(0, 7).map(row => <li key={row.label}><row.icon size={16} /><span>{row.label}<strong>{row.value(planTier)}</strong></span></li>)}</ul>
            <div className="membership-plan-price">{plan.price === 0 ? <strong>Free</strong> : <><strong>{plan.price.toLocaleString()}</strong><span>coins / 30 days</span></>}</div>
            {planTier === "free" ? <Link href="/public-feed" className="membership-secondary">Keep connecting <ArrowRight size={15} /></Link>
              : <button className={planTier === "gold" ? "membership-primary" : "membership-secondary"} disabled={loading || !state || (tier === "gold" && planTier === "premium") || (current && Boolean(state?.next_subscription))} onClick={() => openPurchase(planTier)}>{membershipActionLabel(tier, planTier, Boolean(state?.next_subscription))}</button>}
          </article>;
        })}</div>
        <p className="membership-fine membership-center-copy">Gold replaces Premium allowances; benefits never stack. Every tier keeps fair-use, moderation and upload safety limits. Verification always requires a separate approval.</p>
      </section>
      {usage && <section className="membership-card membership-usage" aria-labelledby="usage-heading"><div className="membership-section-heading"><div><span className="membership-eyebrow">This cycle</span><h2 id="usage-heading">Your room to connect</h2></div><span className="membership-period">Refreshes {dateLabel(usage.cycle_end)}</span></div>
        <div className="membership-usage-grid">{[{ label: "Private chat unlocks", used: usage.chat_unlocks, limit: usage.chat_limit }, { label: "Included hints", used: usage.hints, limit: usage.hint_limit }].map(item => <div key={item.label}><div className="verification-progress-copy"><strong>{item.label}</strong><span>{item.limit ? `${remainingAllowance(item.used, item.limit)} left` : "4 coins per hint"}</span></div><div className="membership-progress" role="progressbar" aria-label={item.label} aria-valuenow={item.used} aria-valuemin={0} aria-valuemax={Math.max(1, item.limit)}><span style={{ width: `${item.limit ? Math.min(100, item.used / item.limit * 100) : 0}%` }} /></div><small>{item.used} of {item.limit} used · unused allowances do not roll over</small></div>)}</div>
      </section>}
      <VerificationCenter onMembershipNeeded={() => { document.getElementById("plans-heading")?.scrollIntoView({ behavior: "smooth" }); }} />
      <section className="membership-card membership-details"><h2>Nothing you’ve built gets left behind.</h2><div className="membership-detail-grid"><div><LockKeyhole size={20} /><h3>Permanent conversations</h3><p>Once unlocked, a chat never relocks after a message, restart, device switch or membership expiry.</p></div><div><Sticker size={20} /><h3>Your social life stays</h3><p>Posts, messages, friendships, voice notes and free stickers remain intact when a membership ends.</p></div><div><RefreshCw size={20} /><h3>You choose renewal</h3><p>{MANUAL_RENEWAL_COPY} An early same-tier renewal starts after your current period.</p></div></div><details><summary>How upgrades and verification work</summary><p>Premium to Gold costs the full 2,000 coins and starts a fresh 30-day period immediately, with no prorated credit. Blue requires Premium or Gold and 7 qualifying activity days; White requires Gold and 30. Both need integrity checks and administrator approval. Existing paid badges retain their original expiry.</p></details></section>
      <footer className="membership-footer"><span>Whisper · Connection without exposure</span><Link href="/terms">Terms</Link><Link href="/privacy">Privacy</Link><Link href="/coins">Whisper Coins</Link></footer>
    </div>
    <Modal open={Boolean(selected)} onClose={() => { if (!busy) setSelected(null); }} title={selected ? membershipPurchaseCopy(tier, selected).title : "Confirm membership"} description="One manual purchase. No automatic renewal." size="md">
      {selected && <div className="membership-confirm"><div className="membership-confirm-price"><strong>{membershipPurchaseCopy(tier, selected).price.toLocaleString()}</strong><span>Whisper Coins · 30 days</span></div><p>{membershipPurchaseCopy(tier, selected).detail}</p><div className="membership-notice"><ShieldCheck size={18} /><span>Your existing chats, messages and posts stay intact. Verification is not included automatically.</span></div><p className="membership-fine">Available balance: {state?.balance.toLocaleString() ?? "—"} coins. The server confirms your balance and price before any deduction.</p>{purchaseError && <p className="membership-error" role="alert">{purchaseError}</p>}{purchaseError?.includes("coins") && <Link className="membership-text-link" href="/coins">Open the coin store <ArrowRight size={14} /></Link>}<div className="membership-confirm-actions"><button className="membership-secondary" disabled={busy} onClick={() => setSelected(null)}><X size={15} /> Not now</button><button className="membership-primary" disabled={busy} onClick={() => void confirm()}>{busy ? "Confirming…" : "Confirm manual purchase"}</button></div></div>}
    </Modal>
    <BottomNavigation />
  </main>;
}
