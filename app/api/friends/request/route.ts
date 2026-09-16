import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { checkActionCooldown, rateLimitedJson } from "@/lib/serverRateLimit";

/**
 * Sending a friend request — the rate-limited path.
 *
 * The cooldown lives in `public.rate_limits` (migration 202609160001): five
 * requests per rolling ten minutes, then a hard 2-minute block. The server
 * computes the remaining seconds; clients only display the countdown. Nothing
 * is stored in React state, localStorage or cookies.
 *
 * The actual insert still flows through the existing `send_friend_request`
 * SECURITY DEFINER RPC under the caller's own JWT — self-requests, blocked
 * pairs, duplicate pendings and missing recipients are all refused there, at
 * the database, where a hand-crafted request cannot route around them.
 *
 * On the wire when cooling down (per spec):
 *   HTTP 429 { "error": "rate_limited", "retry_after_seconds": 120 }
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(req: NextRequest) {
  try {
    let body: unknown = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const recipientId = String((body as { recipientId?: unknown })?.recipientId ?? "").trim();
    if (!UUID_RE.test(recipientId)) {
      return NextResponse.json({ error: "That person could not be found." }, { status: 400 });
    }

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

    if (recipientId === user.id) {
      return NextResponse.json({ error: "You cannot send a friend request to yourself." }, { status: 400 });
    }

    /* THE cooldown. Consumed BEFORE the insert attempt, so a blocked attempt
       counts against nothing but the clock. */
    const cooldown = await checkActionCooldown(user.id, "friend_request");
    if (!cooldown.allowed) {
      return rateLimitedJson(cooldown.retryAfterSeconds);
    }

    const asUser = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });

    const { data, error } = await asUser.rpc("send_friend_request", {
      target_user_id: recipientId,
    });

    if (error) {
      const message = error.message ?? "";
      if (/cannot add yourself/i.test(message)) {
        return NextResponse.json({ error: "You cannot send a friend request to yourself." }, { status: 400 });
      }
      if (/user not found/i.test(message)) {
        return NextResponse.json({ error: "That person could not be found." }, { status: 404 });
      }
      if (/cannot send request/i.test(message)) {
        return NextResponse.json({ error: "You can't connect with this person right now." }, { status: 403 });
      }
      if (/already/i.test(message) || error.code === "23505") {
        return NextResponse.json(
          { error: "A friend request already exists between you two." },
          { status: 409 }
        );
      }
      console.error("[friends/request] RPC failed:", message);
      return NextResponse.json({ error: "Friend request failed. Please try again." }, { status: 500 });
    }

    return NextResponse.json({ success: true, request_id: data ?? null });
  } catch (err) {
    console.error("[friends/request] route error:", err);
    return NextResponse.json({ error: "Server error." }, { status: 500 });
  }
}
