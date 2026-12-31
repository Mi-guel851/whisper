import policy from "./membership-policy.json";

/** Platform-neutral contract. Supabase returns the authoritative policy and usage;
 * these defaults are for benefit comparisons and never authorize a paid action. */
export type MembershipTier = "free" | "premium" | "gold";
/** Badges a member can apply for. The official badge is never applied for:
 * it is granted to the claimed official account only (see the
 * `official_accounts` registry), so it is deliberately not a `BadgeType`. */
export type BadgeType = "blue" | "white";
/** Every badge tier a client may be handed to render. `official` renders
 * gold, purely from this data — no identity is attached to the tier. */
export type PublicBadgeType = BadgeType | "official";
export type Entitlement = "chat_unlocks" | "hints" | "feed_photos" | "calls" | "chat_photos" | "voice_notes" | "stickers" | "bubble_styles";
export type MembershipPlan = (typeof policy.plans)[MembershipTier];
export const MEMBERSHIP_POLICY = policy;
export const MEMBERSHIP_TIERS: MembershipTier[] = ["free", "premium", "gold"];
export const MEMBERSHIP_HEADLINE = "Connect More. Discover More. Stay Anonymous.";
export const MESSAGE_PRIVACY_CARD_COPY = {
  name: "Advanced Message Privacy",
  description: "Control who can message you. Block or stop messages from random users while still allowing verified users to send you messages.",
  requirement: "Requires verification.",
} as const;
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
  /** New conversations opened in the current allowance window. */
  chat_unlocks: number;
  hints: number;
  chat_limit: number;
  hint_limit: number;
  feed_photo_limit: number;
  /** `null` means "no character ceiling" (Premium and Gold). */
  feed_text_limit?: number | null;
  /**
   * New-chat allowance windows are daily on every tier; hints stay monthly.
   * Stated by the server so a client never has to guess which reset it is
   * looking at.
   */
  chat_window?: "day" | "cycle";
  /** UTC midnight that re-arms the new-chat allowance. */
  chat_reset_at?: string;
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

/**
 * THE PUBLIC FEED'S MEMBERSHIP LIMITS — the one place web and native read them.
 *
 * A Free plan may post one photo and 650 characters. Premium and Gold write as
 * long as they like (`null` = no ceiling) and attach up to ten photos. The
 * server owns the same numbers (`membership_feed_photo_limit` /
 * `membership_feed_text_limit` and the `/api/coins/feed-post` route), so these
 * helpers only decide what the composer offers — a stale value here cannot
 * widen a limit, it can only show the wrong copy for one tap.
 */
export function feedTextLimitFor(tier: MembershipTier): number | null {
  const table = MEMBERSHIP_POLICY.feed_text_characters as Record<string, number | null>;
  return table[tier] ?? null;
}

export function feedPhotoLimitFor(tier: MembershipTier): number {
  return planFor(tier).feed_photos;
}

/** Copy for the composer's counter, per tier. */
export function feedTextLimitCopy(tier: MembershipTier): string {
  const limit = feedTextLimitFor(tier);
  if (limit === null) return "Write as much as the idea needs.";
  return `Free posts hold up to ${limit} characters. Premium and Gold write without a limit.`;
}

/**
 * The new-chat allowance refused a request. The server names it
 * `daily_chat_limit` (a conversation opening is permanent once granted; the
 * window that refills is the day).
 */
export function isDailyChatLimitError(message: string | null | undefined): boolean {
  return /daily_chat_limit/i.test(message ?? "");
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
    daily_chat_limit:
      "You’ve started all your new chats for today. Your allowance refills tomorrow — Premium opens 50 a day, Gold up to 500.",
    monthly_chat_limit:
      "You’ve started all your new chats for today. Your allowance refills tomorrow — Premium opens 50 a day, Gold up to 500.",
    monthly_hint_limit: "You’ve used your included hints for this cycle. They refresh when your membership renews.",
    feed_photo_limit: "Your plan supports fewer photos on this post. Remove a photo or choose a plan with more room to share.",
    feed_text_limit:
      "Free posts hold up to 650 characters. Premium and Gold write without a limit.",
    membership_required: "Voice and video calls are included with Premium and Gold. Your existing conversations stay right here.",
    verified_only_messages:
      "This person only accepts messages from verified accounts.",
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
  /* A negative balance is a refund-clawback debt: the shortfall is the
     price plus the debt, so the reminder must still show. */
  if (![price, balance].every(Number.isFinite) || price < 0) return null;
  const autoRenew = subscription.auto_renew === true;
  if (covered || (autoRenew && balance >= price)) return null;
  return { subscriptionId: subscription.id, tier: subscription.tier, expiresAt: subscription.expires_at,
    renewalPrice: price, balance, autoRenew, shortfall: Math.max(0, price - balance) };
}
export function premiumReminderDismissalKey(userId: string, subscriptionId: string): string {
  return `whisper:premium-expiry-dismissed:${userId}:${subscriptionId}`;
}
