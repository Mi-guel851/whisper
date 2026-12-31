/**
 * ONE NOTIFICATION SWITCH — shared contract, web and native.
 *
 * Settings used to show the master `push_notifications` switch plus twelve
 * category switches. The product decision (2026-12-31) is a single visible
 * "Push notifications" toggle: on writes every underlying preference on,
 * off writes every one off. The columns and their server meanings are
 * unchanged — feed-activity columns (friends' posts, replies, likes,
 * reposts, quotes, mentions) still gate whether the Activity row is
 * recorded at all, while messages / whispers / verification still only
 * gate the device alert and always land in the inbox/Activity. Master-off
 * therefore also stops feed Activity entries from being recorded; the one
 * line of copy below says exactly that and nothing more.
 *
 * MIXED LEGACY STATE IS READ, NEVER REWRITTEN ON LOAD. Accounts that set
 * categories individually can hold any mix. The master displays ON when
 * ANY underlying preference is on (something can still alert/record, so
 * "off" would lie), and the first tap then turns everything off. Loading
 * a settings screen writes nothing.
 *
 * Columns are grouped by the migration that added them (`notify_likes`
 * 202612310007, the ringing set 202612310008). Reads and writes stay
 * tiered: a database that has not applied a migration yet errors on that
 * tier alone, the tier reads as on (NULL/absent = on, matching
 * `is distinct from false` in SQL), and a master write skips the missing
 * tier instead of failing the whole toggle — its writers do not exist
 * yet either. Once the migration lands those columns read as on, the
 * master honestly displays on (mixed), and one tap turns all off.
 */

export const NOTIFICATION_MASTER_COPY = {
  label: "Push notifications",
  detail:
    "Off stops alerts and feed Activity entries; chats and whispers still land in your inbox.",
} as const;

/** Every preference column the master switch owns, master column first. */
export const NOTIFICATION_PREF_KEYS = [
  "push_notifications",
  "notify_feed_posts",
  "notify_replies",
  "notify_likes",
  "notify_reposts",
  "notify_quotes",
  "notify_mentions",
  "notify_messages",
  "notify_whispers",
  "notify_verification",
  "notify_friend_requests",
  "notify_coin_transfers",
  "notify_calls",
] as const;

export type NotificationPrefKey = (typeof NOTIFICATION_PREF_KEYS)[number];

export type NotificationMasterPrefs = Record<NotificationPrefKey, boolean>;

/** Defaults read as ON: NULL means on, matching `is distinct from false`. */
export const DEFAULT_NOTIFICATION_PREFS: NotificationMasterPrefs = {
  push_notifications: true,
  notify_feed_posts: true,
  notify_replies: true,
  notify_likes: true,
  notify_reposts: true,
  notify_quotes: true,
  notify_mentions: true,
  notify_messages: true,
  notify_whispers: true,
  notify_verification: true,
  notify_friend_requests: true,
  notify_coin_transfers: true,
  notify_calls: true,
};

/** Preference columns grouped by the migration that added them. */
export const NOTIFICATION_PREF_TIERS: readonly (readonly NotificationPrefKey[])[] = [
  [
    "push_notifications",
    "notify_feed_posts",
    "notify_replies",
    "notify_friend_requests",
    "notify_coin_transfers",
    "notify_calls",
  ],
  ["notify_likes"],
  [
    "notify_reposts",
    "notify_quotes",
    "notify_mentions",
    "notify_messages",
    "notify_whispers",
    "notify_verification",
  ],
];

/**
 * What the one switch shows: on when ANY underlying preference is on.
 * A mixed legacy account therefore shows on, and its first tap (which
 * targets `!notificationMasterOn(prefs)`) turns everything off.
 */
export function notificationMasterOn(prefs: NotificationMasterPrefs): boolean {
  return NOTIFICATION_PREF_KEYS.some((key) => prefs[key]);
}

/** The full write for one master tap: every owned column, one value. */
export function notificationMasterPatch(value: boolean): NotificationMasterPrefs {
  const patch = {} as NotificationMasterPrefs;
  for (const key of NOTIFICATION_PREF_KEYS) patch[key] = value;
  return patch;
}

/** True when an error is "this column does not exist yet" (pre-migration). */
export function isMissingNotificationColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  if (code === "PGRST204" || code === "42703") return true;
  return (
    typeof message === "string" &&
    /column .* does not exist|could not find the .* column/i.test(message)
  );
}

export type NotificationTierWriter = (
  patch: Partial<NotificationMasterPrefs>
) => PromiseLike<{ error: unknown }>;

/**
 * Writes a preference patch tier by tier through the caller's profile-row
 * update. A missing-column tier is skipped (pre-migration: no column, no
 * writer, nothing to silence yet). On any other failure, tiers already
 * written are rolled back to `previous` when it is supplied (the master
 * toggle: a mixed legacy mix is restored, not flattened); without it
 * (offline-queue flush) partial progress stands and the caller keeps the
 * patch queued for an idempotent retry. Either way the original error is
 * rethrown. Rollback is best-effort: if it also fails, the next read
 * shows the server's truth (any-on).
 */
export async function writeNotificationPrefTiers(
  writeTier: NotificationTierWriter,
  patch: Partial<NotificationMasterPrefs>,
  previous?: NotificationMasterPrefs
): Promise<{ skippedTiers: number }> {
  const written: (readonly NotificationPrefKey[])[] = [];
  let skippedTiers = 0;
  for (const tier of NOTIFICATION_PREF_TIERS) {
    const tierPatch: Partial<NotificationMasterPrefs> = {};
    for (const key of tier) if (key in patch) tierPatch[key] = patch[key];
    if (Object.keys(tierPatch).length === 0) continue;
    const { error } = await writeTier(tierPatch);
    if (!error) {
      written.push(tier);
      continue;
    }
    if (isMissingNotificationColumnError(error)) {
      skippedTiers += 1;
      continue;
    }
    if (previous) {
      for (const done of written) {
        const restore: Partial<NotificationMasterPrefs> = {};
        for (const key of done) if (key in patch) restore[key] = previous[key];
        try {
          await writeTier(restore);
        } catch {
          /* Best effort — the original error is the one that matters. */
        }
      }
    }
    throw error;
  }
  return { skippedTiers };
}

/** One master tap: every owned column to `value`, exact rollback. */
export async function writeNotificationMaster(
  writeTier: NotificationTierWriter,
  value: boolean,
  previous: NotificationMasterPrefs
): Promise<{ skippedTiers: number }> {
  return writeNotificationPrefTiers(writeTier, notificationMasterPatch(value), previous);
}
