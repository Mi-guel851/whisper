import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  actorIdFrom,
  androidDataOnlyNode,
  androidPushData,
  anonymousName,
  categoryForRoute,
  generatedAvatarUrl,
  isAndroid,
} from "../_shared/pushPayload.ts";
import { messageAlertFor, previewModesByToken } from "../_shared/messagePreview.ts";

const FCM_PROJECT_ID = Deno.env.get("FCM_PROJECT_ID")!;
const FCM_SERVICE_ACCOUNT_JSON = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SERVICE_ROLE_KEY")!;

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

async function getAccessToken(): Promise<string> {
  const serviceAccount = JSON.parse(FCM_SERVICE_ACCOUNT_JSON);
  const header = { alg: "RS256", typ: "JWT" };
  const now = Math.floor(Date.now() / 1000);
  const claims = {
    iss: serviceAccount.client_email,
    scope: "https://www.googleapis.com/auth/firebase.messaging",
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 3600,
    iat: now,
  };
  const encode = (obj: unknown) =>
    btoa(JSON.stringify(obj)).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const unsigned = `${encode(header)}.${encode(claims)}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(serviceAccount.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(unsigned)
  );
  const jwt = `${unsigned}.${btoa(
    String.fromCharCode(...new Uint8Array(signature))
  ).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_")}`;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=${jwt}`,
  });
  const data = await res.json();
  return data.access_token;
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const b64 = pem
    .replace("-----BEGIN PRIVATE KEY-----", "")
    .replace("-----END PRIVATE KEY-----", "")
    .replace(/\s/g, "");
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

function routeFor(notification: {
  type?: string;
  metadata?: Record<string, unknown> | null;
}): string {
  const raw = String(notification.metadata?.type ?? notification.type ?? "").trim();
  if (raw === "public_feed") return "feed";
  if (raw === "reply") return "feed";
  if (raw === "coin_transfer") return "coins";
  return raw || "default";
}

function buildActions(route: string, meta: Record<string, unknown>, notification: { id: string }): Record<string, unknown>[] | null {
  const sourceId = String((meta.source_id as string) ?? notification.id);
  const conversationId = String(meta.conversation_id ?? meta.conversationId ?? "");
  const callId = String(meta.call_id ?? meta.callId ?? "");
  if (route === "friend_request") {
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

async function sendOne(
  accessToken: string,
  deviceToken: string,
  message: unknown
): Promise<{ ok: boolean; stale: boolean }> {
  const post = () =>
    fetch(
      `https://fcm.googleapis.com/v1/projects/${FCM_PROJECT_ID}/messages:send`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ message }),
      }
    ).catch(() => null);

  let response = await post();
  if (!response || response.status === 429 || response.status >= 500) {
    await new Promise((r) => setTimeout(r, 400 + Math.floor(Math.random() * 400)));
    response = await post();
    if (!response) return { ok: false, stale: false };
  }
  if (response.ok) return { ok: true, stale: false };
  const body = (await response.text().catch(() => "")).slice(0, 300);
  const stale =
    response.status === 404 ||
    /UNREGISTERED|INVALID_ARGUMENT.*registration token/i.test(body);
  return { ok: false, stale };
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

  const accessToken = await getAccessToken();
  if (!accessToken) return new Response(JSON.stringify({ error: "fcm auth failed" }), { status: 500 });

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
  const results = await Promise.all(tokens.map((token) => sendOne(accessToken, token.fcm_token, { ...message, token: token.fcm_token })));
  const deadTokens = tokens.filter((_, index) => results[index].stale).map((token) => token.fcm_token);
  if (deadTokens.length) await supabase.from("device_tokens").delete().in("fcm_token", deadTokens);
  const sent = results.filter((result) => result.ok).length;
  console.log(`[notify-on-notification] canceled call ring:${sent}/${tokens.length}`);
  return new Response(JSON.stringify({ sent, failed: tokens.length - sent, route: "call_cancel" }), { status: 200 });
}

Deno.serve(async (req) => {
  try {
    const payload = await req.json();
    console.log("[notify-on-notification] received payload:", JSON.stringify(payload).slice(0, 200));

    if (payload?.action === "cancel") {
      return await cancelIncomingCall(payload as Record<string, unknown>);
    }

    const notification = payload.record;
    if (!notification) {
      return new Response(JSON.stringify({ skipped: "no record" }), { status: 200 });
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("push_notifications")
      .eq("id", notification.user_id)
      .single();

    if (profile?.push_notifications === false) {
      return new Response(JSON.stringify({ skipped: "notifications disabled" }), { status: 200 });
    }

    let tokens: { fcm_token: string; platform?: string | null; client_kind?: string | null }[] | null = null;
    const tokenResult = await supabase
      .from("device_tokens")
      .select("fcm_token, platform, client_kind")
      .eq("user_id", notification.user_id);

    if (tokenResult.error) {
      // A rolling deploy may reach this function before the discriminator
      // migration. In that case preserve delivery for every device, but use the
      // standard FCM notification payload until the client kind is available.
      if (tokenResult.error.code === "42703" || /client_kind/i.test(tokenResult.error.message ?? "")) {
        const legacy = await supabase
          .from("device_tokens")
          .select("fcm_token, platform")
          .eq("user_id", notification.user_id);
        if (legacy.error) throw legacy.error;
        tokens = (legacy.data ?? []).map((row) => ({ ...row, client_kind: "expo" }));
      } else {
        throw tokenResult.error;
      }
    } else {
      tokens = tokenResult.data ?? [];
    }

    if (!tokens || tokens.length === 0) {
      console.log("[notify-on-notification] no tokens for user:", notification.user_id);
      return new Response(JSON.stringify({ skipped: "no tokens" }), { status: 200 });
    }

    const accessToken = await getAccessToken();
    if (!accessToken) {
      console.error("[notify-on-notification] FCM auth failed");
      return new Response(JSON.stringify({ error: "fcm auth failed" }), { status: 500 });
    }

    const route = routeFor(notification);
    const meta = notification.metadata ?? {};
    const isCall = route === "call";
    if (route === "message") {
      const conversationId = String(meta.conversation_id ?? meta.conversationId ?? "");
      if (conversationId) {
        const { data: muted, error: muteError } = await supabase.from("muted_conversations")
          .select("conversation_id").eq("user_id", notification.user_id)
          .eq("conversation_id", conversationId).gt("muted_until", new Date().toISOString()).maybeSingle();
        if (muteError) console.warn("[push] mute preference unavailable:", muteError.message);
        if (muted) return new Response(JSON.stringify({ skipped: "chat muted" }), { status: 200 });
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
    const actorId = actorIdFrom(meta as Record<string, unknown>, notification.user_id);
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

    // Pre-fetch caller info for call screen (pre-fetch so call screen doesn't need Supabase round trip)
    let callerName: string | null = null;
    let callerAvatar: string | null = null;
    if (isCall && (meta.caller_id || meta.callerId)) {
      const callerId = String(meta.caller_id ?? meta.callerId);
      try {
        const { data: caller } = await supabase
          .from("profiles")
          .select("display_name, username, avatar_url")
          .eq("id", callerId)
          .single();
        if (caller) {
          // prefer display_name, fallback to username
          callerName = (caller.display_name as string) || (caller.username as string) || null;
          callerAvatar = (caller.avatar_url as string) || null;
        }
      } catch (_) {
        // fetch is best-effort — caller info missing doesn't block the push
      }
    }

    const enrichedMeta: Record<string, unknown> = { ...meta };
    if (callerName) enrichedMeta.caller_name = callerName;
    if (isCall && !callerAvatar) {
      const callerId = String(meta.caller_id ?? meta.callerId ?? "");
      if (callerId) callerAvatar = generatedAvatarUrl(callerId);
    }
    if (callerAvatar) enrichedMeta.caller_avatar = callerAvatar;
    if (senderAvatar) enrichedMeta.sender_avatar = senderAvatar;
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
    const pushTag = String(
      route === "message"
        ? enrichedMeta.conversation_id ?? enrichedMeta.conversationId ?? notification.id
        : enrichedMeta.postId ?? enrichedMeta.call_id ?? notification.id
    );
    /* A message's text is only ever sent to a device whose own setting is Full.
       Every other device gets the generic title and body. Missing or stale
       values use the generic payload (see _shared/messagePreview). Other routes
       carry no chat text and are unchanged. */
    const previewModes = route === "message"
      ? await previewModesByToken(supabase, String(notification.user_id))
      : new Map<string, string>();
    const dataFor = (title: string, text: string, image: string | null) => {
      const extra: Record<string, unknown> = {
        ...enrichedMeta,
        ...(senderId ? { senderId } : {}),
        notificationId: notification.id,
      };
      /* enrichedMeta carries the sender's face URL. A device whose mode withholds
         the face must not receive it under another key either. */
      if (route === "message" && !image) delete extra.sender_avatar;
      return androidPushData({
        route,
        title,
        body: text,
        image,
        tag: pushTag,
        extra,
        actions,
      });
    };

    const results = await Promise.all(
      tokens.map(async (t: { fcm_token: string; platform?: string | null; client_kind?: string | null }) => {
        const shown = route === "message"
          ? messageAlertFor(previewModes.get(t.fcm_token), {
              senderName: pushTitle,
              messageText: pushBody,
              senderAvatar: senderAvatar || null,
            })
          : { title: pushTitle, body: pushBody, image: senderAvatar || callerAvatar || null };
        const alertTitle = shown.title;
        const alertBody = shown.body;
        const messageData = dataFor(shown.title, shown.body, shown.image);
        const category = categoryForRoute(route);
        const collapse = isCall && enrichedMeta.call_id
          ? `call-${enrichedMeta.call_id}`
          : `${route}-${enrichedMeta.postId ?? enrichedMeta.conversation_id ?? notification.id}`;
        /* Android is data-only: both apps render their own notification, which
           is the only way action buttons exist, and the only way the large icon
           can be the sender instead of the launcher mark. iOS keeps the alert. */
        const android = isAndroid(t.platform)
          ? androidDataOnlyNode({
              collapseKey: collapse,
              ...(isCall ? { ttl: "60s" } : {}),
            })
          : undefined;
        const message: Record<string, unknown> = {
          token: t.fcm_token,
          ...(isAndroid(t.platform)
            ? {}
            : { notification: { title: alertTitle, body: alertBody } }),
          data: messageData,
          ...(android ? { android } : {}),
          apns: {
            headers: { "apns-priority": "10" },
            payload: {
              aps: {
                alert: { title: alertTitle, body: alertBody },
                sound: "whisper_chime.wav",
                ...(category ? { category } : {}),
              },
            },
          },
        };

        return sendOne(accessToken, t.fcm_token, message);
      })
    );

    let sent = 0;
    let failed = 0;
    const deadTokens: string[] = [];
    for (let i = 0; i < results.length; i++) {
      const outcome = results[i];
      if (outcome.ok) sent++;
      else {
        failed++;
        if (outcome.stale) deadTokens.push(tokens[i].fcm_token);
      }
    }

    if (deadTokens.length) {
      await supabase.from("device_tokens").delete().in("fcm_token", deadTokens);
    }

    console.log(`[notify-on-notification] sent:${sent} failed:${failed} route:${route} actions:${actions ? actions.length : 0}`);
    return new Response(
      JSON.stringify({ sent, failed, pruned: deadTokens.length, route }),
      { status: 200 }
    );
  } catch (err) {
    console.error("[notify-on-notification] error:", err);
    return new Response(JSON.stringify({ error: String(err) }), { status: 500 });
  }
});
