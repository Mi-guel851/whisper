import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Product cooldowns for the two rate-limited actions: friend requests and
 * public-feed posting.
 *
 * State lives in `public.rate_limits` (migration 202609160001) — never in
 * React state, localStorage or cookies — so a cooldown follows the account
 * across devices, tabs and serverless instances. The server computes the
 * remaining seconds; the client only ever displays them.
 *
 * Shape on the wire when blocked (per spec):
 *
 *   HTTP 429  { "error": "rate_limited", "retry_after_seconds": 120 }
 */

export type ActionKey = "friend_request" | "feed_post";

export type CooldownVerdict =
  | { allowed: true }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Consume one attempt of `action` for `userId`. Returns the verdict; never
 * throws. If the limiter RPC is unavailable (migration not yet applied) the
 * action degrades to ALLOWED with a loud log — a missing migration should
 * cost the product its pacing, not its posting.
 */
export async function checkActionCooldown(
  userId: string,
  action: ActionKey
): Promise<CooldownVerdict> {
  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin.rpc("consume_action_rate_limit", {
      p_user: userId,
      p_action: action,
    });

    if (error) {
      const missing =
        error.code === "42883" ||
        error.code === "PGRST202" ||
        /does not exist|could not find the function/i.test(error.message ?? "");
      if (missing) {
        console.error(
          `[rateLimit] consume_action_rate_limit missing for action "${action}" — apply supabase/migrations/202609160001_verification_and_moderation.sql. Allowing without cooldown.`
        );
        return { allowed: true };
      }
      console.error(`[rateLimit] limiter error for "${action}":`, error.message);
      return { allowed: true };
    }

    const verdict = (data ?? {}) as { allowed?: boolean; retry_after_seconds?: number };
    if (verdict.allowed === true) return { allowed: true };

    const seconds =
      typeof verdict.retry_after_seconds === "number" && verdict.retry_after_seconds > 0
        ? Math.ceil(verdict.retry_after_seconds)
        : 120;
    return { allowed: false, retryAfterSeconds: seconds };
  } catch (err) {
    console.error(
      `[rateLimit] limiter unavailable for "${action}":`,
      err instanceof Error ? err.message : String(err)
    );
    return { allowed: true };
  }
}

/** The standard 429 for a tripped cooldown. */
export function rateLimitedJson(retryAfterSeconds: number): NextResponse {
  return NextResponse.json(
    { error: "rate_limited", retry_after_seconds: retryAfterSeconds },
    {
      status: 429,
      headers: {
        "Retry-After": String(retryAfterSeconds),
        "Cache-Control": "no-store",
      },
    }
  );
}

export { formatCooldown } from "./cooldownText";
