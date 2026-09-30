import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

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

const CHANNELS: Record<string, string> = {
  whisper: "whispers_chime_v1",
  message: "messages_chime_v1",
  friend_request: "friend_requests_chime_v1",
  feed: "feed_chime_v1",
  coins: "coins_chime_v1",
  call: "calls_chime_v1",
};

const ANON_ADJECTIVES = [
  "Dark", "Night", "Neon", "Silent", "Void", "Moon", "Nova", "Pixel", "Echo",
  "Alpha", "Ghost", "Shadow", "Cipher", "Ember", "Frost", "Storm", "Solar",
  "Lunar", "Astral", "Crimson", "Cobalt", "Onyx", "Velvet", "Static", "Hollow",
  "Quiet", "Faded", "Muted", "Drift", "Zero",
];
const ANON_NOUNS = [
  "Wolf", "Fox", "Ghost", "Echo", "Raven", "Owl", "Lynx", "Void", "Nova",
  "Shade", "Wisp", "Specter", "Phantom", "Ember", "Comet", "Cipher", "Drifter",
  "Signal", "Static", "Whisper", "Mirage", "Vector", "Pulse", "Reign", "Sparrow",
  "Falcon", "Serpent", "Halo",
];
function fnv1a(input: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    value ^= input.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}
function anonymousName(userId: string): string {
  const a = fnv1a(userId);
  const b = fnv1a(`${userId}::noun`);
  const c = fnv1a(`${userId}::number`);
  return `${ANON_ADJECTIVES[a % ANON_ADJECTIVES.length]}${ANON_NOUNS[b % ANON_NOUNS.length]}.${1000 + (c % 9000)}`;
}

function toStringData(source: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === null || value === undefined) continue;
    out[key] =
      typeof value === "string"
        ? value
        : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);
  }
  return out;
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

Deno.serve(async (req) => {
  try {
    const payload = await req.json();
    console.log("[notify-on-notification] received payload:", JSON.stringify(payload).slice(0, 200));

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
    // the app, never the generic app title. Android draws a local avatar from
    // sender_id; no private id is sent to an external avatar CDN.
    let senderId: string | null = null;
    let messageTitle: string | null = null;
    let messageBody: string | null = null;
    let senderAvatar: string | null = null;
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
      if (senderId) {
        const styles = ["adventurer", "lorelei", "notionists", "open-peeps", "personas", "micah"];
        senderAvatar = `https://api.dicebear.com/9.x/${styles[fnv1a(senderId) % styles.length]}/png?size=160&seed=${encodeURIComponent(senderId)}`;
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
      if (callerId) {
        const styles = ["adventurer", "lorelei", "notionists", "open-peeps", "personas", "micah"];
        callerAvatar = `https://api.dicebear.com/9.x/${styles[fnv1a(callerId) % styles.length]}/png?size=160&seed=${encodeURIComponent(callerId)}`;
      }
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

    const messageData = toStringData({
      ...enrichedMeta,
      type: route,
      title: messageTitle ?? notification.title,
      body: messageBody ?? notification.body,
      ...(senderId ? { senderId } : {}),
      notificationId: notification.id,
      ...(route === "message" ? { categoryIdentifier: "whisper-message" } : {}),
      ...(isCall ? { categoryIdentifier: "whisper-call" } : {}),
      // Include actions as JSON string for foreground FCMMessagingService to parse into NotificationCompat actions
      ...(actions ? { actions: JSON.stringify(actions) } : {}),
    });

    const results = await Promise.all(
      tokens.map(async (t: { fcm_token: string; platform?: string | null; client_kind?: string | null }) => {
        const androidNotification: Record<string, unknown> = {
          channel_id: CHANNELS[route] ?? "general_chime_v1",
          default_vibrate_timings: false,
          vibrate_timings: ["0s", "0.25s", "0.15s", "0.25s"],
        };
        

        // The Capacitor Android APK has a custom FirebaseMessagingService,
        // which needs data-only delivery to render MessagingStyle, the
        // anonymous profile mark and Reply / Mark as read / Mute actions.
        // Expo Android has no such service: it must receive a normal FCM
        // notification or background DMs disappear from the notification tray.
        const isAndroid = String(t.platform ?? "").toLowerCase() === "android";
        const hasCustomAndroidRenderer = isAndroid && t.client_kind === "capacitor";
        if (senderAvatar || callerAvatar) androidNotification.image = senderAvatar || callerAvatar;
        if (route === "message") androidNotification.tag = String(enrichedMeta.conversation_id ?? enrichedMeta.conversationId ?? notification.id);
        const alertTitle = messageTitle ?? notification.title;
        const alertBody = messageBody ?? notification.body;
        const message: Record<string, unknown> = {
          token: t.fcm_token,
          ...(!hasCustomAndroidRenderer ? { notification: { title: alertTitle, body: alertBody } } : {}),
          data: messageData,
          android: {
            priority: "high",
            notification: androidNotification,
          },
          apns: {
            headers: { "apns-priority": "10" },
            payload: { aps: { alert: { title: alertTitle, body: alertBody }, sound: "whisper_chime.wav", ...(route === "message" ? { category: "whisper-message" } : {}), ...(isCall ? { category: "whisper-call" } : {}) } },
          },
        };

        if (isCall && enrichedMeta.call_id) {
          (message.android as Record<string, unknown>).collapse_key = `call-${enrichedMeta.call_id}`;
          (message.android as Record<string, unknown>).ttl = "60s";
        } else {
          const collapse = enrichedMeta.postId ?? enrichedMeta.conversation_id ?? notification.id;
          if (collapse)
            (message.android as Record<string, unknown>).collapse_key = `${route}-${collapse}`;
        }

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
