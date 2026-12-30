import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  androidDataOnlyNode,
  androidPushData,
  categoryForRoute,
  generatedAvatarUrl,
  iosAlertNode,
  isAndroid,
  parseSoundPrefs,
  soundForRoute,
} from "../_shared/pushPayload.ts";
import { fcmAccessToken, pruneTokens, sendFcm } from "../_shared/fcm.ts";
import { isServiceRoleRequest, unauthorizedResponse } from "../_shared/serviceRole.ts";

const FCM_PROJECT_ID = Deno.env.get("FCM_PROJECT_ID")!;
const FCM_SERVICE_ACCOUNT_JSON = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SERVICE_ROLE_KEY") ?? "";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

Deno.serve(async (req) => {
  try {
    /* Caller gate: database-only (see _shared/serviceRole.ts). */
    if (!(await isServiceRoleRequest(req))) return unauthorizedResponse();
    const payload = await req.json();
    const event = payload.record; // friend_requests record
    const type = payload.type; // INSERT or UPDATE

    if (!event) {
      return new Response(JSON.stringify({ skipped: true }), { status: 200 });
    }

    let receiverId: string;
    let title: string;
    let body: string;
    let accepted = false;

    let actorId = "";
    if (type === "INSERT") {
      // New Friend Request
      receiverId = event.receiver_id;
      actorId = String(event.sender_id ?? "");
      title = "New Friend Request 🤝";
      body = "Someone wants to connect with you on Whisper!";
    } else if (type === "UPDATE" && event.status === "accepted") {
      // Accepted Friend Request (Notify the sender — the face is the accepter)
      accepted = true;
      receiverId = event.sender_id;
      actorId = String(event.receiver_id ?? "");
      title = "Request Accepted! ✨";
      body = "You are now friends with an anonymous user.";
    } else {
      return new Response(JSON.stringify({ skipped: "not a relevant event" }), { status: 200 });
    }

    /* ONE DELIVERY PATH, ENFORCED AT RUNTIME — same reasoning as the direct
     * message sender. `notify_friend_request_events` writes the
     * `notifications` row for a request (and for its acceptance), and
     * `notify-on-notification` pushes it idempotently. This older sender only
     * runs now if a legacy Dashboard webhook on `friend_requests` is still
     * configured; when the row already exists, sending again would be a second
     * alert for the same request. A failed lookup keeps the old behaviour. */
    const owned = await supabase
      .from("notifications")
      .select("id")
      .eq("user_id", receiverId)
      .eq("type", accepted ? "friend_request_accepted" : "friend_request")
      .eq("source_id", event.id)
      .limit(1)
      .maybeSingle();
    if (owned.data) {
      return new Response(
        JSON.stringify({ skipped: "already delivered by notify-on-notification" }),
        { status: 200 }
      );
    }

    // Check profile for notification preference
    const { data: profile } = await supabase
      .from("profiles")
      .select("push_notifications")
      .eq("id", receiverId)
      .single();

    // Null means "never opened the setting", which the rest of the app treats as
    // opted-in. Only an explicit false stops a push.
    if (profile?.push_notifications === false) {
      return new Response(JSON.stringify({ skipped: "user disabled notifications" }), { status: 200 });
    }

    // Get tokens
    const { data: initialTokens, error: tokenError } = await supabase
      .from("device_tokens")
      .select("fcm_token, platform, notification_sounds, custom_sound_version,direct_boot_ready")
      .eq("user_id", receiverId);
    let tokens = initialTokens;
    if (tokenError) {
      /* A database without the notification_sounds column must not stop pushes:
         retry on the columns that have always existed. Every device then uses
         its default channel. */
      console.warn("[push] sound choices unavailable; using the default channel");
      const fallback = await supabase
        .from("device_tokens")
        .select("fcm_token, platform")
        .eq("user_id", receiverId);
      tokens = fallback.data;
    }

    if (!tokens || tokens.length === 0) {
      return new Response(JSON.stringify({ skipped: "no device tokens" }), { status: 200 });
    }

    const accessToken = await fcmAccessToken();

    /* This sender only runs when no `notifications` row exists (the guard
       above skips otherwise), so there is no notificationId to stamp — the
       push names the request (`requestId`) and the app's action router
       resolves the owned row at tap time, or acts on the request directly.
       The actor key follows the metadata convention: a pending request names
       its sender; an acceptance names the accepter as `receiverId`, never as
       a sender — a sender key on the accepted notice is what used to make
       fallback renderers attach Accept / Decline to it. `route` sends a tap
       (and the generic View pill on the accepted notice) to Friends. */
    const extra: Record<string, unknown> = {
      type: "friend_request",
      event: accepted ? "accepted" : "requested",
      requestId: String(event.id ?? ""),
      route: "/friends",
      ...(actorId ? (accepted ? { receiverId: actorId } : { senderId: actorId }) : {}),
    };
    /* Accept / Decline for a pending request, generic View / Mark as read for
       the acceptance — the same decision Android's data bundle makes inside
       `androidPushData`, named here so iOS gets `aps.category` too. Without
       it an iPhone drew this alert with no pills at all. */
    const category = categoryForRoute("friend_request", extra);

    const results = await Promise.all(
      tokens.map((t: {
        fcm_token: string;
        direct_boot_ready?: boolean;
        platform?: string | null;
        notification_sounds?: unknown;
        /* The imported-file channel version (202610180004). */
        custom_sound_version?: number | null;
      }) =>
        sendFcm(accessToken, {
                token: t.fcm_token,
                /* Data-only on Android so the row carries the face of the
                   person behind the request, and so the Accept / Decline pair
                   stays attached to it. iOS keeps its alert. */
                ...(isAndroid(t.platform) ? {} : { notification: { title, body } }),
                data: androidPushData({
                  route: "friend_request",
                  sound: soundForRoute("friend_request", parseSoundPrefs(t.notification_sounds)),
                  customSoundVersion: t.custom_sound_version,
                  title,
                  body,
                  image: actorId ? generatedAvatarUrl(actorId) : null,
                  /* The request id is the shade row's identity, so settling
                     the request from its pills can retire exactly this row. */
                  tag: String(event.id ?? "") || null,
                  extra,
                }),
                ...(isAndroid(t.platform)
                  ? { android: androidDataOnlyNode({ collapseKey: `friend_request-${event.id ?? ""}`, directBootReady: t.direct_boot_ready === true }) }
                  : {}),
                /* The device's own sound, including Silence. A request is not
                   time-sensitive, so it keeps iOS's default interruption level. */
                apns: iosAlertNode({
                  title,
                  body,
                  category,
                  sound: soundForRoute("friend_request", parseSoundPrefs(t.notification_sounds)),
                }),
        })
      )
    );

    /* A token FCM says is unregistered is gone for good; a transient failure is
       left alone (see _shared/fcm.ts). */
    const pruned = await pruneTokens(
      supabase,
      tokens as Array<{ fcm_token: string }>,
      results
    );

    const failures = results.filter((result) => !result.ok);
    if (failures.length) {
      console.error(
        "[notify-friend-request] FCM rejected:",
        failures.map((failure) => `${failure.status}: ${failure.error.slice(0, 300)}`)
      );
    }

    return new Response(
      JSON.stringify({
        sent: results.filter((result) => result.ok).length,
        failed: failures.length,
        pruned,
      }),
      { status: 200 }
    );
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: String(err) }), { status: 500 });
  }
});
