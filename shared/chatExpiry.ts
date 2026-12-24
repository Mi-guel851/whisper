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
  detail:
    "Messages, photos and voice notes are permanently deleted 24 hours after they are sent for both people.",
  optOutDetail:
    "Turn this off to keep your chats. If either person leaves it on for their own account, your shared conversations are still kept.",
  onToast: "Chats will disappear after 24 hours.",
  offToast: "Your chats will stay until you delete them.",
  privacyNote:
    "By default, 1:1 chat messages are permanently deleted after 24 hours for both people. Turn this off in Settings to keep chats.",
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
