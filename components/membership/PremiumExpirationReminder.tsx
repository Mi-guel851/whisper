"use client";
import { AnimatePresence } from "framer-motion";


import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { ArrowRight, Coins, Diamond, Crown } from "lucide-react";
import Modal from "@/components/Modal";
import { useMembership } from "@/lib/membership";
import { getCachedSession, onSessionChange } from "@/lib/supabase/session";
import { whenIntroSettled } from "@/lib/introPrompts";
import { assistantHiddenOn } from "@/lib/ai/pageContext";
import { isBlockingIntroOpen, subscribePromptState } from "@/lib/promptBus";
import { isAnnouncementPresent, subscribeAnnouncementPresence } from "@/lib/announcementPresence";
import { invalidateVerifiedUser } from "@/lib/useVerifiedUsers";
import { PREMIUM_REMINDER_WINDOW_MS, premiumExpiryReminder, premiumReminderDismissalKey } from "@/shared/membership";
import "./premium-reminder.css";

/** Optional, non-blocking, once per dismissed subscription cycle on this device.
 * All dates/prices/balances come from the existing membership RPC. This never
 * purchases, renews, deducts coins, or changes verification state. */
export default function PremiumExpirationReminder() {
  const pathname = usePathname();
  const router = useRouter();
  const { state, refresh } = useMembership();
  const [userId, setUserId] = useState<string | null>(null);
  const [introDone, setIntroDone] = useState(false);
  const introBlocked = useSyncExternalStore(subscribePromptState, isBlockingIntroOpen, () => true);
  const [announcementPresent, setAnnouncementPresent] = useState(isAnnouncementPresent);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const previousMembership = useRef("");
  const reminder = premiumExpiryReminder(state);
  const dismissalKey = userId && reminder ? premiumReminderDismissalKey(userId, reminder.subscriptionId) : null;

  useEffect(() => {
    let active = true;
    void getCachedSession().then(session => { if (active) setUserId(session?.user.id ?? null); });
    const unsubscribe = onSessionChange(session => setUserId(session?.user.id ?? null));
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => whenIntroSettled(() => queueMicrotask(() => setIntroDone(true))), []);
  useEffect(() => subscribeAnnouncementPresence(() => setAnnouncementPresent(isAnnouncementPresent())), []);
  useEffect(() => {
    if (!dismissalKey) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try { setDismissedKey(localStorage.getItem(dismissalKey) ? dismissalKey : null); }
      catch { setDismissedKey(null); }
      setLoadedKey(dismissalKey);
    });
    return () => { active = false; };
  }, [dismissalKey]);

  const subscriptionId = state?.subscription?.id;
  const subscriptionStatus = state?.subscription?.status;
  useEffect(() => {
    const signature = `${userId ?? ""}:${subscriptionId ?? ""}:${subscriptionStatus ?? ""}`;
    if (userId && previousMembership.current && previousMembership.current !== signature) invalidateVerifiedUser(userId);
    previousMembership.current = signature;
  }, [userId, subscriptionId, subscriptionStatus]);

  const expiresAt = state?.subscription?.expires_at;
  const serverTime = state?.server_time;
  useEffect(() => {
    if (!expiresAt || !serverTime || !state?.subscription || state.subscription.status !== "active") return;
    const remaining = Date.parse(expiresAt) - Date.parse(serverTime);
    if (!Number.isFinite(remaining) || remaining <= 0) return;
    // Wake at the two-day boundary and at expiry, not on a polling loop. A long
    // sleep is capped for browser timer limits; refresh then reschedules it.
    const delay = Math.min(2_147_483_647, Math.max(1, remaining > PREMIUM_REMINDER_WINDOW_MS ? remaining - PREMIUM_REMINDER_WINDOW_MS : remaining));
    const timer = setTimeout(() => { void refresh(); }, delay);
    return () => clearTimeout(timer);
  }, [expiresAt, serverTime, state?.subscription, refresh]);

  const hiddenRoute = assistantHiddenOn(pathname) || pathname.startsWith("/admin") || pathname === "/banned" || pathname === "/change-password";
  if (!reminder || !dismissalKey || loadedKey !== dismissalKey || dismissedKey === dismissalKey || !introDone || introBlocked || announcementPresent || hiddenRoute) return <AnimatePresence propagate>{null}</AnimatePresence>;
  const dismiss = () => {
    try { localStorage.setItem(dismissalKey, "1"); } catch { /* Memory still prevents repeat interruptions this run. */ }
    setDismissedKey(dismissalKey);
  };
  const go = (hash: string) => { dismiss(); router.push(`/coins#${hash}`); };
  const planName = reminder.tier === "gold" ? "Whisper Gold" : "Whisper Premium";
  const Icon = reminder.tier === "gold" ? Crown : Diamond;
  const date = new Date(reminder.expiresAt).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  return <AnimatePresence propagate>{<Modal open onClose={dismiss} title="Your premium membership is ending soon" size="md" showClose>
    <div className="premium-reminder">
      <span className="premium-reminder-icon" aria-hidden="true"><Icon size={28} /></span>
      <span className="premium-reminder-eyebrow">A friendly heads-up</span>
      <h2>Your {planName} ends soon</h2>
      <p className="premium-reminder-message">Keep connecting your way. Your membership is scheduled to end on <strong>{date}</strong>. Renewing is entirely your choice.</p>
      <dl className="premium-reminder-facts">
        <div><dt>Expiration date</dt><dd>{date}</dd></div>
        <div><dt>Renewal price</dt><dd>{reminder.renewalPrice.toLocaleString()} coins</dd></div>
        <div><dt>Available balance</dt><dd className={reminder.shortfall > 0 ? "is-short" : ""}>{reminder.balance.toLocaleString()} coins</dd></div>
      </dl>
      <p className="premium-reminder-note">{reminder.autoRenew
        ? reminder.shortfall > 0 ? `Automatic renewal needs ${reminder.shortfall.toLocaleString()} more coins. Top up before the renewal date to avoid a gap.` : "Keep enough coins available for your upcoming automatic renewal."
        : "Renewal in Whisper is manual. No coins are deducted automatically; make sure you have enough coins if you choose to renew."}</p>
      <p className="premium-reminder-note">If membership lapses, Blue Premium Verification becomes inactive. A later renewal requires a new application and administrator approval.</p>
      <button type="button" className="premium-reminder-primary" onClick={() => go("membership-plans")}>Manage renewal <ArrowRight size={16} /></button>
      <button type="button" className="premium-reminder-secondary" onClick={() => go("coin-packages")}><Coins size={16} /> Get coins</button>
      <button type="button" className="premium-reminder-later" onClick={dismiss}>Not now</button>
      <p className="premium-reminder-fine">You can close this reminder and keep using Whisper. We won’t ask again for this subscription cycle on this device.</p>
    </div>
  </Modal>}</AnimatePresence>;
}
