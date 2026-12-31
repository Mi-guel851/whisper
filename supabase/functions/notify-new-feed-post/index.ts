import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  androidDataOnlyNode,
  androidPushData,
  categoryForRoute,
  iosAlertNode,
  isAndroid,
  parseSoundPrefs,
  soundForRoute,
} from "../_shared/pushPayload.ts";
import { incomingLogLine } from "../_shared/logSafety.ts";
import { fcmAccessToken, pruneTokens, sendFcm } from "../_shared/fcm.ts";
import { isServiceRoleRequest, unauthorizedResponse } from "../_shared/serviceRole.ts";

const supabase = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY")!
);

const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

Deno.serve(async (request) => {
  try {
    /* Caller gate: database-only (see _shared/serviceRole.ts). The recipient list
       arrives in the body, so an ungated endpoint would let any signed-in user
       notify any set of accounts with text of their choosing. */
    if (!(await isServiceRoleRequest(request))) return unauthorizedResponse();

    const payload = await request.json();
    /* Identity only: `preview` is the post's own words, and a feed post is as
       private as anything else until its author chose to publish it. */
    console.log(incomingLogLine("[notify-new-feed-post]", payload));

    const postId = String(payload?.post_id ?? payload?.record?.id ?? "");
    /* No author identity is read or forwarded: a friend-post alert is an
       anonymous feed event, so there is no actor face in the shade even
       for a non-anonymous post. Any author_id an older database payload
       still carries is deliberately ignored. */
    const notificationIdByUser = new Map<string, string>();
    if (Array.isArray(payload?.notifications)) {
      for (const entry of payload.notifications) {
        const userId = String(entry?.user_id ?? "").toLowerCase();
        const notificationId = String(entry?.notification_id ?? "");
        if (UUID_RE.test(userId) && UUID_RE.test(notificationId)) {
          notificationIdByUser.set(userId, notificationId);
        }
      }
    }
    const preview =
      typeof payload?.preview === "string" && payload.preview.trim()
        ? payload.preview.trim().slice(0, 120)
        : typeof payload?.record?.body === "string"
        ? payload.record.body.trim().slice(0, 120)
        : "A friend shared something on the Whisper public feed.";

    const rawRecipients = Array.isArray(payload?.recipients) ? payload.recipients : [];
    const recipients = [...new Set(rawRecipients.map((id: unknown) => String(id).toLowerCase()))]
      .filter((id: string) => UUID_RE.test(id))
      .slice(0, 200);

    if (!postId || !recipients.length) {
      console.log("[notify-new-feed-post] skipped — no recipients or postId");
      return new Response(JSON.stringify({ skipped: "no explicit recipients" }), { status: 200 });
    }

    let { data: tokens, error: tokenError } = await supabase
      .from("device_tokens")
      .select("fcm_token,user_id,platform,notification_sounds,custom_sound_version,direct_boot_ready")
      .in("user_id", recipients);
    if (tokenError) {
      /* A database without the sound columns must not stop a feed push: retry on
         what has always existed, and every device uses its default channel. */
      console.warn("[push] sound choices unavailable; using the default channel");
      ({ data: tokens, error: tokenError } = await supabase
        .from("device_tokens")
        .select("fcm_token,user_id,platform")
        .in("user_id", recipients));
    }

    if (tokenError) {
      console.error("[notify-new-feed-post] device_tokens read failed:", tokenError.message);
      return new Response(JSON.stringify({ error: "token lookup failed" }), { status: 500 });
    }

    if (!tokens?.length) {
      return new Response(JSON.stringify({ skipped: "no device tokens" }), { status: 200 });
    }

    const fcmToken = await fcmAccessToken();
    if (!fcmToken) {
      console.error("[notify-new-feed-post] FCM auth failed");
      return new Response(JSON.stringify({ error: "fcm auth failed" }), { status: 500 });
    }

    const outcomes: Array<{ ok: boolean; stale: boolean; status: number; error: string }> = [];

    await Promise.all(
      tokens.map(async (row: {
        fcm_token: string;
        direct_boot_ready?: boolean;
        user_id: string;
        platform?: string | null;
        notification_sounds?: unknown;
        custom_sound_version?: unknown;
      }) => {
        const title = "A friend posted 📣";
        /* The device's own choice for public activity, exactly as a message push
           honours it — Silence must be silent here too. */
        const sound = soundForRoute("feed", parseSoundPrefs(row.notification_sounds));
        const outcome = await sendFcm(fcmToken, {
          token: row.fcm_token,
          /* Data-only on Android: the author's face replaces the launcher mark
             in the large-icon slot, which the system renderer never fills in. */
          ...(isAndroid(row.platform) ? {} : { notification: { title, body: preview } }),
          data: androidPushData({
            route: "feed",
            sound,
            customSoundVersion: row.custom_sound_version,
            title,
            body: preview,
            image: null,
            extra: {
              type: "feed",
              post_id: postId,
              postId,
              route: `/public-feed?post=${postId}`,
              /* The recipient's own notification row, so Mark as read
                 stamps it and the tap opens this post. */
              ...(notificationIdByUser.get(String(row.user_id).toLowerCase())
                ? { notificationId: notificationIdByUser.get(String(row.user_id).toLowerCase()) }
                : {}),
            },
          }),
          ...(isAndroid(row.platform)
            ? { android: androidDataOnlyNode({ collapseKey: `feed-post-${postId}`, directBootReady: row.direct_boot_ready === true }) }
            : {}),
          apns: iosAlertNode({ title, body: preview, sound, category: categoryForRoute("feed") }),
        });
        outcomes.push(outcome);
      })
    );

    const sent = outcomes.filter((outcome) => outcome.ok).length;
    const failed = outcomes.length - sent;
    const pruned = await pruneTokens(supabase, tokens, outcomes);

    console.log(`[notify-new-feed-post] sent:${sent} failed:${failed} pruned:${pruned}`);
    return new Response(
      JSON.stringify({ sent, failed, pruned, audience: recipients.length }),
      { status: 200 }
    );
  } catch (error) {
    console.error("[notify-new-feed-post] error:", error);
    return new Response(JSON.stringify({ error: String(error) }), { status: 500 });
  }
});
