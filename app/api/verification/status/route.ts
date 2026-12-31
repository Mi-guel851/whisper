import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { sweepExpiredVerificationsSoon } from "@/lib/serverVerificationSweep";

/** Own verification state, including typed badges and membership progress. The
 * legacy camelCase fields are retained for older profile consumers. */
export async function GET(req: NextRequest) {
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
    const asUser = createClient(supabaseUrl, anonKey, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${accessToken}` } } });
    const { data, error } = await asUser.rpc("my_member_verification");
    if (error) {
      const missing = error.code === "42883" || error.code === "PGRST202" || /does not exist|could not find the function/i.test(error.message ?? "");
      if (missing) return NextResponse.json({ error: "Verification isn't available on this server yet.", unavailable: true }, { status: 503 });
      return NextResponse.json({ error: "Could not load your verification status." }, { status: 500 });
    }
    const member = data as { badge?: string | null; badges?: { badge_type: string; status: string; expires_at: string }[]; applications?: unknown[] } | null;
    const active = member?.badges?.find(b => b.badge_type === member.badge && b.status === "active" &&
      (b.expires_at === "infinity" || new Date(b.expires_at).getTime() > Date.now()));
    const badge = member?.badge === "official" || member?.badge === "white" ? member.badge : member?.badge ? "blue" : null;
    return NextResponse.json({ ...(member ?? {}), verified: Boolean(badge && active), badge: badge && active ? badge : null,
      expires_at: active?.expires_at ?? null, expiresAt: active?.expires_at ?? null, auto_renew: false,
      latest: member?.applications?.[0] ?? null, history: member?.applications ?? [], member });
  } catch (err) {
    console.error("[verification/status] route error:", err);
    return NextResponse.json({ error: "Server error." }, { status: 500 });
  }
}
