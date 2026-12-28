/**
 * 24-HOUR DIRECT CHAT EXPIRY — shared contract, web and native.
 *
 * The database owns the rule (202612240001_dm_24h_expiry.sql): every profile
 * defaults to `chat_auto_delete_24h = true`, messages in a conversation are
 * hard-deleted 24 hours after they were sent while BOTH participants are opted
 * in, and either person can switch it off in Settings to keep their shared
 * chats. This module holds the column name, the mirrored user-facing copy, and
 * the throttled lazy sweep both clients call when opening a chat or the inbox.
 */

export const CHAT_AUTO_DELETE_24H_COLUMN = "chat_auto_delete_24h";

export const CHAT_EXPIRY_COPY = {
  label: "Delete chats after 24 hours",
  /* Call history is part of the conversation, not a separate archive: the
     entries sit between the messages they interrupted, so they leave on the
     same clock. Saying so here is what keeps the setting honest — a promise
     about "messages" that quietly spares the call list is not the promise. */
  detail:
    "Messages, photos, voice notes and call history are permanently deleted 24 hours after they are sent for both people.",
  optOutDetail:
    "Turn this off to keep your chats. If either person leaves it on for their own account, your shared conversations are still kept.",
  onToast: "Chats will disappear after 24 hours.",
  offToast: "Your chats will stay until you delete them.",
  privacyNote:
    "By default, 1:1 chat messages and call history are permanently deleted after 24 hours for both people. Turn this off in Settings to keep chats.",
  searchKeywords: ["24 hours", "disappear", "auto delete", "expiring chats", "snapchat", "chat deletion"],
} as const;

/** Minimum gap between lazy client sweeps (5 minutes, like the Cloudinary drain). */
export const CHAT_EXPIRY_SWEEP_INTERVAL_MS = 5 * 60 * 1000;

export type SweepRpcClient = {
  rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ error: unknown }>;
};

let lastSweepAt = 0;

/**
 * Ask Postgres to physically delete this user's expired messages. Cheap and
 * idempotent: the SQL predicate skips opted-out conversations and fresh
 * messages, and we throttle so opening a chat does not fire a write on every
 * render. Errors are swallowed deliberately — expiry is also enforced by RLS
 * and by the server cron backstop, so a failed lazy sweep must never block a
 * screen from loading.
 */
export async function sweepMyExpiredDirectMessages(
  client: SweepRpcClient,
  now = Date.now()
): Promise<boolean> {
  if (now - lastSweepAt < CHAT_EXPIRY_SWEEP_INTERVAL_MS) return false;
  lastSweepAt = now;
  try {
    const { error } = await client.rpc("sweep_my_expired_direct_messages", { p_limit: 100 });
    return !error;
  } catch {
    return false;
  }
}

/** Test hook: reset the process-wide throttle. */
export function resetChatExpirySweepThrottle() {
  lastSweepAt = 0;
}

/* ------------------------------------------------------------------------- *
 * Call history follows the same clock
 *
 * A call card is a row of the conversation timeline, not an audit log the
 * users cannot see: the web and native clients interleave call_logs with
 * direct_messages so a call sits between the messages it interrupted. That is
 * exactly how WhatsApp treats "Missed voice call" entries, and it is why the
 * 24-hour rule has to cover them — otherwise a chat empties of messages while
 * a list of who called whom survives, which is both inconsistent and a
 * privacy surprise.
 *
 * The database is the enforcer (202612270001_call_logs_24h_expiry.sql): a
 * restrictive SELECT policy hides aged call rows from both participants while
 * both are opted in, and the existing sweep hard-deletes them. These helpers
 * exist for the copies the database cannot see — a client's own cached page —
 * and for rendering a page that was fetched before the boundary was crossed.
 * ------------------------------------------------------------------------- */

/** The same 24 hours as the messages, in milliseconds. */
export const CALL_LOG_RETENTION_MS = 24 * 60 * 60 * 1000;

/** Default-ON, mirroring `profiles.chat_auto_delete_24h`. */
export function isOnChatExpiryClock(autoDelete: boolean | null | undefined): boolean {
  return autoDelete !== false;
}

/**
 * Should this call card still be shown?
 *
 * Unknown (`null`/`undefined`) auto-delete means "not known to be on the
 * clock" and therefore keeps the card: the server's RLS is the authority, and
 * a client that guessed "expire" from a missing read would hide calls that
 * belong to a chat someone chose to keep. An unparseable timestamp likewise
 * keeps the row — never hide history because a stamp was unreadable.
 */
export function isCallEntryVisible(
  startedAt: string | number | null | undefined,
  onClock: boolean,
  now = Date.now()
): boolean {
  if (!onClock) return true;
  const at = typeof startedAt === "number" ? startedAt : Date.parse(String(startedAt ?? ""));
  if (!Number.isFinite(at)) return true;
  return now - at < CALL_LOG_RETENTION_MS;
}

/** Filter a cached call page to what the clock still allows. */
export function pruneExpiredCallEntries<T extends { started_at: string | number | null | undefined }>(
  entries: readonly T[],
  onClock: boolean,
  now = Date.now()
): T[] {
  if (!onClock || !entries.length) return [...entries];
  return entries.filter((entry) => isCallEntryVisible(entry.started_at, true, now));
}
