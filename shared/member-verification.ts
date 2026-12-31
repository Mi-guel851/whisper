import type { BadgeType, MembershipTier, PublicBadgeType } from "./membership";

export type BlueVerificationEligibility = {
  badge_type: "blue";
  active_membership: boolean;
  no_recent_violations: boolean;
  conduct_window_start: string;
  conduct_checked_at: string;
  lookback_days: 7;
  eligible: boolean;
};
/** The existing White/Gold contract is deliberately unchanged. */
export type WhiteVerificationEligibility = {
  badge_type: "white";
  active_membership: boolean;
  activity_days: number;
  required_activity_days: number;
  no_previous_bans: boolean;
  no_confirmed_violations: boolean;
  integrity_passed: boolean;
  enhanced_integrity_passed: boolean;
  eligible: boolean;
};
export type VerificationEligibility = BlueVerificationEligibility | WhiteVerificationEligibility;
export type MemberVerificationApplication = {
  id: string;
  user_id: string;
  status: "pending" | "approved" | "rejected" | "expired";
  badge_type: BadgeType | "legacy_blue";
  is_legacy: boolean;
  amount_paid: number;
  submitted_at: string;
  reviewed_at: string | null;
  rejection_reason: string | null;
  activated_at: string | null;
  expires_at: string | null;
};
export type MemberBadge = {
  badge_type: PublicBadgeType | "legacy_blue";
  status: "active" | "suspended" | "expired" | "revoked";
  expires_at: string;
  suspension_reason: string | null;
  is_legacy: boolean;
};
export type MemberVerificationState = {
  success: boolean;
  badge: PublicBadgeType | "legacy_blue" | null;
  tier: MembershipTier;
  blue: BlueVerificationEligibility;
  white: WhiteVerificationEligibility;
  badges: MemberBadge[];
  applications: MemberVerificationApplication[];
  activity: { day: string; source: string; qualified: boolean }[];
  server_time: string;
};
export function verificationProgress(eligibility: VerificationEligibility) {
  if (eligibility.badge_type === "blue") {
    return (Number(eligibility.active_membership) + Number(eligibility.no_recent_violations)) * 50;
  }
  return Math.min(100, Math.round((eligibility.activity_days / Math.max(1, eligibility.required_activity_days)) * 100));
}
export function verificationRequirements(e: VerificationEligibility) {
  if (e.badge_type === "blue") return [
    { label: e.active_membership ? "Active Premium" : "No Active Premium", met: e.active_membership },
    { label: e.no_recent_violations ? "No violations in the last 7 days" : "Recent violation detected", met: e.no_recent_violations },
  ];
  return [
    { label: e.badge_type === "white" ? "Active Whisper Gold" : "Active Premium or Gold", met: e.active_membership },
    { label: `${e.required_activity_days} genuine activity days`, met: e.activity_days >= e.required_activity_days },
    { label: "No previous account bans", met: e.no_previous_bans },
    { label: "No confirmed guideline or hate-speech violations", met: e.no_confirmed_violations },
    { label: "Account-integrity review", met: e.integrity_passed },
    ...(e.badge_type === "white" ? [{ label: "Enhanced Gold integrity review", met: e.enhanced_integrity_passed }] : []),
    { label: "Whisper Team approval", met: false },
  ];
}
export function publicBadge(
  type: PublicBadgeType | "legacy_blue" | null | undefined
): PublicBadgeType | null {
  if (type === "official" || type === "white") return type;
  return type ? "blue" : null;
}

/**
 * Strict client gate matching `public.apply_member_verification`: a user cannot
 * apply for a verified badge unless every eligibility requirement is satisfied,
 * no application is currently pending, and they do not already hold an active
 * badge at or above the requested tier.
 */
export function canApplyForVerification(
  state: MemberVerificationState | null | undefined,
  badge: BadgeType
): boolean {
  if (!state?.success) return false;
  /* The official badge outranks every applyable tier; its holder never
     applies for blue or white. */
  if (publicBadge(state.badge) === "official") return false;
  if (state.applications.some((a) => a.status === "pending")) return false;
  if (publicBadge(state.badge) === badge) return false;
  if (badge === "blue" && state.badge === "white") return false;
  const eligibility = state[badge];
  if (!eligibility) return false;
  if (eligibility.badge_type === "blue") {
    return eligibility.eligible && eligibility.active_membership && eligibility.no_recent_violations;
  }
  return Boolean(
    eligibility.eligible && eligibility.active_membership &&
      eligibility.activity_days >= eligibility.required_activity_days &&
      eligibility.no_previous_bans && eligibility.no_confirmed_violations
  );
}

export function canApplyForAnyVerification(
  state: MemberVerificationState | null | undefined
): boolean {
  return canApplyForVerification(state, "blue") || canApplyForVerification(state, "white");
}

export function friendlyVerificationError(code: string | undefined): string {
  switch (code) {
    case "not_eligible":
      return "An active Premium or Gold membership and no violations in the last 7 days are required. No coins were charged.";
    case "already_pending":
      return "You already have a verification application under review.";
    case "already_verified":
      return "Your verified badge is already active.";
    case "unauthorized":
      return "Sign in to check your verification status.";
    default:
      return code || "We couldn’t submit your application right now.";
  }
}


/** Honest status labels: an old approval is not an active badge after a lapse. */
export function verificationStatusLabel(state: MemberVerificationState, badge: BadgeType): string {
  if (publicBadge(state.badge) === "official") return "Active Verification";
  if (state.applications.some(a => a.status === "pending" && a.badge_type === badge)) return "Pending Approval";
  const record = state.badges.find(b => b.badge_type === badge);
  if (state.badge === badge && record?.status === "active") return "Active Verification";
  if (record?.status === "suspended" && record.suspension_reason === "membership_expired") return "Inactive · Membership ended";
  if (record && record.status !== "active") return "Inactive / Expired";
  if (state.applications.some(a => a.status === "rejected" && a.badge_type === badge)) return "Rejected";
  return "Not requested";
}
