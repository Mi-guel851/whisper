import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sweepExpiredVerificationsSoon } from "@/lib/serverVerificationSweep";

/**
 * The caller's own verification status and full application history.
 *
 * Runs the session-verified user's JWT against `my_verification_status()`,
 * which is a SECURITY DEFINER reader over columns the client roles cannot
 * SELECT directly. What comes back is exactly: am I verified right now, when
 * does it end, and what happened with each of my applications.
 *
 * The timestamp check is authoritative: `verified` is only true while
 * `verification_expires_at > now()`, even if a cleanup sweep has not run yet.
 */
export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) {
      return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
    }
    const accessToken = authHeader.slice("Bearer ".length);

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) {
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

    /* No cron on this deployment: the sweep rides on traffic instead. */
    sweepExpiredVerificationsSoon();

    const asUser = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });

    const { data, error } = await asUser.rpc("my_verification_status");

    if (error) {
      const missing =
        error.code === "42883" ||
        error.code === "PGRST202" ||
        /does not exist|could not find the function/i.test(error.message ?? "");
      if (missing) {
        return NextResponse.json(
          { error: "Verification isn't available on this server yet.", unavailable: true },
          { status: 503 }
        );
      }
      console.error("[verification/status] RPC failed:", error.message);
      return NextResponse.json({ error: "Could not load your verification status." }, { status: 500 });
    }

    return NextResponse.json(data ?? {});
  } catch (err) {
    console.error("[verification/status] route error:", err);
    return NextResponse.json({ error: "Server error." }, { status: 500 });
  }
}
