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
 * pairs, existing friendships and missing recipients are all refused there, at
 * the database, where a hand-crafted request cannot route around them.
 *
 * DUPLICATES ARE A NO-OP, NOT A REFUSAL (202610200002). A pair that already
 * has a pending request gets `{ success: true, duplicate: true }` with 200, so
 * the client can say "already sent" instead of inventing an error. The only
 * thing this route reports as `already` is a genuine friendship. The old
 * `23505 => "a friend request already exists"` catch-all is gone: it was
 * reporting notification-trigger failures as relation status, which cost two
 * releases of chat and friend requests.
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

    const asUser = createClient(supabaseUrl, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${accessToken}` } },
    });

    /* ALREADY PENDING IS NOT A FAILURE.
       The RPC is idempotent, so it would happily return the existing id — but
       the person who tapped "add friend" deserves to know a request is already
       waiting rather than be told a fresh one was sent. Asked before the
       cooldown is consumed: nothing new was sent, so nothing is charged. */
    const { data: existingPending } = await asUser
      .from("friend_requests")
      .select("id, sender_id")
      .eq("status", "pending")
      .or(
        `and(sender_id.eq.${user.id},receiver_id.eq.${recipientId}),and(sender_id.eq.${recipientId},receiver_id.eq.${user.id})`
      )
      .limit(1)
      .maybeSingle();

    if (existingPending?.id) {
      if (existingPending.sender_id === user.id) {
        return NextResponse.json({
          success: true,
          duplicate: true,
          request_id: existingPending.id,
        });
      }
      /* They asked first. Accepting is the only forward action, so point at it
         instead of pretending another request can be sent. */
      return NextResponse.json(
        {
          error: "They already sent you a friend request — accept it from your Friends page.",
          pending_incoming: true,
        },
        { status: 409 }
      );
    }

    /* THE cooldown. Consumed BEFORE the insert attempt, so a blocked attempt
       counts against nothing but the clock. */
    const cooldown = await checkActionCooldown(user.id, "friend_request");
    if (!cooldown.allowed) {
      return rateLimitedJson(cooldown.retryAfterSeconds);
    }

    const { data, error } = await asUser.rpc("send_friend_request", {
      target_user_id: recipientId,
    });

    if (error) {
      const message = error.message ?? "";
      const code = error.code ?? "";

      if (/not authenticated/i.test(message) || code === "28000") {
        return NextResponse.json({ error: "Your session has expired. Sign in again." }, { status: 401 });
      }
      if (/cannot add yourself/i.test(message)) {
        return NextResponse.json({ error: "You cannot send a friend request to yourself." }, { status: 400 });
      }
      if (/user not found/i.test(message)) {
        return NextResponse.json({ error: "That person could not be found." }, { status: 404 });
      }
      if (/cannot send request/i.test(message)) {
        return NextResponse.json({ error: "You can't connect with this person right now." }, { status: 403 });
      }
      /* A friendship is a real, honest refusal — and it is NOT the same thing
         as a pending request, which is what the old catch-all claimed. */
      if (/already friends/i.test(message)) {
        return NextResponse.json(
          { error: "You're already friends with this person." },
          { status: 409 }
        );
      }
      /* The 23505 that remains possible is `friend_requests_pending_unique`:
         a request was committed between the check above and the insert (two
         devices, two taps). That is the desired end state, not an error. Any
         OTHER unique violation is a database fault and must never be dressed
         up as "a request already exists" — that misdirection is exactly what
         hid the notification-trigger failure this release fixes. */
      if (code === "23505" && /friend_requests/i.test(message)) {
        return NextResponse.json({ success: true, duplicate: true, request_id: null });
      }
      if (/request not saved/i.test(message)) {
        console.error("[friends/request] race lost a pending row:", message);
        return NextResponse.json({ error: "Friend request failed. Please try again." }, { status: 409 });
      }

      console.error("[friends/request] RPC failed:", code, message);
      return NextResponse.json({ error: "Friend request failed. Please try again." }, { status: 500 });
    }

    return NextResponse.json({ success: true, request_id: data ?? null });
  } catch (err) {
    console.error("[friends/request] route error:", err);
    return NextResponse.json({ error: "Server error." }, { status: 500 });
  }
}
