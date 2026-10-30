import { supabase } from "@/lib/supabase/client";

/**
 * Client-side verification helpers.
 *
 * THE RULES THESE HELPERS RESPECT
 *
 *  - Reading state goes through server-computed functions
 *    (`my_verification_status`, `profile_is_verified_by_username`), never
 *    through client-writable columns.
 *  - Paying goes through /api/verification/apply, which calls the atomic
 *    purchase RPC. Nothing here deducts coins.
 *  - "Verified" always means approved AND unexpired; every consumer also
 *    re-checks `expires_at > now` so a stale badge can never render.
 */

export const VERIFICATION_COST = 600;

/**
 * How long an approved badge stays live, as it should be SAID in the UI.
 *
 * The database stamps `expires_at = now() + interval '1 month'`
 * (approve_verification_application, 202610300002). That is a calendar month —
 * 28 to 31 days — so a day count would be wrong in most months: "30 days" is a
 * lie in February, "31 days" in April. Copy therefore says "1 month", and this
 * constant exists so every surface says it the same way.
 */
export const VERIFICATION_PERIOD = "1 month";

/**
 * The eligibility check is intentionally ~20 seconds, and the wait is visible
 * (components/verification/EligibilityCheck.tsx). Verification is human-reviewed
 * and the coins are not refundable, so the check is paced to feel like the
 * scrutiny it stands for instead of resolving instantly.
 *
 * Nothing about correctness depends on this number: every rule is enforced
 * server-side in /api/verification/apply. Changing it changes pacing only.
 */
export const VERIFICATION_ELIGIBILITY_MS = 20_000;

export type VerificationApplication = {
  id: string;
  status: "pending" | "approved" | "rejected" | "expired";
  amount_paid: number;
  submitted_at: string;
  reviewed_at: string | null;
  rejection_reason: string | null;
  activated_at: string | null;
  expires_at: string | null;
};

export type VerificationStatus = {
  verified: boolean;
  expires_at: string | null;
  /** Whether the badge will re-apply (and re-pay) itself when it expires. */
  auto_renew: boolean;
  latest: VerificationApplication | null;
  history: VerificationApplication[];
};

export type ApplyResult =
  | { ok: true; applicationId: string }
  | { ok: false; error: string; status?: number };

/** Whether a timestamp is still in the future (the badge's second lock). */
export function isLiveExpiry(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const at = new Date(expiresAt).getTime();
  return Number.isFinite(at) && at > Date.now();
}

/** The caller's own verification state + history. */
export async function fetchMyVerificationStatus(): Promise<VerificationStatus | null> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) return null;

    const response = await fetch("/api/verification/status", {
      headers: { Authorization: `Bearer ${session.access_token}` },
      cache: "no-store",
    });

    if (!response.ok) return null;
    const payload = (await response.json()) as {
      success?: boolean;
      verified?: boolean;
      expires_at?: string | null;
      auto_renew?: boolean;
      latest?: VerificationApplication | null;
      history?: VerificationApplication[];
    };
    if (!payload?.success) return null;

    const verified = Boolean(payload.verified) && isLiveExpiry(payload.expires_at);
    return {
      verified,
      expires_at: payload.expires_at ?? null,
      auto_renew: Boolean(payload.auto_renew),
      latest: payload.latest ?? null,
      history: Array.isArray(payload.history) ? payload.history : [],
    };
  } catch {
    return null;
  }
}

/** Direct-RPC fallback for surfaces that already hold a session; returns null
 *  when the verification system is not deployed yet. */
export async function fetchMyVerificationStatusRpc(): Promise<VerificationStatus | null> {
  const { data, error } = await supabase.rpc("my_verification_status");
  if (error || !data) return null;
  const payload = data as {
    success?: boolean;
    verified?: boolean;
    expires_at?: string | null;
    auto_renew?: boolean;
    latest?: VerificationApplication | null;
    history?: VerificationApplication[];
  };
  if (!payload.success) return null;
  return {
    verified: Boolean(payload.verified) && isLiveExpiry(payload.expires_at),
    expires_at: payload.expires_at ?? null,
    auto_renew: Boolean(payload.auto_renew),
    latest: payload.latest ?? null,
    history: Array.isArray(payload.history) ? payload.history : [],
  };
}

/**
 * Apply & pay 600 coins. The debit, the application row and the notification
 * happen atomically server-side; this only reports the outcome. `autoRenew`
 * records whether the badge should re-apply (and re-pay) itself on expiry.
 */
export async function applyForVerification(autoRenew = false): Promise<ApplyResult> {
  try {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (!session) {
      return { ok: false, error: "Sign in to apply for verification." };
    }

    const response = await fetch("/api/verification/apply", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ auto_renew: autoRenew }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      application_id?: string;
      error?: string;
    };

    if (response.ok && payload.success && payload.application_id) {
      return { ok: true, applicationId: payload.application_id };
    }

    return {
      ok: false,
      error: payload.error ?? "Your application could not be submitted. You have not been charged.",
      status: response.status,
    };
  } catch {
    return { ok: false, error: "Network error. Please try again." };
  }
}

/** Flip the auto-renew preference for the current (or next) badge. */
export async function setVerificationAutoRenew(enabled: boolean): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("set_verification_auto_renew", { enabled });
    if (error) return false;
    return (data as { success?: boolean } | null)?.success === true;
  } catch {
    return false;
  }
}

/** Whether any other user (by username) is verified right now — for /u pages. */
export async function fetchProfileVerified(username: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("profile_is_verified_by_username", {
      uname: username,
    });
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}

/**
 * Batch badge lookup for publicly readable feed posts, including a guest's
 * shared-link conversation. Unlike the general authenticated lookup, this RPC
 * only considers authors with a currently visible feed post. Older deployments
 * fall back to the original lookup for signed-in readers; guests see no
 * unverified-on-the-client badge until the narrow public migration is applied.
 */
export async function fetchPublicFeedVerifiedAuthors(authorIds: string[]): Promise<Set<string>> {
  if (!authorIds.length) return new Set();
  try {
    const { data, error } = await supabase.rpc("public_feed_verified_author_ids", {
      ids: Array.from(new Set(authorIds)).slice(0, 200),
    });
    if (!error) return new Set(Array.isArray(data) ? (data as string[]) : []);
  } catch { /* Older deployment or offline: use the authenticated-only lookup. */ }
  return fetchVerifiedAuthors(authorIds);
}

/** Batch: which of these author ids are verified right now. */
export async function fetchVerifiedAuthors(authorIds: string[]): Promise<Set<string>> {
  if (authorIds.length === 0) return new Set();
  try {
    const { data, error } = await supabase.rpc("verified_author_ids", {
      ids: Array.from(new Set(authorIds)).slice(0, 200),
    });
    if (error) return new Set();
    return new Set(Array.isArray(data) ? (data as string[]) : []);
  } catch {
    return new Set();
  }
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

/** "Verified until Sep 23" — the active-state line in the status UI. */
export function formatVerifiedUntil(expiresAt: string | null): string {
  if (!expiresAt) return "";
  const date = new Date(expiresAt);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
