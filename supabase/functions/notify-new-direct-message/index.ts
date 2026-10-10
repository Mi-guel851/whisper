import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  androidDataOnlyNode,
  androidPushData,
  anonymousName,
  generatedAvatarUrl,
  isAndroid,
  MESSAGE_CATEGORY_ID,
  parseSoundPrefs,
  soundForRoute,
} from "../_shared/pushPayload.ts";
import { GENERIC_MESSAGE_BODY, messageAlertFor, previewModesByToken } from "../_shared/messagePreview.ts";

const FCM_PROJECT_ID = Deno.env.get("FCM_PROJECT_ID")!;
const FCM_SERVICE_ACCOUNT_JSON = Deno.env.get("FCM_SERVICE_ACCOUNT_JSON")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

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

  const jwt = `${unsigned}.${btoa(String.fromCharCode(...new Uint8Array(signature)))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")}`;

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

/* ------------------------------------------------------------------------- *
 * Caller gate: database-only.
 *
 * Supabase's verify_jwt on a deployed function accepts ANY valid JWT — an
 * ordinary signed-in user's token is one. These functions trust the `record`
 * in the request body to decide WHO gets notified, so an ungated endpoint
 * lets any user forge pushes (attacker-chosen title/body to any recipient,
 * at any rate) and burn the FCM quota. The only legitimate caller is the
 * pg_net trigger / database webhook, which authenticates with the service
 * role key — so require exactly that, compared on SHA-256 digests to keep
 * the check constant-time.
 * ------------------------------------------------------------------------- */
async function requireServiceRole(req: Request): Promise<boolean> {
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return false;
  const enc = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(token)),
    crypto.subtle.digest("SHA-256", enc.encode(SUPABASE_SERVICE_ROLE_KEY)),
  ]);
  const ua = new Uint8Array(a), ub = new Uint8Array(b);
  if (ua.length !== ub.length) return false;
  let diff = 0;
  for (let i = 0; i < ua.length; i++) diff |= ua[i] ^ ub[i];
  return diff === 0;
}

function unauthorized() {
  return new Response(JSON.stringify({ error: "unauthorized" }), {
    status: 401,
    headers: { "Content-Type": "application/json" },
  });
}


Deno.serve(async (req) => {
  try {
    if (!(await requireServiceRole(req))) return unauthorized();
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

    const receiverId = convo.user_a === senderId ? convo.user_b : convo.user_a;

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
    let { data: tokens, error: tokenError } = await supabase
      .from("device_tokens")
      .select("fcm_token, platform, notification_sounds")
      .eq("user_id", receiverId);
    if (tokenError) {
      /* A database without the notification_sounds column must not stop pushes:
         retry on the columns that have always existed. Every device then uses
         its default channel. */
      console.warn("[push] sound choices unavailable; using the default channel");
      ({ data: tokens } = await supabase
        .from("device_tokens")
        .select("fcm_token, platform")
        .eq("user_id", receiverId));
    }

    if (!tokens || tokens.length === 0) {
      return new Response(JSON.stringify({ skipped: "no device tokens" }), { status: 200 });
    }

    // 4. Build notification body
    const accessToken = await getAccessToken();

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
    /* The stored handle wins; the generated one is what the app falls back to
       for a profile that has not been named yet, so the shade never says
       "New chat message" where the chat says a name. */
    const senderName = String(senderProfile?.anon_name || (senderId ? anonymousName(String(senderId)) : "Someone"));
    /* The face the chat itself draws for this sender — one hash, one style
       list, shared with the app through _shared/pushPayload. */
    const senderAvatar = senderId ? generatedAvatarUrl(String(senderId)) : "";
    // 5. Send FCM push to all devices
    const results = await Promise.all(
      tokens.map((t: { fcm_token: string; platform?: string | null; notification_sounds?: unknown }) => {
        const alert = messageAlertFor(previewModes.get(t.fcm_token), {
          senderName,
          messageText: body,
          senderAvatar: senderAvatar || null,
        });
        return fetch(
          `https://fcm.googleapis.com/v1/projects/${FCM_PROJECT_ID}/messages:send`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${accessToken}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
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
                ...(isAndroid(t.platform)
                  ? {
                      data: androidPushData({
                        route: "message",
                        sound: soundForRoute("message", parseSoundPrefs(t.notification_sounds)),
                        title: alert.title,
                        body: alert.body,
                        image: alert.image,
                        tag: String(conversationId ?? ""),
                        extra: {
                          conversationId: String(conversationId ?? ""),
                          messageId: String(message.id ?? ""),
                          senderId: String(senderId ?? ""),
                        },
                      }),
                      android: androidDataOnlyNode({
                        collapseKey: `message-${conversationId ?? message.id}`,
                      }),
                    }
                  : {
                      notification: { title: alert.title, body: alert.body },
                      data: androidPushData({
                        route: "message",
                        sound: soundForRoute("message", parseSoundPrefs(t.notification_sounds)),
                        title: alert.title,
                        body: alert.body,
                        image: alert.image,
                        tag: String(conversationId ?? ""),
                        extra: {
                          conversationId: String(conversationId ?? ""),
                          messageId: String(message.id ?? ""),
                          senderId: String(senderId ?? ""),
                        },
                      }),
                    }),
                apns: {
                  headers: { "apns-priority": "10" },
                  payload: {
                    aps: {
                      alert: { title: alert.title, body: alert.body },
                      sound: "whisper_chime.wav",
                      category: MESSAGE_CATEGORY_ID,
                    },
                  },
                },
              },
            }),
          }
        );
      })
    );

    const failures: string[] = [];
    for (const response of results) {
      if (response.ok) continue;
      failures.push(`${response.status}: ${(await response.text()).slice(0, 300)}`);
    }
    if (failures.length) console.error("[notify-new-direct-message] FCM rejected:", failures);

    return new Response(
      JSON.stringify({ sent: results.length - failures.length, failed: failures.length }),
      { status: 200 }
    );
  } catch (err) {
    console.error(err);
    return new Response(JSON.stringify({ error: String(err) }), { status: 500 });
  }
});