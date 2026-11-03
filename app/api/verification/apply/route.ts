import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { consume, rateLimitedResponse } from "@/lib/apiGuard";
import { sweepExpiredVerificationsSoon } from "@/lib/serverVerificationSweep";

/** Free, membership-backed verification application. The RPC is atomic and
 * idempotent; payment never grants a badge and no coins are debited here. */
const HUMAN_ERRORS: Record<string, { message: string; status: number }> = {
  already_pending: { message: "You already have a verification application under review.", status: 409 },
  already_verified: { message: "You already have an active badge of this type.", status: 409 },
  not_eligible: { message: "A few eligibility steps still need attention. No coins were charged.", status: 403 },
  invalid_arguments: { message: "Choose Blue or White verification and try again.", status: 400 },
  unauthorized: { message: "Not authenticated.", status: 401 },
};

export async function POST(req: NextRequest) {
  try {
    const authHeader = req.headers.get("authorization");
    if (!authHeader?.startsWith("Bearer ")) return NextResponse.json({ error: "Not authenticated." }, { status: 401 });
    const accessToken = authHeader.slice("Bearer ".length);
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!supabaseUrl || !anonKey) return NextResponse.json({ error: "Server not configured." }, { status: 500 });
    const verifier = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: { user }, error: userError } = await verifier.auth.getUser(accessToken);
    if (userError || !user) return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
    sweepExpiredVerificationsSoon();
    const guard = await consume("verification-apply", `u:${user.id}`, 10, 10 * 60_000);
    if (guard) return rateLimitedResponse(guard);
    const body = (await req.json().catch(() => ({}))) as { badge?: unknown; request_key?: unknown };
    const badge = body.badge === "white" ? "white" : body.badge === "blue" ? "blue" : null;
    const requestKey = typeof body.request_key === "string" ? body.request_key : null;
    if (!badge || !requestKey || requestKey.length < 8 || requestKey.length > 128) {
      return NextResponse.json({ error: "A badge type and stable request key are required." }, { status: 400 });
    }
    const asUser = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${accessToken}` } } });
    const { data, error } = await asUser.rpc("apply_member_verification", { p_badge: badge, p_request_key: requestKey });
    if (error) {
      const missing = error.code === "42883" || error.code === "PGRST202" || /does not exist|could not find the function/i.test(error.message ?? "");
      if (missing) return NextResponse.json({ error: "Membership verification isn't available on this server yet." }, { status: 503 });
      console.error("[verification/apply] RPC failed:", error.message);
      return NextResponse.json({ error: "Your application could not be submitted. No coins were charged." }, { status: 500 });
    }
    const result = (data ?? {}) as { success?: boolean; error?: string; application_id?: string; replayed?: boolean };
    if (!result.success) {
      const mapped = HUMAN_ERRORS[result.error ?? ""] ?? { message: "Your application could not be submitted. No coins were charged.", status: 500 };
      return NextResponse.json({ error: mapped.message }, { status: mapped.status });
    }
    return NextResponse.json({ success: true, application_id: result.application_id, status: "pending", coins_charged: 0, replayed: Boolean(result.replayed) });
  } catch (err) {
    console.error("[verification/apply] route error:", err);
    return NextResponse.json({ error: "Server error." }, { status: 500 });
  }
}
