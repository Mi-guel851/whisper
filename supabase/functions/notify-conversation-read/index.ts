import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { androidDataOnlyNode, androidPushData } from "../_shared/pushPayload.ts";
import { fcmAccessToken, pruneTokens, sendFcm } from "../_shared/fcm.ts";
import { isServiceRoleRequest, unauthorizedResponse } from "../_shared/serviceRole.ts";

/**
 * CROSS-DEVICE READ RECONCILIATION.
 *
 * WhatsApp and Telegram retire a conversation's notification on every device the
 * user owns the moment they read it somewhere. Whisper read state is already
 * server-side (`direct_messages.read_at` plus the conversation's read stamp), so
 * the server knows when a conversation has been read — but nothing told the
 * user's OTHER devices, which kept showing an alert for a chat that was already
 * read on the phone in their hand. That is the "stale notification" a user sees
 * in the morning: an unread-looking row they already answered on another device.
 *
 * The database trigger (`public.deliver_message_read_dismissal`, migration
 * 202610140003) calls this function whenever a conversation's read stamp moves.
 * It sends a SILENT data-only push — no title, no body, no sound — whose only
 * job is to make the receiving device dismiss the notification it already has
 * under that conversation's tag. Nothing is presented, nothing is marked read
 * on the device, and a device that has no such notification does nothing at all.
 *
 * WHY IT IS LIMITED TO THE EXPO CLIENT
 *
 * The dismissal is executed by the receiving app's own FCM hook, which matches
 * `data.action`. The Capacitor wrapper ships its own renderer, which understands
 * `action=cancel` for calls and nothing else: sending it a packet it would treat
 * as an ordinary notification would draw an empty row. So the query names
 * `client_kind = 'expo'` explicitly, exactly like the call-cancellation path in
 * notify-on-notification. If the discriminator column is missing (an older
 * deployment), the function does nothing rather than risk a phantom row.
 *
 * WHAT IT CANNOT DO
 *
 * It cannot clear a notification the user has already dismissed, and it cannot
 * reach a device that is offline — FCM drops the packet at the TTL. Both are
 * fine: the device's own next read refresh reconciles the unread count.
 */

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async (req) => {
  try {
    /* Database-only: the trigger posts this with the service role key. */
    if (!(await isServiceRoleRequest(req))) return unauthorizedResponse();

    const payload = await req.json().catch(() => ({}));
    const userId = String(payload?.user_id ?? "").trim().toLowerCase();
    const conversationId = String(payload?.conversation_id ?? "").trim().toLowerCase();

    /* Both ids come from a database row, and both are still validated: a
       malformed id would become a notification tag, and a tag is how a device
       finds the row to dismiss. */
    if (!UUID_RE.test(userId) || !UUID_RE.test(conversationId)) {
      return new Response(JSON.stringify({ error: "missing or malformed target" }), { status: 400 });
    }

    const tokenResult = await supabase
      .from("device_tokens")
      .select("fcm_token")
      .eq("user_id", userId)
      .eq("platform", "android")
      .eq("client_kind", "expo");

    if (tokenResult.error) {
      // Fail closed: without the discriminator the other Android client would
      // render this packet as a notification instead of dismissing one.
      if (
        tokenResult.error.code === "42703" ||
        /client_kind/i.test(tokenResult.error.message ?? "")
      ) {
        return new Response(JSON.stringify({ skipped: "client kind unavailable" }), { status: 200 });
      }
      throw tokenResult.error;
    }

    const tokens = (tokenResult.data ?? []) as Array<{ fcm_token: string }>;
    if (tokens.length === 0) {
      return new Response(JSON.stringify({ skipped: "no Expo Android tokens" }), { status: 200 });
    }

    const accessToken = await fcmAccessToken();

    /* The same tag the message notification was posted under, so the receiving
       device dismisses exactly that conversation and nothing else. */
    const data = androidPushData({
      route: "message_read",
      title: "",
      body: "",
      tag: conversationId,
      extra: { action: "dismiss", conversationId },
    });

    const results = await Promise.all(
      tokens.map((token) =>
        sendFcm(accessToken, {
          token: token.fcm_token,
          data,
          android: androidDataOnlyNode({
            collapseKey: `message-read-${conversationId}`,
            ttl: "120s",
          }),
        })
      )
    );

    await pruneTokens(supabase, tokens, results);
    const sent = results.filter((result) => result.ok).length;
    console.log(`[notify-conversation-read] dismissed on ${sent}/${tokens.length} devices`);
    return new Response(JSON.stringify({ sent, failed: tokens.length - sent }), { status: 200 });
  } catch (error) {
    console.error("[notify-conversation-read] error:", error);
    return new Response(JSON.stringify({ error: String(error) }), { status: 500 });
  }
});
