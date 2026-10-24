import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { consume, rateLimitedResponse } from "@/lib/apiGuard";
import { sweepExpiredVerificationsSoon } from "@/lib/serverVerificationSweep";

/**
 * Applying for Whisper verification — 600 coins buys a REVIEW, never a badge.
 *
 * Everything money-flavored happens inside the SECURITY DEFINER RPC
 * `purchase_verification_application` (migration 202610240001): existence
 * check, minimum-account-age check, no-active-verification check,
 * no-pending-application check, the 600
 * coin debit, the application row, the ledger row and the "submitted"
 * notification — one atomic transaction. This route only authenticates the
 * session and translates the RPC's structured result into the app's error
 * voice.
 *
 * The client never touches coins here: it sends no amount and no balance. The
 * only body field is `auto_renew` (boolean) — the user's preference for
 * automatically re-applying (and re-paying) when the badge expires.
 */

const HUMAN_ERRORS: Record<string, { message: string; status: number }> = {
  insufficient_coins: {
    message: "You don't have enough coins. Top up in the coin store.",
    status: 402,
  },
  already_pending: {
    message: "You already have a verification application under review.",
    status: 409,
  },
  already_verified: {
    message: "You already have an active verified badge.",
    status: 409,
  },
  account_too_new: {
    message: "Your account must be at least one month old to apply for verification. No coins were charged.",
    status: 403,
  },
  user_not_found: {
    message: "Your profile could not be found. Please sign in again.",
    status: 401,
  },
  unauthorized: { message: "Not authenticated.", status: 401 },
};

type RpcResult = {
  success?: boolean;
  error?: string;
  application_id?: string;
  status?: string;
  balance?: number;
};

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
    }
    const accessToken = authHeader.slice("Bearer ".length);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) {
      console.error("[verification/apply] Supabase env is not configured.");
      return NextResponse.json({ error: "Server not configured." }, { status: 500 });
    }

    const verifier = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const {
      data: { user },
      error: userError,
    } = await verifier.auth.getUser(accessToken);

    if (userError || !user) {
      return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    }

    /* No cron on this deployment: the expiry sweep rides on traffic. */
    sweepExpiredVerificationsSoon();

    /* Anti-abuse floor only — the product cooldown does not apply to applying.
       Five attempts per ten minutes is far beyond a double-click and far short
       of a scripted hammer on the wallet RPC. */
    const guard = await consume("verification-apply", `u:${user.id}`, 5, 10 * 60_000);
    if (guard) return rateLimitedResponse(guard);

    /* Bound to the caller's JWT: inside the RPC, auth.uid() IS this user, and
       the RPC refuses any user_id that does not match it. */
    const asUser = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });

    /* `target_user`, not `user_id`: the RPC's argument was renamed in
       202609170002 because the old name collided with the columns it was
       compared against. PostgREST resolves an RPC by argument NAME, so this
       key has to match the SQL signature exactly. */
    let autoRenew = false;
    try {
      const body = (await req.json().catch(() => ({}))) as { auto_renew?: unknown };
      autoRenew = body?.auto_renew === true;
    } catch {
      autoRenew = false;
    }

    const { data, error } = await asUser.rpc("purchase_verification_application", {
      target_user: user.id,
      auto_renew: autoRenew,
    });

    if (error) {
      const missing =
        error.code === "42883" ||
        error.code === "PGRST202" ||
        /does not exist|could not find the function/i.test(error.message ?? "");
      if (missing) {
        return NextResponse.json(
          { error: "Verification applications aren't available on this server yet." },
          { status: 503 }
        );
      }
      console.error("[verification/apply] RPC failed:", error.message);
      return NextResponse.json(
        { error: "Your application could not be submitted. You have not been charged." },
        { status: 500 }
      );
    }

    const result = (data ?? {}) as RpcResult;
    if (!result.success) {
      const mapped = HUMAN_ERRORS[result.error ?? ""] ?? {
        message: "Your application could not be submitted. You have not been charged.",
        status: 500,
      };
      return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    }

    /* Pending — NEVER "verified". The badge stays off until a moderator acts. */
    return NextResponse.json({
      success: true,
      application_id: result.application_id,
      status: "pending",
      auto_renew: autoRenew,
      ...(typeof result.balance === "number" ? { balance: result.balance } : {}),
    });
  } catch (err) {
    console.error("[verification/apply] route error:", err);
    return NextResponse.json({ error: "Server error." }, { status: 500 });
  }
}
