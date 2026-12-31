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

/** A neutral push fallback. An unpersisted UUID hash is NOT a unique handle. */
export function anonymousName(_userId: string): string {
  return "Anonymous user";
}

/** One channel per route, created by both Android apps at startup. */
export const CHANNELS: Record<string, string> = {
  whisper: "whispers_chime_v3",
  message: "messages_chime_v3",
  friend_request: "friend_requests_chime_v3",
  feed: "feed_chime_v3",
  coins: "coins_chime_v3",
  call: "calls_chime_v3",
  /**
   * A missed call is a call, not a chat message: it belongs on the calls
   * channel (MAX importance, the ring tone the user chose for calls) and not
   * on the messages channel, where it used to land because the database row
   * that carries it is `type = 'message'` for the web client's sake. The row's
   * `metadata.type` says `missed_call`; that is what routes it (see
   * `notify_missed_call` in 202610140001).
   */
  missed_call: "calls_chime_v3",
  /* Verification outcomes are feed-class alerts (same sound category);
     without an entry they fell through to the general channel. */
  verification: "feed_chime_v3",
  /* Feed-event routes normally arrive as metadata.type='feed', but a row
     whose metadata is missing must still land on the feed channel, not
     the general one. */
  like: "feed_chime_v3",
  repost: "feed_chime_v3",
  quote: "feed_chime_v3",
  mention: "feed_chime_v3",
  reply: "feed_chime_v3",
  public_feed: "feed_chime_v3",
  friend_request_accepted: "friend_requests_chime_v3",
  coin_transfer: "coins_chime_v3",
};

/**
 * Notification sounds (migration 202610110001; "custom" added by
 * 202610180004). Keep these lists in step with `lib/notificationSoundsCore.ts`
 * in the native app and with the RPC allow-list.
 *
 * A device with no stored choice keeps its legacy `*_chime_v3` channel, so the
 * default path is unchanged. A device with a choice gets the `*_<sound>_v3`
 * channel for that category. The app creates every combination at startup, so
 * the named channel exists before the push arrives.
 *
 * GENERATION v3 (2026-10-28): v1/v2 ids are retired everywhere, in lockstep
 * with whisper-native/lib/push.ts and lib/notificationSoundsCore.ts. Channels
 * created while the APK could not resolve the sound resource got the SYSTEM
 * sound baked in, and Android never lets a channel change its sound — not
 * even via delete + same-id recreate, which restores the deleted settings.
 * Fresh ids are the only migration that reaches already-poisoned devices.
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
  whisper: "message",
  coins: "feed",
  verification: "feed",
  default: "feed",
  message: "message",
  call: "call",
  friend_request: "friend_request",
  feed: "feed",
  missed_call: "call",
  like: "feed",
  repost: "feed",
  quote: "feed",
  mention: "feed",
  reply: "feed",
  public_feed: "feed",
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
  return `${stem}_${sound}_v3`;
}

/** Must equal the category ids registered in `whisper-native/lib/push.ts`. */
export const MESSAGE_CATEGORY_ID = "whisper-message";
export const CALL_CATEGORY_ID = "whisper-call";
export const FRIEND_REQUEST_CATEGORY_ID = "whisper-friend-request";
export const MISSED_CALL_CATEGORY_ID = "whisper-missed-call";
/**
 * The generic pill set — View / Mark as read — for every alert whose only
 * honest actions are "open it" and "clear it". View is the tap destination;
 * Mark as read stamps the owned `notifications` row the push names.
 */
export const VIEW_CATEGORY_ID = "whisper-view";

/** Routes whose alert gets the generic View / Mark as read pills. */
const GENERIC_VIEW_ROUTES = new Set([
  "whisper",
  "feed",
  "like",
  "repost",
  "quote",
  "mention",
  "public_feed",
  "reply",
  "coins",
  "coin_transfer",
  "verification",
  "friend_request_accepted",
  "default",
]);

/**
 * The category a route's buttons are registered under, or null when it has none.
 *
 * `extra` is the routing bundle for THIS push, because one route does not always
 * deserve its buttons:
 *
 *   - a friend request only has Accept / Decline while it is still a request
 *     from a known sender. The "Request Accepted" notice rides the same route
 *     (`metadata.type = 'friend_request'`, `event = 'accepted'`) and carries no
 *     conversation id, so a "Message" pill could not open a thread — it gets
 *     the generic View / Mark as read set instead of Accept / Decline buttons
 *     that can only fail. A request naming no sender gets the generic set for
 *     the same reason;
 *   - a missed call gets Call back / View / Mark as read, never the message
 *     set: Reply to a call that is over is not a thing a user can do;
 *   - everything else a user can only open or clear (whisper, feed, coins,
 *     verification, the default bucket) gets the generic set, so no alert in
 *     the shade is a dead row with no pills. An unrecognised route string gets
 *     none: a typo'd route should not invent buttons.
 */
export function categoryForRoute(route: string, extra: Record<string, unknown> = {}): string | null {
  if (route === "message") return MESSAGE_CATEGORY_ID;
  if (route === "call") return CALL_CATEGORY_ID;
  if (route === "missed_call") return MISSED_CALL_CATEGORY_ID;
  if (route === "friend_request") {
    if (extra.event !== "accepted" && (extra.sender_id != null || extra.senderId != null)) {
      return FRIEND_REQUEST_CATEGORY_ID;
    }
    return VIEW_CATEGORY_ID;
  }
  if (GENERIC_VIEW_ROUTES.has(route)) return VIEW_CATEGORY_ID;
  return null;
}

export function platformOf(platform?: string | null): string {
  return String(platform ?? "").toLowerCase();
}

export function isAndroid(platform?: string | null): boolean {
  return platformOf(platform) === "android";
}

/** Android must never receive an FCM notification block: Google Play Services
 * would display it before Whisper can apply its sound, avatar or call style.
 * Legacy registrations without a platform use the native data renderer. */
export function usesAndroidRenderer(platform?: string | null): boolean {
  return platformOf(platform) !== "ios";
}


/**
 * Feed-event routes: alerts about anonymous feed activity (a like, reply,
 * repost, quote, mention or friend post). The actor is never identified —
 * not in copy, not in metadata, and not by a generated avatar, which is a
 * stable per-account face and would de-anonymise them in the shade.
 */
export const FEED_EVENT_ROUTES = new Set([
  "feed",
  "public_feed",
  "like",
  "reply",
  "repost",
  "quote",
  "mention",
]);

export function isFeedEventRoute(route: string): boolean {
  return FEED_EVENT_ROUTES.has(route);
}

/**
 * The first actor id in the metadata: whoever caused the notification. Used to
 * pick the face. Never the recipient — the recipient's own face would be a lie.
 */
export function actorIdFrom(meta: Record<string, unknown>, recipientId?: string | null): string | null {
  const keys = [
    "sender_id", "senderId",
    "receiver_id", "receiverId",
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

/**
 * The actor id a push for `route` may use for a face, or null. Feed events
 * never resolve an actor, even when a legacy row still carries author_id.
 */
export function actorIdForRoute(
  route: string,
  meta: Record<string, unknown>,
  recipientId?: string | null,
): string | null {
  if (isFeedEventRoute(route)) return null;
  return actorIdFrom(meta, recipientId);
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
    channelId: route === "call" ? "whisper_incoming_calls_v2" : soundChannelFor(route, sound, customSoundVersion) ?? CHANNELS[route] ?? "general_chime_v3",
    vibrate: "true",
    ...(category ? { categoryId: category, categoryIdentifier: category } : {}),
    ...(image ? { image, senderAvatar: image } : {}),
    ...(tag ? { tag } : {}),
    ...(actions ? { actions: JSON.stringify(actions) } : {}),
  });
  return data;
}

/**
 * THE iOS SIDE, WHICH IS NOT A MIRROR OF ANDROID.
 *
 * iOS draws the alert itself (Android cannot, because buttons and the sender's
 * face delete the `notification` block — see above), so the payload is where
 * iOS behaviour is decided, and three things there were missing:
 *
 *   thread-id          Without it every message from one chat is its own
 *                      notification. iOS stacks by thread, and a chat is the
 *                      thread. The conversation id is the same value Android
 *                      uses as the notification tag.
 *   interruption-level A call is time-sensitive by definition: it must break
 *                      through Focus modes that a chat message may not. Only
 *                      calls carry the key; everything else keeps iOS's default.
 *   sound              The device's choice, not a constant. A device on Silent
 *                      must not ring, and one that chose another built-in must
 *                      hear it. An imported file is Android-only (it lives in
 *                      the APK's private storage), so `custom` falls back to the
 *                      default chime rather than to silence.
 */
export const IOS_SOUND_FILES: Record<string, string> = {
  whisper_chime: "whisper_chime.wav",
  ring_burst: "ring_burst.wav",
  send_snap: "send_snap.wav",
};

export const IOS_DEFAULT_SOUND = "whisper_chime.wav";

/**
 * The `aps.sound` value for a device's choice.
 *
 * `null` means "no sound key at all" — the notification is delivered silently.
 * That is a choice, so it is returned only for `silent`. Anything unknown (an
 * older client's value, a future key, a channel id pasted in by mistake) falls
 * back to the default chime: a push that makes no noise because of a typo is a
 * missed call nobody notices.
 */
export function iosSoundFor(sound: unknown): string | null {
  const key = typeof sound === "string" ? sound.trim().toLowerCase() : "";
  if (key === "silent") return null;
  if (key === "custom") return IOS_DEFAULT_SOUND;
  return IOS_SOUND_FILES[key] ?? IOS_DEFAULT_SOUND;
}

export type IosAlertInput = {
  title: string;
  body: string;
  /** The registered category, which is what attaches Reply / Answer / Accept. */
  category?: string | null;
  /** The device's sound choice, from `soundForRoute()`. */
  sound?: unknown;
  /** A conversation id, so one chat is one stack. */
  threadId?: string | null;
  /** `time-sensitive` for a ringing or missed call; omitted otherwise. */
  interruptionLevel?: "time-sensitive" | "active" | "passive";
  /** Replaces rather than stacks — a call id, so a second update is the same row. */
  collapseId?: string | null;
};

/**
 * The whole `apns` block for one device. One function, so every sender agrees on
 * the headers as well as the payload: `apns-priority` 10 for all of them (a
 * visible alert is expected to arrive now, and the call cases would be wrong at
 * 5), and `apns-collapse-id` only when the caller names an identity that should
 * replace itself.
 */
export function iosAlertNode(input: IosAlertInput): Record<string, unknown> {
  const aps: Record<string, unknown> = {
    alert: { title: input.title, body: input.body },
  };
  const sound = iosSoundFor(input.sound);
  if (sound) aps.sound = sound;
  if (input.category) aps.category = input.category;
  if (input.threadId) aps["thread-id"] = input.threadId;
  if (input.interruptionLevel) aps["interruption-level"] = input.interruptionLevel;

  const headers: Record<string, string> = { "apns-priority": "10" };
  if (input.collapseId) headers["apns-collapse-id"] = input.collapseId;

  return { headers, payload: { aps } };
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
  options: { collapseKey?: string; ttl?: string; directBootReady?: boolean } = {}
): Record<string, unknown> {
  const node: Record<string, unknown> = { priority: "high", ttl: options.ttl ?? "86400s" };
  // Only an enrolled native APK has the privacy-safe pre-unlock handler.
  if (options.directBootReady === true) node.direct_boot_ok = true;
  // FCM retains only four collapse keys per device. A key per conversation
  // can silently discard pending alerts when five or more chats are active.
  // Native notification tags still group/replace rows after delivery.
  if (options.collapseKey?.startsWith("call-")) node.collapse_key = options.collapseKey;
  if (options.ttl) node.ttl = options.ttl;
  return node;
}

