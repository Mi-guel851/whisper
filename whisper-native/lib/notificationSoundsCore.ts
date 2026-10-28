/**
 * Notification sounds — the pure core (no React Native, no storage).
 *
 * The server half lives in `supabase/functions/_shared/pushPayload.ts`. The two
 * must agree on every channel id and on the sound keys. `tests/notification-sounds
 * .test.mjs` loads both and fails if they drift.
 *
 * HOW ANDROID PLAYS A SOUND
 *
 * A notification's sound is the sound of its CHANNEL, and an Android channel's
 * sound is fixed once it is created. Changing it later does nothing for an
 * existing channel. So instead of changing a channel, Whisper creates one
 * channel per (category, sound) pair and the server routes each push to the
 * channel for the sound its device chose.
 *
 * GENERATION v3 (2026-10-28): the original `*_chime_v1` and per-sound `*_v2`
 * channels are retired. Channels created while the APK could not resolve the
 * sound resource got the SYSTEM sound baked in, and a channel's sound can
 * never be changed — not even by delete + same-id recreate, which Android
 * answers by restoring the deleted channel's settings. Fresh ids are the only
 * migration; lib/push.ts creates the v3 set, deletes the retired ids, and the
 * server (supabase/functions/_shared/pushPayload.ts) targets v3 in lockstep.
 *
 * WHAT THIS CAN AND CANNOT DO
 *
 *   - Built-in sounds: bundled into the APK as Android raw resources, so the
 *     channel can name them. These work for background, killed and locked
 *     delivery, subject to the phone's own sound, volume and Do Not Disturb.
 *   - Silent: a channel with no sound.
 *   - Imported files (the 20-coin unlock, 202610180004): an Android channel CAN
 *     name a runtime file — the config plugin patches expo-notifications'
 *     channel manager to parse a `file://` URI (stock code falls back to the
 *     system default for it), and the app creates one `<stem>_custom_v<N>`
 *     channel per import, because a channel's sound is fixed at creation. The
 *     file lives in the app's private storage; a device that has not imported
 *     one (version 0) never receives a custom channel id, so it falls back to
 *     the category default instead of a channel that would ring silent.
 */

/** Routable categories. Keys match the server's `SoundCategoryKey`. */
export const SOUND_CATEGORIES = [
  { key: "message", label: "Direct messages", stem: "messages", description: "New chat messages from your conversations." },
  {
    key: "call",
    label: "Missed calls",
    stem: "calls",
    description: "Missed and cancelled calls. A ringing call always uses your phone's ringtone.",
  },
  { key: "friend_request", label: "Friend requests", stem: "friend_requests", description: "New friend requests." },
  { key: "feed", label: "Public activity", stem: "feed", description: "Replies, reactions and reposts on your posts." },
] as const;

export type SoundCategory = (typeof SOUND_CATEGORIES)[number]["key"];

/**
 * CHOICE keys — the values a category's preference may hold. Keep in step with
 * `NOTIFICATION_SOUND_KEYS` on the server. "custom" (202610180004) is the
 * 20-coin imported file: it is a CHOICE but not a BUILT-IN — it has no bundled
 * resource, its channel is versioned per device (`<stem>_custom_v<N>`, a new
 * channel per import because a channel's sound is fixed at creation), and a
 * device with no imported file must never be routed to a custom channel.
 */
export const NOTIFICATION_SOUND_KEYS = ["whisper_chime", "ring_burst", "send_snap", "silent", "custom"] as const;
export type NotificationSoundKey = (typeof NOTIFICATION_SOUND_KEYS)[number];

/** The keys that name a bundled sound. `custom` is resolved separately. */
export const BUILT_IN_SOUND_KEYS = ["whisper_chime", "ring_burst", "send_snap", "silent"] as const;
export type BuiltInSoundKey = (typeof BUILT_IN_SOUND_KEYS)[number];

export const DEFAULT_SOUND: NotificationSoundKey = "whisper_chime";

/**
 * The built-in catalogue. `resource` is the Android raw resource file name, which
 * must be lowercase letters, digits and underscores (the `.wav` extension is
 * allowed). Hyphenated source files are copied to underscore names for this reason.
 */
export const BUILT_IN_SOUNDS: Record<BuiltInSoundKey, { label: string; description: string; resource: string | null }> = {
  whisper_chime: {
    label: "Whisper chime",
    description: "The signature tone. Clear and warm, the default.",
    resource: "whisper_chime.wav",
  },
  ring_burst: {
    label: "Ring burst",
    description: "A brighter, quicker burst for busy conversations.",
    resource: "ring_burst.wav",
  },
  send_snap: {
    label: "Snap",
    description: "A short, soft tap. The quietest of the set.",
    resource: "send_snap.wav",
  },
  silent: {
    label: "Silent",
    description: "Shows the notification without a sound. Vibration still follows your phone's settings.",
    resource: null,
  },
};

export function isNotificationSoundKey(value: unknown): value is NotificationSoundKey {
  return typeof value === "string" && (NOTIFICATION_SOUND_KEYS as readonly string[]).includes(value);
}

/** True for the imported-file choice. */
export function isCustomSoundKey(value: unknown): value is "custom" {
  return value === "custom";
}

/** The v3 channel id for a category and a BUILT-IN sound. Must equal `soundChannelFor` on the server. */
export function channelIdFor(category: SoundCategory, sound: NotificationSoundKey): string {
  const entry = SOUND_CATEGORIES.find((c) => c.key === category);
  if (!entry) throw new Error(`unknown notification category: ${category}`);
  if (isCustomSoundKey(sound)) {
    throw new Error(`the custom sound has no single channel - it is versioned per device (customChannelIdFor)`);
  }
  return `${entry.stem}_${sound}_v3`;
}

/**
 * The channel version cap. Mirrors the server's `custom_sound_version`
 * CHECK (0..999): versions are per device, one per import, and the cap keeps a
 * channel id forever short enough to be stable.
 */
export const CUSTOM_SOUND_MAX_VERSION = 999;

/**
 * The channel id for the imported file on THIS device: `<stem>_custom_v<N>`.
 * Must equal `soundChannelFor(route, "custom", version)` on the server. Version
 * 0 means "no imported file" and has no channel — the caller falls back to the
 * category default, never to a channel that would ring silent.
 */
export function customChannelIdFor(category: SoundCategory, version: number): string | null {
  const entry = SOUND_CATEGORIES.find((c) => c.key === category);
  if (!entry) throw new Error(`unknown notification category: ${category}`);
  if (!Number.isInteger(version) || version < 1) return null;
  return `${entry.stem}_custom_v${Math.min(version, CUSTOM_SOUND_MAX_VERSION)}`;
}

/**
 * Every channel the app creates for the BUILT-IN sounds: categories × sounds.
 * The custom channels are not here — they are created per device, per import
 * version, from the imported file (see `ensureCustomSoundChannels` in
 * lib/notificationSounds.ts).
 */
export function allSoundChannels(): Array<{
  id: string;
  category: SoundCategory;
  sound: NotificationSoundKey;
  name: string;
  resource: string | null;
}> {
  const out: ReturnType<typeof allSoundChannels> = [];
  for (const category of SOUND_CATEGORIES) {
    for (const sound of BUILT_IN_SOUND_KEYS) {
      out.push({
        id: channelIdFor(category.key, sound),
        category: category.key,
        sound,
        name: `${category.label} · ${BUILT_IN_SOUNDS[sound].label}`,
        resource: BUILT_IN_SOUNDS[sound].resource,
      });
    }
  }
  return out;
}

export type SoundPrefs = Partial<Record<SoundCategory, NotificationSoundKey>>;

/**
 * The stored choice for a category, or the default when none is stored or the
 * stored value is not a built-in key. A bad value must never break delivery.
 */
export function resolvedSound(prefs: unknown, category: SoundCategory): NotificationSoundKey {
  if (!prefs || typeof prefs !== "object") return DEFAULT_SOUND;
  const value = (prefs as Record<string, unknown>)[category];
  return isNotificationSoundKey(value) ? value : DEFAULT_SOUND;
}

/** The sound value to send to the server: only the categories that were explicitly chosen. */
export function prefsForServer(prefs: unknown): SoundPrefs {
  const out: SoundPrefs = {};
  for (const category of SOUND_CATEGORIES) {
    if (!prefs || typeof prefs !== "object") break;
    const value = (prefs as Record<string, unknown>)[category.key];
    if (isNotificationSoundKey(value)) out[category.key] = value;
  }
  return out;
}

/* ---------------------------------------------------------------------------
 * Imported sound files
 * ------------------------------------------------------------------------- */

/**
 * The formats a notification channel can play on Android. `.ogg`, `.mp3`, `.wav`
 * and `.m4a` are all decodable by Android's notification sound path. Other
 * containers (`.flac`, `.aac` in ADTS, `.opus`) are rejected here rather than
 * failing silently at delivery time.
 */
export const IMPORT_EXTENSIONS = ["mp3", "m4a", "wav", "ogg"] as const;
export const IMPORT_MAX_BYTES = 1024 * 1024; // 1 MB
/* The same bounds the server's register_custom_notification_sound enforces
   (202610180004). A file that passes here but not there is a bug in this pair. */
export const IMPORT_MIN_DURATION_MS = 300;
export const IMPORT_MAX_DURATION_MS = 10000;

export type ImportRejection =
  | "unsupported-format"
  | "too-large"
  | "too-long"
  | "too-short"
  | "empty"
  | "unreadable";

/** Validates a picked file's metadata. `durationMs` may be unknown (null) until decoded. */
export function validateImportCandidate(input: {
  name: string;
  sizeBytes: number | null;
  durationMs: number | null;
}): { ok: true } | { ok: false; reason: ImportRejection } {
  const ext = extensionOf(input.name);
  if (!ext || !(IMPORT_EXTENSIONS as readonly string[]).includes(ext)) return { ok: false, reason: "unsupported-format" };
  if (input.sizeBytes === null || !Number.isFinite(input.sizeBytes)) return { ok: false, reason: "unreadable" };
  if (input.sizeBytes <= 0) return { ok: false, reason: "empty" };
  if (input.sizeBytes > IMPORT_MAX_BYTES) return { ok: false, reason: "too-large" };
  if (input.durationMs !== null) {
    if (!Number.isFinite(input.durationMs) || input.durationMs <= 0) return { ok: false, reason: "unreadable" };
    if (input.durationMs < IMPORT_MIN_DURATION_MS) return { ok: false, reason: "too-short" };
    if (input.durationMs > IMPORT_MAX_DURATION_MS) return { ok: false, reason: "too-long" };
  }
  return { ok: true };
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/**
 * The MIME type the private `custom-sounds` bucket accepts for each extension
 * (the server's allow-list, 202610180004). An extension with no entry here is
 * not uploadable and was already refused by `validateImportCandidate`.
 */
export const IMPORT_MIME_TYPES: Record<string, string> = {
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
};

/** A short, printable display name. Strips control characters and path separators. */
export function sanitizeSoundName(raw: string): string {
  const cleaned = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/[\\/]/g, " ")
    .replace(/\.{2,}/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const withoutExt = cleaned.replace(/\.(mp3|m4a|wav|ogg)$/i, "").trim();
  const base = withoutExt.length > 0 ? withoutExt : "Imported sound";
  return base.length > 40 ? `${base.slice(0, 39).trimEnd()}…` : base;
}
