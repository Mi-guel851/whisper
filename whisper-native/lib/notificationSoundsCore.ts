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
 * channel for the sound its device chose. The original `*_chime_v1` channels are
 * left exactly as they were, so nothing already delivered is disturbed.
 *
 * WHAT THIS CAN AND CANNOT DO
 *
 *   - Built-in sounds: bundled into the APK as Android raw resources, so the
 *     channel can name them. These work for background, killed and locked
 *     delivery, subject to the phone's own sound, volume and Do Not Disturb.
 *   - Silent: a channel with no sound.
 *   - Imported files: an Android channel can only name a sound that is part of
 *     the APK, and an imported file exists only at runtime. So imported sounds
 *     are stored, previewed, renamed and removed on the phone, and they are NOT
 *     offered as background notification sounds. The Settings screen says so.
 */

/** Routable categories. Keys match the server's `SoundCategoryKey`. */
export const SOUND_CATEGORIES = [
  { key: "message", label: "Direct messages", stem: "messages", description: "New chat messages from your conversations." },
  { key: "call", label: "Calls", stem: "calls", description: "Incoming and missed calls." },
  { key: "friend_request", label: "Friend requests", stem: "friend_requests", description: "New friend requests." },
  { key: "feed", label: "Public activity", stem: "feed", description: "Replies, reactions and reposts on your posts." },
] as const;

export type SoundCategory = (typeof SOUND_CATEGORIES)[number]["key"];

/** Built-in sound keys. Keep in step with `NOTIFICATION_SOUND_KEYS` on the server. */
export const NOTIFICATION_SOUND_KEYS = ["whisper_chime", "ring_burst", "send_snap", "silent"] as const;
export type NotificationSoundKey = (typeof NOTIFICATION_SOUND_KEYS)[number];

export const DEFAULT_SOUND: NotificationSoundKey = "whisper_chime";

/**
 * The built-in catalogue. `resource` is the Android raw resource file name, which
 * must be lowercase letters, digits and underscores (the `.wav` extension is
 * allowed). Hyphenated source files are copied to underscore names for this reason.
 */
export const BUILT_IN_SOUNDS: Record<NotificationSoundKey, { label: string; description: string; resource: string | null }> = {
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

/** The v2 channel id for a category and sound. Must equal `soundChannelFor` on the server. */
export function channelIdFor(category: SoundCategory, sound: NotificationSoundKey): string {
  const entry = SOUND_CATEGORIES.find((c) => c.key === category);
  if (!entry) throw new Error(`unknown notification category: ${category}`);
  return `${entry.stem}_${sound}_v2`;
}

/** Every channel the app creates for the sound feature: categories × sounds. */
export function allSoundChannels(): Array<{
  id: string;
  category: SoundCategory;
  sound: NotificationSoundKey;
  name: string;
  resource: string | null;
}> {
  const out: ReturnType<typeof allSoundChannels> = [];
  for (const category of SOUND_CATEGORIES) {
    for (const sound of NOTIFICATION_SOUND_KEYS) {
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
export const IMPORT_MAX_DURATION_MS = 5000; // notification sounds are short

export type ImportRejection =
  | "unsupported-format"
  | "too-large"
  | "too-long"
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
    if (input.durationMs > IMPORT_MAX_DURATION_MS) return { ok: false, reason: "too-long" };
  }
  return { ok: true };
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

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
