import { unreadMessageSnapshot } from "../_shared/messageSnapshot.ts";
import { readPushDeviceTokens } from "../_shared/deviceTokens.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  androidDataOnlyNode,
  androidPushData,
  anonymousName,
  generatedAvatarUrl,
  iosAlertNode,
  usesAndroidRenderer,
  MESSAGE_CATEGORY_ID,
  parseSoundPrefs,
  soundForRoute,
} from "../_shared/pushPayload.ts";
import { GENERIC_MESSAGE_BODY, messageAlertFor, previewModesByToken } from "../_shared/messagePreview.ts";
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
    const message = payload.record;

    if (!message) {
      return new Response(JSON.stringify({ skipped: true }), { status: 200 });
    }

    const senderId = message.sender_id;
    const conversationId = message.conversation_id;

    // 1. Get conversation to find the recipient
    const { data: convo, error: convoError } = await supabase
      .from("conversations")
      .select("user_a, user_b")
      .eq("id", conversationId)
      .single();

    if (convoError || !convo) {
      return new Response(JSON.stringify({ error: "conversation not found" }), { status: 200 });
    }

    if (senderId !== convo.user_a && senderId !== convo.user_b) {
      return new Response(JSON.stringify({ skipped: "invalid sender" }), { status: 200 });
    }
    const receiverId = convo.user_a === senderId ? convo.user_b : convo.user_a;

    /* ONE DELIVERY PATH, ENFORCED AT RUNTIME (not just in a migration note).
     *
     * Since 202608190003 the DM alert is a `public.notifications` row written by
     * `notify_new_direct_message` and pushed by `deliver_notification_push` ->
     * `notify-on-notification`, which is idempotent per row. This function is the
     * older sender, kept deployed because a Dashboard "Database Webhook" on
     * `direct_messages` is configured outside the repo and cannot be deleted by a
     * migration. If such a webhook is still alive, BOTH paths fire and the phone
     * buzzes twice for one message.
     *
     * The database row is the arbiter: if the unified path already recorded an
     * alert for this message id, this invocation is a duplicate and must not
     * send. A lookup that fails does NOT skip — a project mid-migration keeps the
     * old behaviour rather than going silent. */
    const owned = await supabase
      .from("notifications")
      .select("id")
      .eq("user_id", receiverId)
      .eq("type", "message")
      .eq("source_id", message.id)
      .limit(1)
      .maybeSingle();
    if (owned.data) {
      return new Response(
        JSON.stringify({ skipped: "already delivered by notify-on-notification" }),
        { status: 200 }
      );
    }

    // 2. Check push notification preference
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
    const { data: muted, error: muteError } = await supabase.from("muted_conversations")
      .select("conversation_id").eq("user_id", receiverId)
      .eq("conversation_id", conversationId).gt("muted_until", new Date().toISOString()).maybeSingle();
    if (muteError) console.warn("[push] mute preference unavailable:", muteError.message);
    if (muted) return new Response(JSON.stringify({ skipped: "chat muted" }), { status: 200 });

    // 3. Get FCM tokens
    const tokens = await readPushDeviceTokens(supabase, receiverId);

    if (!tokens || tokens.length === 0) {
      return new Response(JSON.stringify({ skipped: "no device tokens" }), { status: 200 });
    }

    // 4. Build notification body
    const accessToken = await fcmAccessToken();

    /* The text is the candidate body. messageAlertFor decides per device whether
       it may be sent: Full (the product default) sends it, Sender only and
       Hidden never do. A photo or voice note is not text and gets its label. */
    const body = message.image_path
      ? "📷 Sent you a photo"
      : message.audio_path
      ? "🎙️ Sent you a voice note"
      : (message.content || GENERIC_MESSAGE_BODY).slice(0, 120);

    const previewModes = await previewModesByToken(supabase, String(receiverId));

    const { data: senderProfile } = await supabase.from("profiles")
      .select("anon_name").eq("id", senderId).maybeSingle();
    /* Only stored handles are unique. A missing profile gets a generic label;
       never synthesize an unregistered identity on a lock screen. */
    const senderName = String(senderProfile?.anon_name || (senderId ? anonymousName(String(senderId)) : "Someone"));
    /* The face the chat itself draws for this sender — one hash, one style
       list, shared with the app through _shared/pushPayload. */
    const senderAvatar = senderId ? generatedAvatarUrl(String(senderId)) : "";
    const unread = await unreadMessageSnapshot(supabase, receiverId, conversationId, senderId).catch(() => null);
    // 5. Send FCM push to all devices
    const results = await Promise.all(
      tokens.map((t: {
      fcm_token: string;
        direct_boot_ready?: boolean;
      platform?: string | null;
      notification_sounds?: unknown;
      /* The imported-file channel version (202610180004): a "custom" choice
         routes to <stem>_custom_v<N> only when this device holds a file. */
      custom_sound_version?: number | null;
    }) => {
        const alert = messageAlertFor(previewModes.get(t.fcm_token), {
          senderName,
          messageText: body,
          senderAvatar: senderAvatar || null,
        });
        return sendFcm(accessToken, {
              message: {
                token: t.fcm_token,
                /* Type first, then the branch: Android is delivered data-only
                   so the app can draw the sender's face and the Reply / Mark as
                   read / Mute buttons; iOS keeps its alert. `data` is the same
                   for both, so a tap resolves identically either way. */
                /* Was "direct_message", which FCMMessagingService matches
                   against nothing — so every inbox push landed on the default
                   channel and its tap opened the dashboard instead of the
                   conversation. "message" is the value that switch expects. */
                ...(usesAndroidRenderer(t.platform)
                  ? {
                      data: androidPushData({
                        route: "message",
                        sound: soundForRoute("message", parseSoundPrefs(t.notification_sounds)),
                        customSoundVersion: t.custom_sound_version,
                        title: alert.title,
                        body: alert.body,
                        image: alert.image,
                        tag: String(conversationId ?? ""),
                        extra: {
                          conversationId: String(conversationId ?? ""),
                          messageId: String(message.id ?? ""),
                          message_id: String(message.id ?? ""),
                          ...(unread ? { unread_count: String(unread.count),
                            ...(previewModes.get(t.fcm_token) === "full" ? { unread_messages: JSON.stringify(unread.messages) } : {}) } : {}),
                          senderId: String(senderId ?? ""),
                        },
                      }),
                      android: androidDataOnlyNode({
                        collapseKey: `message-${conversationId ?? message.id}`,
                        directBootReady: t.direct_boot_ready === true,
                      }),
                    }
                  : {
                      notification: { title: alert.title, body: alert.body },
                      data: androidPushData({
                        route: "message",
                        sound: soundForRoute("message", parseSoundPrefs(t.notification_sounds)),
                        customSoundVersion: t.custom_sound_version,
                        title: alert.title,
                        body: alert.body,
                        image: alert.image,
                        tag: String(conversationId ?? ""),
                        extra: {
                          conversationId: String(conversationId ?? ""),
                          messageId: String(message.id ?? ""),
                          message_id: String(message.id ?? ""),
                          ...(unread ? { unread_count: String(unread.count),
                            ...(previewModes.get(t.fcm_token) === "full" ? { unread_messages: JSON.stringify(unread.messages) } : {}) } : {}),
                          senderId: String(senderId ?? ""),
                        },
                      }),
                    }),
                /* iOS parity with the unified sender: the device's own sound
                   (Silence stays silent), and the chat is one thread. */
                apns: iosAlertNode({
                  title: alert.title,
                  body: alert.body,
                  category: MESSAGE_CATEGORY_ID,
                  sound: soundForRoute("message", parseSoundPrefs(t.notification_sounds)),
                  threadId: conversationId ? String(conversationId) : null,
                }),
              },
        });
      })
    );

    /* A token FCM reports as permanently unregistered is a device that will never
       receive anything again (uninstalled, data cleared, restored to a new
       install). It is removed so it stops counting as a delivery target. A
       transient failure was already retried once inside `sendOne` and is left
       alone afterwards: deleting a live token over a 500 would silently mute a
       working phone. */
    const pruned = await pruneTokens(supabase, tokens, results);

    const failures = results.filter((result) => !result.ok);
    if (failures.length) {
      console.error(
        "[notify-new-direct-message] FCM rejected:",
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
