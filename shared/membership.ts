import policy from "./membership-policy.json";

/** Platform-neutral contract. Supabase returns the authoritative policy and usage;
 * these defaults are for benefit comparisons and never authorize a paid action. */
export type MembershipTier = "free" | "premium" | "gold";
export type BadgeType = "blue" | "white";
export type Entitlement = "chat_unlocks" | "hints" | "feed_photos" | "calls" | "chat_photos" | "voice_notes" | "stickers";
export type MembershipPlan = (typeof policy.plans)[MembershipTier];
export const MEMBERSHIP_POLICY = policy;
export const MEMBERSHIP_TIERS: MembershipTier[] = ["free", "premium", "gold"];
export const MEMBERSHIP_HEADLINE = "Connect More. Discover More. Stay Anonymous.";
export const MEMBERSHIP_PERIOD_DAYS = policy.period_days;
export const MANUAL_RENEWAL_COPY = "Renew manually. No automatic deductions. Unused allowances do not roll over.";

export type MembershipSubscription = {
  id: string;
  tier: Exclude<MembershipTier, "free">;
  starts_at: string;
  expires_at: string;
  price_coins: number;
  purchase_kind: "new" | "renewal" | "upgrade";
  /** Compatibility with a connected billing provider; this checkout is manual-only. */
  auto_renew?: boolean;
  status: "scheduled" | "active" | "expired" | "replaced";
};
export type MembershipUsage = {
  chat_unlocks: number;
  hints: number;
  chat_limit: number;
  hint_limit: number;
  feed_photo_limit: number;
  cycle_start: string;
  cycle_end: string;
};
export type MembershipState = {
  success: boolean;
  tier: MembershipTier;
  balance: number;
  policy: typeof policy;
  subscription: MembershipSubscription | null;
  next_subscription: MembershipSubscription | null;
  usage: MembershipUsage;
  permanent_unlocks: number;
  server_time: string;
};
export type PurchaseResult = {
  success: boolean;
  error?: string;
  purchase_id?: string;
  replayed?: boolean;
  coins_charged?: number;
  membership?: MembershipState;
};

export function planFor(tier: MembershipTier): MembershipPlan {
  return MEMBERSHIP_POLICY.plans[tier];
}
export function isPaidTier(tier: MembershipTier): tier is "premium" | "gold" {
  return tier === "premium" || tier === "gold";
}
export function membershipPrice(tier: MembershipTier): number {
  return planFor(tier).price;
}
export function remainingAllowance(used: number, limit: number): number {
  return Math.max(0, limit - used);
}
export function membershipActionLabel(current: MembershipTier, target: "premium" | "gold", scheduled = false): string {
  if (current === target) return scheduled ? "Renewal scheduled" : `Renew ${planFor(target).name}`;
  if (current === "premium" && target === "gold") return "Upgrade to Gold";
  if (current === "gold" && target === "premium") return "Included in Gold";
  return `Choose ${planFor(target).name}`;
}
export function membershipPurchaseCopy(current: MembershipTier, target: "premium" | "gold") {
  const upgrade = current === "premium" && target === "gold";
  return {
    price: membershipPrice(target),
    title: upgrade ? "Start a fresh Gold membership" : `Connect with ${planFor(target).name}`,
    detail: upgrade
      ? "Pay the full 2,000 coins. Gold starts immediately for a fresh 30-day period, replacing Premium. There are no prorated refunds or credits."
      : "Your membership lasts 30 days. Renewal is always your choice; we never deduct renewal coins automatically.",
  };
}
export function friendlyMembershipError(code: string): string {
  const errors: Record<string, string> = {
    insufficient_coins: "You need a few more coins. Top up in the coin store, then try again.",
    monthly_chat_limit: "You’ve used this cycle’s chat unlocks. Upgrade for more connections, or keep chatting in your unlocked conversations.",
    monthly_hint_limit: "You’ve used your included hints for this cycle. They refresh when your membership renews.",
    feed_photo_limit: "Your plan supports fewer photos on this post. Remove a photo or choose a plan with more room to share.",
    membership_required: "Voice and video calls are included with Premium and Gold. Your existing conversations stay right here.",
    renewal_already_scheduled: "Your next manual renewal is already scheduled. You won’t be charged again.",
    downgrade_not_available: "Gold already includes every Premium benefit. You can choose Premium after Gold ends.",
    idempotency_conflict: "This request was already used for a different action. Start a new request.",
    unauthorized: "Sign in to continue.",
  };
  return errors[code] ?? "That couldn’t be completed. Please try again; no extra coins were deducted.";
}

/** A new request key survives retries of the same confirmation, not a new purchase. */
export function newRequestKey(): string {
  const crypto = globalThis.crypto;
  if (crypto?.randomUUID) return crypto.randomUUID();
  return `membership-${Date.now()}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}


export const PREMIUM_REMINDER_WINDOW_MS = 2 * 24 * 60 * 60 * 1000;
export type PremiumExpiryReminder = {
  subscriptionId: string;
  tier: "premium" | "gold";
  expiresAt: string;
  renewalPrice: number;
  balance: number;
  autoRenew: boolean;
  shortfall: number;
};
/** Presentation only. Prices, balances and dates come from my_membership().
 * Already-funded contiguous renewal coverage never needs a warning. The current
 * repository has manual renewals only; auto_renew defaults to false rather than
 * inventing a billing flag or changing the existing purchase/deduction logic.
 * `now` defaults to the RPC's server clock, not a user-editable device clock.
 */
export function premiumExpiryReminder(
  state: MembershipState | null | undefined,
  now: number = Date.parse(state?.server_time ?? ""),
): PremiumExpiryReminder | null {
  const subscription = state?.subscription;
  if (!state?.success || !subscription || subscription.status !== "active") return null;
  const expires = Date.parse(subscription.expires_at);
  const start = Date.parse(subscription.starts_at);
  if (![now, expires, start].every(Number.isFinite) || expires <= now || expires - now > PREMIUM_REMINDER_WINDOW_MS) return null;
  const next = state.next_subscription;
  const covered = next && Date.parse(next.starts_at) <= expires && Date.parse(next.expires_at) > expires;
  const price = next?.price_coins ?? state.policy.plans[subscription.tier].price;
  const balance = state.balance;
  if (![price, balance].every(Number.isFinite) || price < 0 || balance < 0) return null;
  const autoRenew = subscription.auto_renew === true;
  if (covered || (autoRenew && balance >= price)) return null;
  return { subscriptionId: subscription.id, tier: subscription.tier, expiresAt: subscription.expires_at,
    renewalPrice: price, balance, autoRenew, shortfall: Math.max(0, price - balance) };
}
export function premiumReminderDismissalKey(userId: string, subscriptionId: string): string {
  return `whisper:premium-expiry-dismissed:${userId}:${subscriptionId}`;
}
