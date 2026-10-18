/**
 * THE ANDROID PUSH CONTRACT, IN ONE PLACE.
 *
 * Two Android apps read Whisper's pushes and they agree on nothing except the
 * `data` bundle:
 *
 *   - the Capacitor APK ships its own `FCMMessagingService`, which builds a
 *     MessagingStyle notification, an avatar `Person` and the Reply / Mark as
 *     read / Mute actions;
 *   - the Expo app (`whisper-native`) renders through
 *     `expo-notifications`' own `ExpoFirebaseMessagingService`, which turns a
 *     category id into the buttons registered by `setNotificationCategoryAsync`
 *     and reads the sender's face from the same `data.image`.
 *
 * WHY THE PUSH IS DATA-ONLY ON ANDROID
 *
 * A message that carries an FCM `notification` block is drawn by the system
 * when the app is backgrounded: `onMessageReceived` never runs, so no app can
 * attach action buttons to it, and the status-bar mark is the launcher icon.
 * A WhatsApp-style notification — Reply, Mark as read, Mute, under the
 * sender's face — therefore REQUIRES a data-only message that the app itself
 * renders. Both apps have a service that does exactly that, so Android gets
 * `data` only, with every string the two renderers need:
 *
 *   title / body            read by the Capacitor service
 *   message                 read by expo-notifications as the body text
 *   channelId               expo-notifications picks the channel from data
 *   channel_id (android)    the channel the Capacitor service names itself
 *   categoryId              expo-notifications: "which buttons to attach"
 *   categoryIdentifier      the key the Capacitor-side handlers were written to
 *   image                   the sender's avatar, drawn as the large icon
 *   vibrate / sound         presentation, since no system renderer is left
 *   type / route + ids      the deep link and the tap handler
 *
 * iOS is untouched: an APNs alert still carries the title and body, and
 * `aps.category` still selects the registered Answer/Decline or Reply set.
 *
 * KEEPING THE FACE HONEST
 *
 * `generatedAvatarUrl` reproduces `lib/identity.ts#generatedAvatarUrl` in the
 * app (same FNV-1a, same style list, same order) so the face in the shade is
 * the face in the chat, not a second invented one. Only a user id is hashed —
 * never an email or a private profile field.
 */

/** Same list, same order as `AVATAR_STYLES` in `whisper-native/lib/identity.ts`. */
export const AVATAR_STYLES = [
  "adventurer",
  "lorelei",
  "notionists",
  "open-peeps",
  "personas",
  "micah",
] as const;

const ANON_ADJECTIVES = [
  "Dark", "Night", "Neon", "Silent", "Void", "Moon", "Nova", "Pixel", "Echo",
  "Alpha", "Ghost", "Shadow", "Cipher", "Ember", "Frost", "Storm", "Solar",
  "Lunar", "Astral", "Crimson", "Cobalt", "Onyx", "Velvet", "Static", "Hollow",
  "Quiet", "Faded", "Muted", "Drift", "Zero",
];

const ANON_NOUNS = [
  "Wolf", "Fox", "Ghost", "Echo", "Raven", "Owl", "Lynx", "Void", "Nova",
  "Shade", "Wisp", "Specter", "Phantom", "Ember", "Comet", "Cipher", "Drifter",
  "Signal", "Static", "Whisper", "Mirage", "Vector", "Pulse", "Reign",
  "Sparrow", "Falcon", "Serpent", "Halo",
];

/** FNV-1a. Matches `hashUserId` in the app and `whisper_fnv1a` in SQL. */
export function fnv1a(input: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    value ^= input.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/** The generated face for a user id — the same URL the app renders. */
export function generatedAvatarUrl(userId: string): string {
  const style = AVATAR_STYLES[fnv1a(userId) % AVATAR_STYLES.length];
  return `https://api.dicebear.com/9.x/${style}/png?size=160&seed=${encodeURIComponent(userId)}`;
}

/** The stored-or-generated anonymous handle, mirroring `whisper_anon_name_for`. */
export function anonymousName(userId: string): string {
  const a = fnv1a(userId);
  const b = fnv1a(`${userId}::noun`);
  const c = fnv1a(`${userId}::number`);
  return `${ANON_ADJECTIVES[a % ANON_ADJECTIVES.length]}${ANON_NOUNS[b % ANON_NOUNS.length]}.${
    1000 + (c % 9000)
  }`;
}

/** One channel per route, created by both Android apps at startup. */
export const CHANNELS: Record<string, string> = {
  whisper: "whispers_chime_v1",
  message: "messages_chime_v1",
  friend_request: "friend_requests_chime_v1",
  feed: "feed_chime_v1",
  coins: "coins_chime_v1",
  call: "calls_chime_v1",
  /**
   * A missed call is a call, not a chat message: it belongs on the calls
   * channel (MAX importance, the ring tone the user chose for calls) and not
   * on the messages channel, where it used to land because the database row
   * that carries it is `type = 'message'` for the web client's sake. The row's
   * `metadata.type` says `missed_call`; that is what routes it (see
   * `notify_missed_call` in 202610140001).
   */
  missed_call: "calls_chime_v1",
};

/**
 * Notification sounds (migration 202610110001; "custom" added by
 * 202610180004). Keep these lists in step with `lib/notificationSoundsCore.ts`
 * in the native app and with the RPC allow-list.
 *
 * A device with no stored choice keeps its legacy `*_chime_v1` channel, so the
 * default path is unchanged. A device with a choice gets the `*_<sound>_v2`
 * channel for that category. The app creates every combination at startup, so
 * the named channel exists before the push arrives.
 *
 * "custom" is the 20-coin imported sound (202610180004): the app keeps the
 * imported file in its private storage and creates `<stem>_custom_v<N>`
 * channels from it. The version is per device token, because the file lives
 * on the device; a device with no imported file (version 0) falls back to the
 * category's default channel rather than to a channel that would ring silent.
 */
export const NOTIFICATION_SOUND_KEYS = ["whisper_chime", "ring_burst", "send_snap", "silent", "custom"] as const;
export type NotificationSoundKey = (typeof NOTIFICATION_SOUND_KEYS)[number];
export const SOUND_CATEGORY_KEYS = ["message", "call", "friend_request", "feed"] as const;
export type SoundCategoryKey = (typeof SOUND_CATEGORY_KEYS)[number];
export type SoundPrefs = Partial<Record<SoundCategoryKey, NotificationSoundKey>>;

/** Channel-name stem for each sound category. Must match the app's channel ids. */
const SOUND_CHANNEL_STEM: Record<string, string> = {
  message: "messages",
  call: "calls",
  friend_request: "friend_requests",
  feed: "feed",
};

/**
 * Which sound category a route belongs to. A missed call follows the calls
 * choice: the user who silenced calls asked for a silent missed-call alert too.
 */
const ROUTE_SOUND_CATEGORY: Record<string, SoundCategoryKey> = {
  message: "message",
  call: "call",
  friend_request: "friend_request",
  feed: "feed",
  missed_call: "call",
};

export function isNotificationSoundKey(value: unknown): value is NotificationSoundKey {
  return typeof value === "string" && (NOTIFICATION_SOUND_KEYS as readonly string[]).includes(value);
}

/** True for the imported-sound choice. */
export function isCustomSoundKey(value: unknown): boolean {
  return value === "custom";
}


/**
 * Validates a stored `notification_sounds` value. Unknown categories and values
 * are dropped, never coerced, so a malformed row falls back to the default channel.
 */
export function parseSoundPrefs(raw: unknown): SoundPrefs {
  let source: unknown = raw;
  if (typeof source === "string") {
    try {
      source = JSON.parse(source);
    } catch {
      return {};
    }
  }
  if (!source || typeof source !== "object" || Array.isArray(source)) return {};
  const out: SoundPrefs = {};
  for (const category of SOUND_CATEGORY_KEYS) {
    const value = (source as Record<string, unknown>)[category];
    if (isNotificationSoundKey(value)) out[category] = value;
  }
  return out;
}

/** The stored sound for a route's category, or null when the device has no choice. */
export function soundForRoute(route: string, prefs: SoundPrefs): NotificationSoundKey | null {
  const category = ROUTE_SOUND_CATEGORY[route];
  return category ? (prefs[category] ?? null) : null;
}

/**
 * The named channel for a route and a chosen sound, or null when the choice is
 * missing, unknown, or the route has no sound category. `null` means: keep the
 * default channel.
 *
 * The custom (imported) sound is versioned per device: `customSoundVersion`
 * names which `<stem>_custom_v<N>` channel to deliver on. A device that has
 * not imported a file (version 0) gets the category default — never a custom
 * channel that does not exist on it, which would be a silent notification.
 */
export function soundChannelFor(
  route: string,
  sound: unknown,
  customSoundVersion?: unknown
): string | null {
  const stem = SOUND_CHANNEL_STEM[ROUTE_SOUND_CATEGORY[route] ?? route];
  if (!stem || !isNotificationSoundKey(sound)) return null;
  if (isCustomSoundKey(sound)) {
    const version = Number(customSoundVersion);
    if (!Number.isInteger(version) || version < 1) return null;
    return `${stem}_custom_v${Math.min(version, 999)}`;
  }
  return `${stem}_${sound}_v2`;
}

/** Must equal `MESSAGE_CATEGORY_ID` / `CALL_CATEGORY_ID` in `lib/push.ts`. */
export const MESSAGE_CATEGORY_ID = "whisper-message";
export const CALL_CATEGORY_ID = "whisper-call";
export const FRIEND_REQUEST_CATEGORY_ID = "whisper-friend-request";
export const MISSED_CALL_CATEGORY_ID = "whisper-missed-call";

/**
 * The category a route's buttons are registered under, or null when it has none.
 *
 * `extra` is the routing bundle for THIS push, because one route does not always
 * deserve its buttons:
 *
 *   - a friend request only has Accept / Decline while it is still a request.
 *     The "Request Accepted" notice rides the same route but names no sender and
 *     has nothing left to act on, so it gets no category — otherwise the shade
 *     would offer a button that can only fail;
 *   - a missed call gets Call back / Mark as read, never the message set: Reply
 *     to a call that is over is not a thing a user can do.
 */
export function categoryForRoute(route: string, extra: Record<string, unknown> = {}): string | null {
  if (route === "message") return MESSAGE_CATEGORY_ID;
  if (route === "call") return CALL_CATEGORY_ID;
  if (route === "missed_call") return MISSED_CALL_CATEGORY_ID;
  if (route === "friend_request" && (extra.sender_id != null || extra.senderId != null)) {
    return FRIEND_REQUEST_CATEGORY_ID;
  }
  return null;
}

export function platformOf(platform?: string | null): string {
  return String(platform ?? "").toLowerCase();
}

export function isAndroid(platform?: string | null): boolean {
  return platformOf(platform) === "android";
}

/**
 * The first actor id in the metadata: whoever caused the notification. Used to
 * pick the face. Never the recipient — the recipient's own face would be a lie.
 */
export function actorIdFrom(meta: Record<string, unknown>, recipientId?: string | null): string | null {
  const keys = [
    "sender_id", "senderId",
    "author_id", "authorId",
    "actor_id", "actorId",
    "requester_id", "requesterId",
    "from_user_id", "fromUserId",
    "caller_id", "callerId",
  ];
  for (const key of keys) {
    const value = meta?.[key];
    if (value == null) continue;
    const id = String(value).trim();
    if (!id || id === recipientId) continue;
    return id;
  }
  return null;
}

/** Values-only strings: FCM data must be a flat string map. */
export function toStringData(source: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(source)) {
    if (value === null || value === undefined) continue;
    out[key] = typeof value === "string" ? value : JSON.stringify(value);
  }
  return out;
}

export type AndroidPushInput = {
  route: string;
  title: string;
  body: string;
  /** The sender's generated face (or a real avatar), when there is one. */
  image?: string | null;
  /** Extra routing keys: conversationId, postId, notificationId, tag… */
  extra?: Record<string, unknown>;
  /** The Capacitor renderer's action list, when the route has one. */
  actions?: unknown;
  /** Notification id used to collapse/replace a row for the same conversation. */
  tag?: string | null;
  /**
   * The device's stored sound for this route's category, from soundForRoute().
   * Only a known built-in key changes the channel. Anything else is ignored and
   * the route's default channel is used.
   */
  sound?: unknown;
  /**
   * The device's imported-file channel version (`device_tokens.
   * custom_sound_version`), when the sender reads it. Only consulted when
   * `sound` is "custom": the channel is `<stem>_custom_v<N>`, and a missing or
   * zero version means no imported file on that device, so the route's default
   * channel is used — never a custom channel that would ring silent.
   */
  customSoundVersion?: unknown;
};

/**
 * The `data` bundle for an Android push. Every key here is load-bearing for at
 * least one of the two renderers; see the file header.
 */
export function androidPushData({
  route,
  title,
  body,
  image,
  extra = {},
  actions,
  tag,
  sound,
  customSoundVersion,
}: AndroidPushInput): Record<string, string> {
  const category = categoryForRoute(route, extra);
  const data = toStringData({
    ...extra,
    type: route,
    route:
      (typeof extra.route === "string" && extra.route) ||
      (route === "message" ? "/inbox" : route === "call" ? "/inbox" : "/notifications"),
    title,
    body,
    message: body,
    /* The ONE place a push's channel is decided. `sound` is the device's
       choice KEY (never a channel id — a channel id is not a sound key, and
       feeding one back in here silently falls to the default channel). */
    channelId: soundChannelFor(route, sound, customSoundVersion) ?? CHANNELS[route] ?? "general_chime_v1",
    vibrate: "true",
    ...(category ? { categoryId: category, categoryIdentifier: category } : {}),
    ...(image ? { image, senderAvatar: image } : {}),
    ...(tag ? { tag } : {}),
    ...(actions ? { actions: JSON.stringify(actions) } : {}),
  });
  return data;
}

/**
 * The Android node of an FCM message that the app renders itself: high
 * priority (a normal-priority data message is held back in Doze, which is the
 * only moment a DM needs to arrive) and NO `notification` block — not even for
 * the channel. An `android.notification` object alone is enough for FCM to
 * treat the message as a notification message and draw it in the system, which
 * is exactly the behaviour that loses the buttons. The channel travels in
 * `data.channelId` instead, which both services read.
 */
export function androidDataOnlyNode(
  options: { collapseKey?: string; ttl?: string } = {}
): Record<string, unknown> {
  const node: Record<string, unknown> = { priority: "high" };
  if (options.collapseKey) node.collapse_key = options.collapseKey;
  if (options.ttl) node.ttl = options.ttl;
  return node;
}
