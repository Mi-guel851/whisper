import { unreadMessageSnapshot } from "../_shared/messageSnapshot.ts";
import { readPushDeviceTokens } from "../_shared/deviceTokens.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  actorIdForRoute,
  isFeedEventRoute,
  androidDataOnlyNode,
  androidPushData,
  anonymousName,
  categoryForRoute,
  generatedAvatarUrl,
  iosAlertNode,
  usesAndroidRenderer,
  parseSoundPrefs,
  soundForRoute,
} from "../_shared/pushPayload.ts";
import {
  missedCallAlertFor,
  messageAlertFor,
  previewModesByToken,
  whisperAlertFor,
} from "../_shared/messagePreview.ts";
import { fcmAccessToken, pruneTokens, sendFcm } from "../_shared/fcm.ts";
import { incomingLogLine } from "../_shared/logSafety.ts";
import { isServiceRoleRequest, unauthorizedResponse } from "../_shared/serviceRole.ts";

const FCM_PROJECT_ID = Deno.env.get("FCM_PROJECT_ID")!;
const FCM_SERVICE_ACCOUNT_JSON = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

type NotificationPayload = {
  id: string;
  user_id: string;
  type?: string;
  metadata?: Record<string, unknown> | null;
  source_id?: string | null;
  title?: string | null;
  body?: string | null;
};

function logIncoming(payload: unknown): void {
  console.log(incomingLogLine("[notify-on-notification]", payload));
}

function routeFor(notification: {
  type?: string;
  metadata?: Record<string, unknown> | null;
}): string {
  const raw = String(notification.metadata?.type ?? notification.type ?? "").trim();
  /* Feed events route as 'feed' however the row was stamped: writers set
     metadata.type='feed', but a legacy/metadata-less row falls back to its
     type, and like/repost/quote/mention must not invent their own channel. */
  if (["public_feed", "reply", "like", "repost", "quote", "mention"].includes(raw)) return "feed";
  if (raw === "coin_transfer") return "coins";
  return raw || "default";
}

function buildActions(route: string, meta: Record<string, unknown>, notification: { id: string }): Record<string, unknown>[] | null {
  const sourceId = String((meta.source_id as string) ?? notification.id);
  const conversationId = String(meta.conversation_id ?? meta.conversationId ?? "");
  const callId = String(meta.call_id ?? meta.callId ?? "");
  if (route === "friend_request") {
    if (meta.event === "accepted") return null;
    return [
      { title: "Accept", action: "whisperapp://friends?action=accept&id=" + sourceId, intent: "ACCEPT_FRIEND_REQUEST" },
      { title: "Decline", action: "whisperapp://friends?action=decline&id=" + sourceId, intent: "DECLINE_FRIEND_REQUEST" },
    ];
  }
  if (route === "message" && conversationId) {
    return [
      { title: "Reply", action: "whisperapp://chat/" + conversationId + "?reply=true", intent: "REPLY_MESSAGE" },
      { title: "View", action: "whisperapp://chat/" + conversationId, intent: "VIEW_MESSAGE" },
    ];
  }
  if (route === "whisper") {
    const whisperId = String((meta.whisper_id as string) ?? sourceId);
    return [{ title: "View", action: "whisperapp://notifications?whisperId=" + whisperId, intent: "VIEW_WHISPER" }];
  }
  if (route === "call" && conversationId) {
    return [
      { title: "Answer", action: "whisperapp://call/" + conversationId + "?answer=true&callId=" + callId, intent: "ANSWER_CALL" },
      { title: "Decline", action: "whisperapp://call/" + conversationId + "?action=decline&callId=" + callId, intent: "DECLINE_CALL" },
    ];
  }
  return null;
}

/**
 * Dismiss an incoming-call notification on the signed-in Expo Android client
 * when its caller cancels. This is deliberately data-only: the native Expo
 * service consumes `action=cancel` and dismisses the notification by the same
 * FCM tag that was used as its notification identifier.
 */
async function cancelIncomingCall(payload: Record<string, unknown>): Promise<Response> {
  const userId = typeof payload.user_id === "string" ? payload.user_id : "";
  const callId = typeof payload.call_id === "string" ? payload.call_id : "";
  if (!userId || !callId) {
    return new Response(JSON.stringify({ error: "missing cancellation target" }), { status: 400 });
  }

  const tokenResult = await supabase
    .from("device_tokens")
    .select("fcm_token, platform, client_kind")
    .eq("user_id", userId)
    .eq("platform", "android")
    .eq("client_kind", "expo");

  if (tokenResult.error) {
    // Never send the control packet to the other Android client, which would
    // otherwise treat it as an ordinary data notification. Fail closed until
    // the per-client token discriminator migration has reached the project.
    if (tokenResult.error.code === "42703" || /client_kind/i.test(tokenResult.error.message ?? "")) {
      return new Response(JSON.stringify({ skipped: "client kind unavailable" }), { status: 200 });
    }
    throw tokenResult.error;
  }

  const tokens = tokenResult.data ?? [];
  if (tokens.length === 0) {
    return new Response(JSON.stringify({ skipped: "no Expo Android tokens" }), { status: 200 });
  }

  const accessToken = await fcmAccessToken();
  if (!accessToken) {
    return new Response(
      JSON.stringify({ error: "fcm auth failed", category: "FCM_OAUTH_FAILED" }),
      { status: 502, headers: { "Content-Type": "application/json" } }
    );
  }

  const data = androidPushData({
    route: "call_cancel",
    title: "",
    body: "",
    tag: callId,
    extra: { action: "cancel", call_id: callId, callId, notificationId: callId },
  });
  const message = {
    data,
    android: androidDataOnlyNode({ collapseKey: `call-cancel-${callId}`, ttl: "60s" }),
  };
  const results = await Promise.all(tokens.map((token) => sendFcm(accessToken, { ...message, token: token.fcm_token })));
  await pruneTokens(supabase, tokens, results);
  const sent = results.filter((result) => result.ok).length;
  console.log(`[notify-on-notification] canceled call ring:${sent}/${tokens.length}`);
  return new Response(JSON.stringify({ sent, failed: tokens.length - sent, route: "call_cancel" }), { status: 200 });
}

Deno.serve(async (req) => {
  try {
    /* Database-only endpoint. `verify_jwt` accepts any signed-in user's token,
       and this function believes the body about WHO to notify — so without this
       line any account could forge pushes to any other account. See
       _shared/serviceRole.ts. */
    if (!(await isServiceRoleRequest(req))) return unauthorizedResponse();

    let payload: unknown;
    try {
      payload = await req.json();
    } catch (parseError) {
      /* The database only ever sends jsonb-built bodies; a parse failure means
         a hand-fired probe or a mangled enqueue. The REQUEST is wrong, the
         server is fine: 400, never 500, and never the outer catch's label. */
      console.error("[notify-on-notification] PUSH_REQUEST_JSON_PARSE_FAILED:",
        parseError instanceof Error ? parseError.message : parseError);
      return new Response(
        JSON.stringify({ error: "invalid request json", category: "REQUEST_JSON_INVALID" }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
    const body = (payload ?? {}) as { action?: string; record?: NotificationPayload };
    /* LOG THE IDENTITY OF THE EVENT, NEVER ITS CONTENT.
       This line used to print the first 200 characters of the whole payload,
       which for a direct message is the message body — private text, sitting in
       the function logs of a "privacy-first" app. The route, the row id and the
       table are everything an operator needs to trace a delivery; the title,
       body and metadata are everything a user did not agree to publish.
       `describeIncoming` is what enforces that, and it is also where the reason
       lives. */
    logIncoming(payload);

    if (body.action === "cancel") {
      return await cancelIncomingCall(body as Record<string, unknown>);
    }

    const notification = body.record;
    if (!notification) {
      return new Response(JSON.stringify({ skipped: "no record" }), { status: 200 });
    }

    /* IDEMPOTENT DELIVERY (202610180001). This function can be invoked twice
       for one notification row — a Dashboard webhook from 202609120001's era
       plus the pg_net trigger 202609190004 re-attached, or a manual replay.
       The dispatch claim makes the second invocation a no-op: the first to
       claim owns the push. A claim that went stale (a crashed isolate) is
       re-claimable, which is the retry path — never a duplicate send. */
    const claimed = await supabase.rpc("claim_notification_push", {
      p_notification_id: notification.id,
    });
    if (claimed.error) {
      /* A database without the migration still delivers the old way: one
         sender, one invocation. The claim is the dedup, and its absence must
         not mute pushes on a project that has not applied it yet. */
      console.warn("[notify-on-notification] dispatch claim unavailable:", claimed.error.message);
    } else if (claimed.data !== true) {
      return new Response(JSON.stringify({ skipped: "already dispatched" }), { status: 200 });
    }

    /** Records the outcome of THIS dispatch, so `notification_push_dispatch`
        answers "why did this phone stay silent" with facts. Fails silently:
        telemetry must never be able to fail a delivery. */
    const complete = async (
      status: "sent" | "failed",
      sent: number,
      failed: number,
      pruned: number,
      route: string,
      note: string
    ) => {
      try {
        await supabase.rpc("complete_notification_push", {
          p_notification_id: notification.id,
          p_status: status,
          p_sent: sent,
          p_failed: failed,
          p_pruned: pruned,
          p_route: route,
          p_note: note,
        });
      } catch {
        /* The push itself already happened or already failed; nothing more. */
      }
    };

    /** A short, non-reversible handle on a device token: enough to correlate
        deliveries across rows, never enough to send to the device. */
    const tokenHint = async (token: string): Promise<string> => {
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
      const bytes = new Uint8Array(digest).slice(0, 8);
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    };

    /** Per-device outcome, for the same table. Also never able to fail a send. */
    const recordTarget = async (
      token: string,
      platform: string | null | undefined,
      outcome: "accepted" | "rejected" | "pruned" | "skipped",
      detail: string
    ) => {
      try {
        await supabase.rpc("record_notification_push_target", {
          p_notification_id: notification.id,
          p_token_hint: await tokenHint(token),
          p_platform: platform ?? null,
          p_outcome: outcome,
          p_detail: detail,
        });
      } catch {
        /* Telemetry only. */
      }
    };

    /* Category preferences. Core-channel rows (DM, whisper, verification,
       coins, calls) are always written; their preference gates this push
       only. Social rows were already gated at write time. A database
       without the newest columns must not mute pushes: fall back to the
       global switch alone. */
    const PREF_COLUMNS =
      "push_notifications,notify_messages,notify_whispers,notify_verification," +
      "notify_likes,notify_reposts,notify_quotes,notify_mentions,notify_replies," +
      "notify_feed_posts,notify_friend_requests,notify_coin_transfers,notify_calls";
    let profile: Record<string, unknown> | null = null;
    {
      const full = await supabase
        .from("profiles")
        .select(PREF_COLUMNS)
        .eq("id", notification.user_id)
        .single();
      if (full.error) {
        const basic = await supabase
          .from("profiles")
          .select("push_notifications")
          .eq("id", notification.user_id)
          .single();
        profile = (basic.data as Record<string, unknown> | null) ?? null;
      } else {
        profile = (full.data as Record<string, unknown> | null) ?? null;
      }
    }

    if (profile?.push_notifications === false) {
      await complete("sent", 0, 0, 0, routeFor(notification), "recipient disabled notifications");
      return new Response(JSON.stringify({ skipped: "notifications disabled" }), { status: 200 });
    }
    const prefForType: Record<string, string> = {
      message: "notify_messages",
      whisper: "notify_whispers",
      verification: "notify_verification",
      like: "notify_likes",
      repost: "notify_reposts",
      quote: "notify_quotes",
      mention: "notify_mentions",
      reply: "notify_replies",
      public_feed: "notify_feed_posts",
      friend_request: "notify_friend_requests",
      friend_request_accepted: "notify_friend_requests",
      coin_transfer: "notify_coin_transfers",
      call: "notify_calls",
    };
    const metaType = String(notification.metadata?.type ?? "");
    /* Whisper and missed-call rows are type='message' for the client's
       sake; their metadata.type is the real channel and wins. */
    const prefColumn =
      metaType === "whisper"
        ? "notify_whispers"
        : metaType === "missed_call"
        ? "notify_calls"
        : prefForType[String(notification.type ?? "")] ?? prefForType[metaType];
    if (prefColumn && profile?.[prefColumn] === false) {
      await complete("sent", 0, 0, 0, routeFor(notification), "recipient disabled category");
      return new Response(JSON.stringify({ skipped: "category disabled" }), { status: 200 });
    }

    const tokens = await readPushDeviceTokens(supabase, notification.user_id);

    if (!tokens || tokens.length === 0) {
      console.log("[notify-on-notification] no tokens for user:", notification.user_id);
      await complete("sent", 0, 0, 0, routeFor(notification), "no registered devices");
      return new Response(JSON.stringify({ skipped: "no tokens" }), { status: 200 });
    }

    const accessToken = await fcmAccessToken();
    if (!accessToken) {
      console.error("[notify-on-notification] FCM auth failed");
      await complete("failed", 0, tokens.length, 0, routeFor(notification), "fcm auth failed");
      return new Response(
        JSON.stringify({ error: "fcm auth failed", category: "FCM_OAUTH_FAILED" }),
        { status: 502, headers: { "Content-Type": "application/json" } }
      );
    }

    const route = routeFor(notification);
    const meta = { ...(notification.metadata ?? {}) };
    // Older notification rows can omit routing metadata. Resolve it from the
    // trusted message row so all pushes still update the same conversation.
    if (route === "message" && notification.source_id &&
        (!(meta.conversation_id || meta.conversationId) || !(meta.sender_id || meta.senderId))) {
      const { data: message } = await supabase.from("direct_messages")
        .select("conversation_id,sender_id").eq("id", notification.source_id).maybeSingle();
      if (message) {
        meta.conversation_id = message.conversation_id;
        meta.sender_id = message.sender_id;
      }
    }
    const isCall = route === "call";
    /* A missed call is delivered as `metadata.type = 'missed_call'` on a row
       that stays `type = 'message'` (see 202610140001): the web client's inbox
       still reads it as a message, while the push gets the calls channel, the
       Call back / Mark as read buttons and the caller's own face instead of the
       message set, where "Reply" to a call that is over means nothing. */
    const isMissedCall = route === "missed_call";
    if (route === "message") {
      const conversationId = String(meta.conversation_id ?? meta.conversationId ?? "");
      if (conversationId) {
        const { data: muted, error: muteError } = await supabase.from("muted_conversations")
          .select("conversation_id").eq("user_id", notification.user_id)
          .eq("conversation_id", conversationId).gt("muted_until", new Date().toISOString()).maybeSingle();
        if (muteError) console.warn("[push] mute preference unavailable:", muteError.message);
        if (muted) {
          await complete("sent", 0, 0, 0, "message", "conversation muted");
          return new Response(JSON.stringify({ skipped: "chat muted" }), { status: 200 });
        }
      }
    }

    // DM alerts identify the sender with the same stable anonymous handle as
    // the app, never the generic app title. The notice face is the generated
    // one the app itself draws for that id — one hash, one style list, shared
    // through _shared/pushPayload so the shade and the chat never disagree.
    let senderId: string | null = null;
    let messageTitle: string | null = null;
    let messageBody: string | null = null;
    /* Whoever caused this alert: the sender of a message or friend request,
       the author of a post, the caller. `actorIdFrom` never returns the
       recipient — their own face next to someone else's words would be a lie. */
    /* Feed events never resolve an actor: a generated avatar is a stable
       per-account face, and the actor of a like/reply/repost/quote/mention
       is anonymous. Legacy rows may still carry author_id — it is stripped
       from the payload below and never turned into a face here. */
    const actorId = actorIdForRoute(route, meta as Record<string, unknown>, notification.user_id);
    let senderAvatar: string | null = actorId ? generatedAvatarUrl(actorId) : null;
    if (route === "message") {
      senderId = String(meta.sender_id ?? meta.senderId ?? "") || null;
      let storedName: string | null = null;
      if (senderId) {
        const { data: sender } = await supabase
          .from("profiles")
          .select("anon_name")
          .eq("id", senderId)
          .maybeSingle();
        storedName = (sender?.anon_name as string | null) ?? null;
      }
      messageTitle = storedName || (senderId ? anonymousName(senderId) : "Someone");
      messageBody = String(notification.body ?? "New message").slice(0, 120);
      if (senderId) senderAvatar = generatedAvatarUrl(senderId);
    }

    /* A missed call names the person who called, the same way a message names
       its sender: the stored handle first, then the generated one. Never the
       generic "Someone" — the chat says a name for this person. */
    let missedCallerName: string | null = null;
    let missedCallerAvatar: string | null = null;
    if (isMissedCall) {
      const callerId = String(meta.caller_id ?? meta.callerId ?? "") || null;
      if (callerId) {
        const { data: caller } = await supabase
          .from("profiles")
          .select("anon_name")
          .eq("id", callerId)
          .maybeSingle();
        missedCallerName = (caller?.anon_name as string | null) || anonymousName(callerId);
        missedCallerAvatar = generatedAvatarUrl(callerId);
      }
    }

    // Pre-fetch caller info for call screen (pre-fetch so call screen doesn't need Supabase round trip)
    let callerName: string | null = null;
    let callerAvatar: string | null = null;
    if (isCall && (meta.caller_id || meta.callerId)) {
      const callerId = String(meta.caller_id ?? meta.callerId);
      try {
        const { data: caller } = await supabase
          .from("profiles")
          .select("anon_name")
          .eq("id", callerId)
          .single();
        if (caller) {
          // Lock-screen data is deliberately pseudonymous even when the
          // in-chat name has been revealed. Pushes cannot be recalled on hide.
          callerName = (caller.anon_name as string) || anonymousName(callerId);
        }
      } catch (_) {
        // fetch is best-effort — caller info missing doesn't block the push
      }
    }

    // Payload metadata can outlive a hide/revocation and may be written by old
    // triggers. Never copy a cached real-name field into a push data bundle:
    // lock-screen pushes are pseudonymous regardless of chat consent.
    const enrichedMeta: Record<string, unknown> = { ...meta };
    // Legacy rows and webhook versions used several spellings for names. An
    // allow-by-meaning scrub is safer than a short known-key blacklist: never
    // forward cached display/peer/author names, usernames, emails or phones.
    // Only the pseudonym fetched above may be added back as caller_name.
    for (const field of Object.keys(enrichedMeta)) {
      if (/(?:name|email|phone)/i.test(field)) delete enrichedMeta[field];
    }
    if (isFeedEventRoute(route)) {
      for (const field of ["author_id", "authorId", "actor_id", "actorId", "sender_id", "senderId"]) {
        delete enrichedMeta[field];
      }
      /* Both spellings of the post id, and a tap route that opens the post,
         whatever vintage the row is. */
      const postId = enrichedMeta.post_id ?? enrichedMeta.postId;
      if (postId) {
        enrichedMeta.post_id = postId;
        enrichedMeta.postId = String(postId);
        if (!enrichedMeta.route || enrichedMeta.route === "/public-feed") {
          enrichedMeta.route = `/public-feed?post=${postId}`;
        }
      }
    }
    if (callerName) enrichedMeta.caller_name = callerName;
    if (isCall && !callerAvatar) {
      const callerId = String(meta.caller_id ?? meta.callerId ?? "");
      if (callerId) callerAvatar = generatedAvatarUrl(callerId);
    }
    if (callerAvatar) enrichedMeta.caller_avatar = callerAvatar;
    if (senderAvatar) enrichedMeta.sender_avatar = senderAvatar;
    /* The lock-screen call screen labels voice vs video from the SERVER's
       record — call_logs.call_type — never from client-written metadata,
       which this function deliberately does not trust for identity. The
       native full-screen surface shows a neutral "Incoming call" when the
       fact is absent. Best-effort: a missing row must not block the push. */
    if (isCall && !enrichedMeta.call_type) {
      const callIdForType = String(meta.call_id ?? meta.callId ?? "");
      if (callIdForType) {
        try {
          const { data: callLog } = await supabase
            .from("call_logs")
            .select("call_type")
            .eq("call_id", callIdForType)
            .maybeSingle();
          const callType = (callLog as { call_type?: unknown } | null)?.call_type;
          if (callType === "video" || callType === "audio") enrichedMeta.call_type = callType;
        } catch (_) {
          // fetch is best-effort — the neutral label is the fallback
        }
      }
    }
    /* The Call back button and the ring overlay both need the caller's identity
       in the payload; the missed-call row carries caller_id already (the
       migration stamps it), so only the display pair is added here. */
    if (isMissedCall) {
      if (missedCallerName) enrichedMeta.caller_name = missedCallerName;
      if (missedCallerAvatar) {
        enrichedMeta.caller_avatar = missedCallerAvatar;
        enrichedMeta.sender_avatar = missedCallerAvatar;
      }
    }
    // Ensure conversation_id is present for call screen
    if (isCall && !enrichedMeta.conversation_id && enrichedMeta.conversationId) {
      enrichedMeta.conversation_id = enrichedMeta.conversationId;
    }
    if (isCall && !enrichedMeta.conversationId && enrichedMeta.conversation_id) {
      enrichedMeta.conversationId = enrichedMeta.conversation_id;
    }

    const actions = buildActions(route, enrichedMeta as Record<string, unknown>, notification);

    /* One data bundle for both Android renderers — see _shared/pushPayload for
       what each key is read by. `image` is the sender's face, which both the
       Capacitor MessagingStyle and the Expo large icon take from here. */
    const pushTitle = messageTitle ?? notification.title ?? "Whisper";
    const pushBody = messageBody ?? notification.body ?? "";
    /* What the Android row is identified by. A message and a missed call are
       both about one conversation: same tag, so a newer alert replaces the older
       one, the row joins that conversation's space, and a read on another device
       (notify-conversation-read, which sends the conversation id) can retire it.
       A ringing call is about a CALL, not a conversation, so it keeps the call
       id — the cancel packet names the same id. */
    const pushTag = String(
      route === "message" || isMissedCall
        ? enrichedMeta.conversation_id ?? enrichedMeta.conversationId ?? notification.id
        : enrichedMeta.postId ?? enrichedMeta.call_id ?? notification.id
    );
    /* A message's text is only ever sent to a device whose own setting is Full.
       Every other device gets the generic title and body. Missing or stale
       values use the generic payload (see _shared/messagePreview). Other routes
       carry no chat text and are unchanged. */
    const previewModes =
      route === "message" || isMissedCall || route === "whisper"
        ? await previewModesByToken(supabase, String(notification.user_id))
        : new Map<string, string>();
    const messageConversation = String(enrichedMeta.conversation_id ?? enrichedMeta.conversationId ?? "");
    const unread = route === "message" && messageConversation && senderId
      ? await unreadMessageSnapshot(supabase, notification.user_id, messageConversation, senderId).catch(() => null) : null;
    const dataFor = (
      shown: { title: string; body: string; image: string | null },
      /* The device's sound CHOICE KEY for this category (from
         soundForRoute) — androidPushData resolves it to the channel itself,
         together with the version below. */
      sound: unknown,
      /* The custom-sound channel version for THIS device, when its choice is
         the imported file. */
      customSoundVersion: unknown,
      /* True when the alert for this device named nobody. The data bundle is a
         second copy of the same facts, and it feeds the ring overlay, so a mode
         that withholds a name must withhold it here too. */
      anonymous: boolean,
    ) => {
      const { title, body: text, image } = shown;
      const extra: Record<string, unknown> = {
        ...enrichedMeta,
        ...(senderId ? { senderId } : {}),
        notificationId: notification.id,
      };
      /* enrichedMeta carries the face URL more than once (sender_avatar for the
         message renderers, caller_avatar for the ring overlay). A device whose
         mode withholds the face must not receive it under any other key either,
         so every face key is stripped together, never just the one. */
      if ((route === "message" || isMissedCall) && !image) {
        delete extra.sender_avatar;
        delete extra.caller_avatar;
      }
      if (anonymous) {
        delete extra.caller_name;
        delete extra.sender_avatar;
        delete extra.caller_avatar;
      }
      return androidPushData({
        route,
        title,
        body: text,
        image,
        tag: pushTag,
        extra,
        actions,
        /* The device's own sound choice for this category, read from its token
           row, plus its imported-file version when the choice is "custom".
           androidPushData turns the pair into the channel id — the sound stays
           a KEY here, because a channel id fed back as a key is not a key. */
        sound,
        customSoundVersion,
      });
    };

    const results = await Promise.all(
      tokens.map(async (t: TokenRow) => {
        /* What THIS device's own settings allow. Full preview shows the words;
           Sender only and Hidden never do; a failed lookup never widens it. */
        const shown = route === "message"
          ? messageAlertFor(previewModes.get(t.fcm_token), {
              senderName: pushTitle,
              messageText: pushBody,
              senderAvatar: senderAvatar || null,
            })
          : isMissedCall
          ? missedCallAlertFor(previewModes.get(t.fcm_token), {
              callerName: missedCallerName ?? "Someone",
              callerAvatar: missedCallerAvatar,
            })
          : route === "whisper"
          ? whisperAlertFor(previewModes.get(t.fcm_token), {
              title: pushTitle,
              body: pushBody,
            })
          : { title: pushTitle, body: pushBody, image: senderAvatar || callerAvatar || null };
        const alertTitle = shown.title;
        const alertBody = shown.body;
        /* A message or a missed call is the only thing whose alert can be
           anonymous, and only ever because this device's own mode said so. */
        const anonymous =
          (route === "message" || isMissedCall) &&
          (previewModes.get(t.fcm_token) ?? "sender") === "hidden";
        const soundChoice = soundForRoute(route, parseSoundPrefs(t.notification_sounds));
        const messageData = dataFor(
          shown,
          soundChoice,
          t.custom_sound_version,
          anonymous,
        );
        if (route === "message") {
          if (notification.source_id) messageData.message_id = String(notification.source_id);
          if (unread) {
            messageData.unread_count = String(unread.count);
            if (previewModes.get(t.fcm_token) === "full") messageData.unread_messages = JSON.stringify(unread.messages);
          }
        }
        /* The metadata, because a friend request only has a category when the
           request's requester is known (`categoryForRoute` refuses to attach
           Accept/Decline to a request from nobody). Passing the route alone gave
           iOS an alert with no buttons at all; Android was right all along
           because `androidPushData` passes the same extra. */
        const category = categoryForRoute(route, enrichedMeta);
        const collapse = isCall && enrichedMeta.call_id
          ? `call-${enrichedMeta.call_id}`
          : `${route}-${enrichedMeta.postId ?? enrichedMeta.conversation_id ?? notification.id}`;
        /* Android is data-only: both apps render their own notification, which
           is the only way action buttons exist, and the only way the large icon
           can be the sender instead of the launcher mark. iOS keeps the alert. */
        const android = usesAndroidRenderer(t.platform)
          ? androidDataOnlyNode({
              collapseKey: collapse,
              directBootReady: t.direct_boot_ready === true,
              ...(isCall ? { ttl: "60s" } : {}),
            })
          : undefined;
        const message: Record<string, unknown> = {
          token: t.fcm_token,
          ...(usesAndroidRenderer(t.platform)
            ? {}
            : { notification: { title: alertTitle, body: alertBody } }),
          data: messageData,
          ...(android ? { android } : {}),
          /* iOS: same device, same choices. A chat is one thread; a call is
             time-sensitive and replaces the previous row for that call; a
             device that chose Silence gets no sound key at all. */
          apns: iosAlertNode({
            title: alertTitle,
            body: alertBody,
            category,
            sound: soundChoice,
            threadId:
              (route === "message" || isMissedCall) && enrichedMeta.conversation_id
                ? String(enrichedMeta.conversation_id)
                : null,
            interruptionLevel: isCall || isMissedCall ? "time-sensitive" : undefined,
            collapseId: isCall ? collapse : null,
          }),
        };

        return sendFcm(accessToken, message);
      })
    );

    const sent = results.filter((outcome) => outcome.ok).length;
    const failed = results.length - sent;
    const pruned = await pruneTokens(supabase, tokens, results);

    /* Per-device outcomes for the delivery telemetry (hashed tokens only; a
       message body never reaches this table). */
    await Promise.all(
      tokens.map(async (t: TokenRow, index: number) => {
        const outcome = results[index];
        await recordTarget(
          t.fcm_token,
          t.platform,
          outcome?.stale ? "pruned" : outcome?.ok ? "accepted" : "rejected",
          outcome?.ok ? "ok" : String(outcome?.error ?? "unknown").slice(0, 180)
        );
      })
    );
    await complete(
      failed > 0 && sent === 0 ? "failed" : "sent",
      sent,
      failed,
      pruned,
      route,
      `devices:${tokens.length} actions:${actions ? actions.length : 0}`
    );

    console.log(`[notify-on-notification] sent:${sent} failed:${failed} route:${route} actions:${actions ? actions.length : 0}`);
    /* A dispatch EVERY device rejected is a failed delivery, and answering it
       with 2xx would let the pg_net queue row hide the failure behind a
       green status. 502 names the upstream (FCM) as the rejecter; the dispatch
       row and the per-device targets already carry the detail. Zero tokens is
       NOT a rejection — that path returned earlier with `skipped`. */
    const allRejected = tokens.length > 0 && sent === 0;
    return new Response(
      JSON.stringify(allRejected
        ? { sent, failed, pruned, route, category: "FCM_DELIVERY_REJECTED" }
        : { sent, failed, pruned, route }),
      { status: allRejected ? 502 : 200, headers: { "Content-Type": "application/json" } }
    );
  } catch (err) {
    console.error("[notify-on-notification] error:", err);
    /* Name the failing subsystem in the response, never a credential. Config
       labels (FCM_CONFIG_*) and the database's own wording are safe to
       return; anything unexpected is flattened to "internal error" here while
       the full error stays in the function log above. */
    const message = err instanceof Error ? err.message : String(err);
    let category = "UNEXPECTED";
    let status = 500;
    if (message.startsWith("FCM_CONFIG_")) {
      category = message.split(":")[0] ?? "FCM_CONFIG";
    } else if (message === "FCM authorization failed") {
      category = "FCM_OAUTH_FAILED";
      status = 502;
    } else if (typeof err === "object" && err !== null && ("code" in err || "details" in err || "hint" in err)) {
      category = "SUPABASE_QUERY_FAILED";
    }
    const error =
      category === "UNEXPECTED" ? "internal error"
      : category === "SUPABASE_QUERY_FAILED" ? message.slice(0, 180)
      : message;
    return new Response(
      JSON.stringify({ error, category }),
      { status, headers: { "Content-Type": "application/json" } }
    );
  }
});

