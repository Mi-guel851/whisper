import { supabase } from "@/lib/supabase/client";
import { newRequestKey, type BadgeType, type PublicBadgeType } from "@/shared/membership";
import { publicBadge, type MemberVerificationState, type MemberVerificationApplication } from "@/shared/member-verification";

export const VERIFICATION_COST = 0;
export const VERIFICATION_PERIOD = "while your membership is eligible";
export const VERIFICATION_ELIGIBILITY_MS = 0;
export type VerificationApplication = MemberVerificationApplication;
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
  /* The official badge never expires: Postgres serialises its infinite
     `expires_at` as the literal string "infinity", which `new Date` cannot
     parse. It is live, not lapsed. */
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
  const badge = publicBadge(member.badge);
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
  return error ? null : publicBadge(data as PublicBadgeType | "legacy_blue" | null);
}
export async function fetchProfileVerified(username: string): Promise<boolean> { return (await fetchProfileBadge(username)) !== null; }
export type VerifiedBadgeRecord = { type: PublicBadgeType; expiresAt: string };
export async function fetchVerifiedAuthorBadgeRecords(authorIds: string[], publicFeed = false): Promise<Map<string, VerifiedBadgeRecord>> {
  if (!authorIds.length) return new Map();
  const { data, error } = await supabase.rpc(publicFeed ? "public_feed_verified_author_badges" : "verified_author_badges", { ids: [...new Set(authorIds)].slice(0, 200) });
  if (error) throw error;
  if (!Array.isArray(data)) throw new Error("Invalid badge response");
  const records = new Map<string, VerifiedBadgeRecord>();
  for (const row of data) {
    if (!row || typeof row.user_id !== "string") continue;
    const type = row.badge_type === "blue" || row.badge_type === "white" ||
        row.badge_type === "legacy_blue" || row.badge_type === "official"
      ? publicBadge(row.badge_type) : null;
    if (type && typeof row.expires_at === "string" && isLiveExpiry(row.expires_at)) {
      records.set(row.user_id, { type, expiresAt: row.expires_at });
    }
  }
  return records;
}
export async function fetchVerifiedAuthorBadges(authorIds: string[]): Promise<Map<string, PublicBadgeType>> {
  try {
    return new Map([...await fetchVerifiedAuthorBadgeRecords(authorIds)].map(([id, record]) => [id, record.type]));
  } catch { return new Map(); }
}
export async function fetchPublicFeedVerifiedAuthorBadges(authorIds: string[]): Promise<Map<string, PublicBadgeType>> {
  try {
    return new Map([...await fetchVerifiedAuthorBadgeRecords(authorIds, true)].map(([id, record]) => [id, record.type]));
  } catch { return new Map(); }
}
export async function fetchVerifiedAuthors(ids: string[]): Promise<Set<string>> { return new Set((await fetchVerifiedAuthorBadges(ids)).keys()); }
export async function fetchPublicFeedVerifiedAuthors(ids: string[]): Promise<Set<string>> { return new Set((await fetchPublicFeedVerifiedAuthorBadges(ids)).keys()); }
export function formatVerifiedUntil(value: string | null | undefined): string {
  if (!value || value === "infinity") return "";
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" }) : "";
}
export function daysUntil(value: string | null | undefined): number {
  return value ? Math.max(0, Math.ceil((new Date(value).getTime() - Date.now()) / 86400000)) : 0;
}

export type FriendState = "none" | "outgoing" | "incoming" | "friends";

/** Batch: the viewer's relationship to each listed author, server-computed. */
export async function fetchFriendStates(authorIds: string[]): Promise<Map<string, FriendState>> {
  const map = new Map<string, FriendState>();
  if (authorIds.length === 0) return map;
  try {
    const { data, error } = await supabase.rpc("friend_states_for", {
      target_ids: Array.from(new Set(authorIds)).slice(0, 100),
    });
    if (error) return map;
    for (const row of (data ?? []) as Array<{ user_id: string; state: string }>) {
      if (
        row.state === "none" ||
        row.state === "outgoing" ||
        row.state === "incoming" ||
        row.state === "friends"
      ) {
        map.set(row.user_id, row.state);
      }
    }
    return map;
  } catch {
    return map;
  }
}

/**
 * Send a friend request through the rate-limited server route.
 *
 * `duplicate: true` means the request was already waiting — the send was a
 * no-op success, not a failure (202610200002). Call sites phrase it as
 * "already sent" instead of claiming a fresh one went out.
 */
export async function sendFriendRequest(
  recipientId: string
): Promise<
  | { ok: true; duplicate?: boolean }
  | { ok: false; rateLimited: true; retryAfterSeconds: number }
  | { ok: false; rateLimited?: false; error: string }
> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) return { ok: false, error: "Sign in to add friends." };

    const response = await fetch("/api/friends/request", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ recipientId }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      duplicate?: boolean;
      error?: string;
      retry_after_seconds?: number;
    };

    if (response.status === 429) {
      return {
        ok: false,
        rateLimited: true,
        retryAfterSeconds:
          typeof payload.retry_after_seconds === "number" && payload.retry_after_seconds > 0
            ? Math.ceil(payload.retry_after_seconds)
            : 120,
      };
    }

    if (response.ok && payload.success) {
      return payload.duplicate ? { ok: true, duplicate: true } : { ok: true };
    }
    return { ok: false, error: payload.error ?? "Friend request failed. Please try again." };
  } catch {
    return { ok: false, error: "Network error. Please try again." };
  }
}
