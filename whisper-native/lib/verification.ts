import { apiBase } from "./feed";
import { authRequest, supabase } from "./supabase";

/**
 * Verification — the native twin of the web app's `lib/verification.ts`.
 *
 * THE RULES THIS FILE KEEPS, THE SAME FOUR THE WEB CLIENT KEEPS
 *
 *  1. Reading state goes through the server-computed `my_verification_status()`
 *     definer function. `profiles.is_verified` is not client-readable and no
 *     client may write it — the badge is whatever the function returns, and
 *     "verified" additionally means the expiry has not passed (`isLiveExpiry`),
 *     so a stale row can never paint a badge.
 *  2. Applying goes through `/api/verification/apply`, the same route the web
 *     app posts to. It authenticates the session, rate-limits, runs the expiry
 *     sweep and calls the atomic `purchase_verification_application` RPC —
 *     the debit, the application row, the ledger entry and the notification
 *     move together or not at all. This file never touches the coin balance.
 *  3. Paying buys a REVIEW, never a badge. `applyForVerification` can only
 *     ever return a *pending* application; the seal appears when a Whisper
 *     Official approves it, and only until `expires_at`.
 *  4. Nothing here is silent about money. The cost is one exported constant,
 *     and an `insufficient_coins` answer is returned as a typed flag so the UI
 *     can send the user to the coin store instead of failing twice.
 *
 * The one native concession: the web app can assume its own `/api` routes are
 * on the same origin. The app cannot — `EXPO_PUBLIC_API_BASE_URL` may point
 * anywhere, and a phone has no origin at all. So when the route is unreachable
 * (offline, or a deployment without the route) the apply falls back to the
 * RPC, which is granted to `authenticated` and is equally atomic. The fallback
 * is only ever reached on a transport failure or a 503 "not deployed"
 * response — never after the server has answered about an application, so the
 * 600 coins cannot be taken twice.
 */

/** What one application costs, in Whisper Coins. Mirrors the web constant. */
export const VERIFICATION_COST = 600;
/**
 * How long an approved badge stays live, as it should be SAID in the UI.
 * Mirrors the web constant: the database stamps `now() + interval '1 month'`
 * (a calendar month, 28–31 days), so copy says "1 month" and never a day count.
 */
export const VERIFICATION_PERIOD = "1 month";
/**
 * The eligibility check is intentionally ~20 seconds, with the wait visible.
 * Pacing only — every eligibility rule is enforced server-side by the apply
 * route/RPC, so changing this changes how the purchase feels, not who may buy.
 */
export const VERIFICATION_ELIGIBILITY_MS = 20_000;

export type VerificationApplication = {
  id: string;
  status: "pending" | "approved" | "rejected" | "expired";
  amount_paid: number | null;
  submitted_at: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  activated_at: string | null;
  expires_at: string | null;
};

export type VerificationStatus = {
  /** Approved AND unexpired — recomputed here, never taken on trust. */
  verified: boolean;
  expiresAt: string | null;
  /** Whether the badge re-applies (and re-pays) itself when it expires. */
  autoRenew: boolean;
  latest: VerificationApplication | null;
  history: VerificationApplication[];
};

export type ApplyResult =
  | { ok: true; applicationId: string; balance?: number }
  | {
      ok: false;
      error: string;
      /** Not enough coins — the UI answers this with the coin store. */
      insufficientCoins?: boolean;
      /** A review is already open; applying again would charge twice. */
      alreadyPending?: boolean;
      /** The badge is already live. */
      alreadyVerified?: boolean;
      /** The deployment has no verification functions at all. */
      unavailable?: boolean;
    };

/** Whether a timestamp is still in the future — the badge's second lock. */
export function isLiveExpiry(expiresAt: string | null | undefined): boolean {
  if (!expiresAt) return false;
  const at = new Date(expiresAt).getTime();
  return Number.isFinite(at) && at > Date.now();
}

/** "Sep 24, 2026" — the expiry line under an active badge. */
export function formatVerifiedUntil(expiresAt: string | null | undefined): string {
  if (!expiresAt) return "";
  const date = new Date(expiresAt);
  if (!Number.isFinite(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Days left on a live badge (0 once it has lapsed). */
export function daysUntil(expiresAt: string | null | undefined): number {
  if (!expiresAt) return 0;
  const at = new Date(expiresAt).getTime();
  if (!Number.isFinite(at)) return 0;
  return Math.max(0, Math.ceil((at - Date.now()) / 86_400_000));
}

type RpcStatus = {
  success?: boolean;
  error?: string;
  verified?: boolean;
  expires_at?: string | null;
  auto_renew?: boolean | null;
  latest?: VerificationApplication | null;
  history?: VerificationApplication[];
};

function normalise(payload: RpcStatus | null): VerificationStatus | null {
  if (!payload || payload.success === false) return null;
  return {
    verified: Boolean(payload.verified) && isLiveExpiry(payload.expires_at),
    expiresAt: payload.expires_at ?? payload.latest?.expires_at ?? null,
    autoRenew: payload.auto_renew === true,
    latest: payload.latest ?? null,
    history: Array.isArray(payload.history) ? payload.history : [],
  };
}

const MISSING_RPC = /does not exist|could not find the function|function .* does not exist/i;

/**
 * The caller's own state + history, from the definer RPC.
 *
 * `null` means "could not be established" — signed out, or a deployment
 * without the migration. Callers treat that as "not verified and do not offer
 * to sell it", which is the honest reading of an unknown.
 */
export async function fetchMyVerificationStatus(): Promise<VerificationStatus | null> {
  try {
    const { data, error } = await supabase.rpc("my_verification_status");
    if (error || !data) return null;
    return normalise(data as RpcStatus);
  } catch {
    return null;
  }
}

/** Whether this deployment can do verification at all, for copy that must not
 *  sell something the server will refuse. */
export async function verificationAvailable(): Promise<boolean> {
  try {
    const { error } = await supabase.rpc("my_verification_status");
    if (!error) return true;
    return !MISSING_RPC.test(error.message ?? "") && error.code !== "42883" && error.code !== "PGRST202";
  } catch {
    return false;
  }
}

async function accessToken(): Promise<string | null> {
  try {
    const { data } = await authRequest("getSession", () => supabase.auth.getSession());
    return data.session?.access_token ?? null;
  } catch (error) {
    console.warn("[verification] could not read the session:", error);
    return null;
  }
}

/**
 * Apply for verification and pay the 600-coin review fee.
 *
 * Success means PENDING, always. The badge is switched on by a moderator, not
 * by this call, and the returned status is never written to `verified`.
 */
export async function applyForVerification(autoRenew = false): Promise<ApplyResult> {
  const token = await accessToken();
  if (!token) return { ok: false, error: "Sign in to apply for verification." };

  /* 1. The server route — the same request the web app sends. */
  let transportFailed = false;
  let unavailable = false;
  try {
    const response = await fetch(`${apiBase()}/api/verification/apply`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ auto_renew: autoRenew }),
    });

    const payload = (await response.json().catch(() => ({}))) as {
      success?: boolean;
      application_id?: string;
      status?: string;
      balance?: number;
      error?: string;
    };

    if (response.ok && payload.success && payload.application_id) {
      return {
        ok: true,
        applicationId: payload.application_id,
        ...(typeof payload.balance === "number" ? { balance: payload.balance } : {}),
      };
    }

    /* 402 is the wallet saying no, and it is the one failure with a clear
       next step — so it is typed rather than stringified. */
    if (response.status === 402) {
      return { ok: false, insufficientCoins: true, error: payload.error || "You don't have enough coins." };
    }
    if (response.status === 409) {
      const pending = /pending/i.test(payload.error ?? "");
      return {
        ok: false,
        alreadyPending: pending,
        alreadyVerified: !pending,
        error: payload.error || "You already have an open application.",
      };
    }
    if (response.status === 503) {
      unavailable = true;
    } else if (response.status !== 500) {
      /* Any other answered status is a real answer about this application. */
      return { ok: false, error: payload.error || "Your application could not be submitted. You have not been charged." };
    }
  } catch {
    transportFailed = true;
  }

  /* 2. Fallback: the deployed route is unreachable (offline or not deployed).
        The RPC is atomic on its own and granted to authenticated users, so it
        is a safe second path — and note it is never reached after the server
        has answered about an application. */
  if (!transportFailed && !unavailable) {
    return { ok: false, error: "Your application could not be submitted. You have not been charged." };
  }

  try {
    const {
      data: { user },
    } = await authRequest("getUser", () => supabase.auth.getUser());
    if (!user) return { ok: false, error: "Sign in to apply for verification." };

    const { data, error } = await supabase.rpc("purchase_verification_application", {
      target_user: user.id,
      auto_renew: autoRenew,
    } as never);

    if (error) {
      if (MISSING_RPC.test(error.message ?? "") || error.code === "42883" || error.code === "PGRST202") {
        return { ok: false, unavailable: true, error: "Verification isn't available on this server yet." };
      }
      return { ok: false, error: error.message || "Your application could not be submitted. You have not been charged." };
    }

    const result = (data ?? {}) as {
      success?: boolean;
      error?: string;
      application_id?: string;
      balance?: number;
    };

    if (!result.success || !result.application_id) {
      if (result.error === "insufficient_coins") {
        return { ok: false, insufficientCoins: true, error: "You don't have enough coins. Top up in the coin store." };
      }
      if (result.error === "already_pending") {
        return { ok: false, alreadyPending: true, error: "You already have a verification application under review." };
      }
      if (result.error === "account_too_new") {
        return { ok: false, error: "Your account must be at least one month old to apply for verification. No coins were charged." };
      }
      if (result.error === "already_verified") {
        return { ok: false, alreadyVerified: true, error: "You already have an active verified badge." };
      }
      return { ok: false, error: "Your application could not be submitted. You have not been charged." };
    }

    return {
      ok: true,
      applicationId: result.application_id,
      ...(typeof result.balance === "number" ? { balance: result.balance } : {}),
    };
  } catch {
    return { ok: false, error: "Couldn't reach Whisper. Check your connection and try again." };
  }
}

/** Flip auto-renew for the current (or next) badge. Server-writable only. */
export async function setVerificationAutoRenew(enabled: boolean): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("set_verification_auto_renew", { enabled } as never);
    if (error) return false;
    return (data as { success?: boolean } | null)?.success === true;
  } catch {
    return false;
  }
}

/** Whether another account (by username) is verified right now — for /u. */
export async function fetchProfileVerified(username: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.rpc("profile_is_verified_by_username", { uname: username });
    if (error) return false;
    return data === true;
  } catch {
    return false;
  }
}
