import { supabase } from "@/lib/supabase";
import { newRequestKey, type BadgeType } from "../../shared/membership";
import type { MemberVerificationState, MemberVerificationApplication } from "../../shared/member-verification";

export const VERIFICATION_COST = 0;
export const VERIFICATION_PERIOD = "while your membership is eligible";
export const VERIFICATION_ELIGIBILITY_MS = 0;
export type VerificationApplication = MemberVerificationApplication;
/**
 * Every badge tier a client may render. `blue`/`white` are the membership
 * tiers (shared/membership); `official` is the claimed official account's
 * gold tier (migration 202612310007). It is data, never identity: clients
 * render the gold seal from this value alone and hardcode no name, handle
 * or picture for whoever holds it.
 */
export type PublicBadgeType = BadgeType | "official";

/** Server badge value -> renderable tier; legacy blue collapses to blue. */
export function normalizeBadgeType(value: unknown): PublicBadgeType | null {
  if (value === "official" || value === "white" || value === "blue") return value;
  if (value === "legacy_blue") return "blue";
  return null;
}

/**
 * The official badge never expires; Postgres serialises that as the string
 * "infinity", which Date.parse rejects. Normalise it to a far-future ISO
 * instant so every expiry comparison downstream keeps working unchanged.
 */
export const BADGE_NEVER_EXPIRES = "9999-12-31T00:00:00.000Z";
export function normalizeBadgeExpiry(value: unknown): string | null {
  if (value === "infinity") return BADGE_NEVER_EXPIRES;
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

export type VerificationStatus = {
  verified: boolean;
  badge: PublicBadgeType | null;
  expires_at: string | null;
  /** Legacy camelCase alias kept for existing profile consumers. */
  expiresAt: string | null;
  auto_renew: boolean;
  latest: VerificationApplication | null;
  history: VerificationApplication[];
  member: MemberVerificationState;
};
export type ApplyResult = { ok: true; applicationId: string } | { ok: false; error: string; status?: number };
export function isLiveExpiry(value: string | null | undefined): boolean {
  if (value === "infinity") return true;
  return Boolean(value && Number.isFinite(new Date(value).getTime()) && new Date(value).getTime() > Date.now());
}
export async function fetchMemberVerification(): Promise<MemberVerificationState | null> {
  const { data, error } = await supabase.rpc("my_member_verification");
  return error || !data || !(data as MemberVerificationState).success ? null : data as MemberVerificationState;
}
export async function fetchMyVerificationStatus(): Promise<VerificationStatus | null> {
  const member = await fetchMemberVerification();
  if (!member) return null;
  const badge = normalizeBadgeType(member.badge);
  const active = member.badges.find(b => b.badge_type === member.badge && b.status === "active" && isLiveExpiry(b.expires_at));
  return { verified: Boolean(badge && active), badge: badge && active ? badge : null,
    expires_at: active?.expires_at ?? null, expiresAt: active?.expires_at ?? null, auto_renew: false,
    latest: member.applications[0] ?? null, history: member.applications, member };
}
export const fetchMyVerificationStatusRpc = fetchMyVerificationStatus;
export async function verificationAvailable(): Promise<boolean> { return (await fetchMemberVerification()) !== null; }
export async function applyForVerification(badge: BadgeType = "blue", requestKey = newRequestKey()): Promise<ApplyResult> {
  const { data, error } = await supabase.rpc("apply_member_verification", { p_badge: badge, p_request_key: requestKey });
  if (error) return { ok: false, error: error.message };
  const result = data as { success: boolean; application_id?: string; error?: string };
  return result.success && result.application_id ? { ok: true, applicationId: result.application_id }
    : { ok: false, error: result.error === "not_eligible" ? "A few eligibility steps still need attention. No coins were charged." : result.error ?? "Your application could not be submitted." };
}
export async function setVerificationAutoRenew(_enabled: boolean): Promise<boolean> {
  // Keep the old client call signature, but badge renewal can never enable a debit.
  void _enabled;
  return false;
}
export async function fetchProfileBadge(username: string): Promise<PublicBadgeType | null> {
  const { data, error } = await supabase.rpc("profile_badge_by_username", { uname: username });
  return error ? null : normalizeBadgeType(data);
}
export async function fetchProfileVerified(username: string): Promise<boolean> { return (await fetchProfileBadge(username)) !== null; }
export type VerifiedBadgeRecord = { type: PublicBadgeType; expiresAt: string };
export async function fetchVerifiedAuthorBadgeRecords(authorIds: string[], publicFeed = false): Promise<Map<string, VerifiedBadgeRecord>> {
  if (!authorIds.length) return new Map();
  const { data, error } = await supabase.rpc(publicFeed ? "public_feed_verified_author_badges" : "verified_author_badges", { ids: [...new Set(authorIds)].slice(0, 200) });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Verification service returned an invalid response.");
  if (data.some(row => !row || typeof row.user_id !== "string" || !normalizeBadgeType(row.badge_type) || !normalizeBadgeExpiry(row.expires_at))) throw new Error("Verification service returned an invalid badge record.");
  return new Map(data.map(row => [row.user_id as string, { type: normalizeBadgeType(row.badge_type)!, expiresAt: normalizeBadgeExpiry(row.expires_at)! }]));
}
export async function fetchVerifiedAuthorBadges(authorIds: string[]): Promise<Map<string, PublicBadgeType>> {
  return new Map([...await fetchVerifiedAuthorBadgeRecords(authorIds)].map(([id, record]) => [id, record.type]));
}
export async function fetchPublicFeedVerifiedAuthorBadges(authorIds: string[]): Promise<Map<string, PublicBadgeType>> {
  return new Map([...await fetchVerifiedAuthorBadgeRecords(authorIds, true)].map(([id, record]) => [id, record.type]));
}
export async function fetchVerifiedAuthors(ids: string[]): Promise<Set<string>> { return new Set((await fetchVerifiedAuthorBadges(ids)).keys()); }
export async function fetchPublicFeedVerifiedAuthors(ids: string[]): Promise<Set<string>> { return new Set((await fetchPublicFeedVerifiedAuthorBadges(ids)).keys()); }
export function formatVerifiedUntil(value: string | null | undefined): string {
  if (!value) return "";
  if (value === "infinity") return "further notice";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
}
export function daysUntil(value: string | null | undefined): number {
  const time = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(time) ? Math.max(0, Math.ceil((time - Date.now()) / 86400000)) : 0;
}
