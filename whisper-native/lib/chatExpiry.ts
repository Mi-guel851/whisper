import { supabase } from "@/lib/supabase";
import { getLocalValue, purgeExpiredLocalMessages, setLocalValue } from "@/lib/localFirst/repository";
import { forgetCallEntriesWhere, forgetTranscriptWhere } from "@/lib/transcriptMemory";
import type { CallEntryInfo } from "@/lib/calls/callFormat";
import {
  CALL_LOG_RETENTION_MS,
  CHAT_EXPIRY_SWEEP_INTERVAL_MS,
  isCallEntryVisible,
  pruneExpiredCallEntries,
  sweepMyExpiredDirectMessages,
} from "../../shared/chatExpiry";

let lastPurgeAt = 0;

/** Where the last known "on the 24-hour clock" set is kept for cold starts. */
const CLOCK_KEY = "chat-expiry:conversations";

const NO_CLOCK: ReadonlySet<string> = new Set<string>();
let clockIds: ReadonlySet<string> | null = null;
let clockOwner: string | null = null;
let hydrateTask: Promise<ReadonlySet<string>> | null = null;

function bindClock(owner: string) {
  if (clockOwner !== owner) {
    clockOwner = owner;
    clockIds = null;
    hydrateTask = null;
  }
}

/**
 * THE 24-HOUR CLOCK, SYNCHRONOUSLY — for call cards.
 *
 * Call history is part of the conversation timeline, so it expires with the
 * messages. The server enforces that (see
 * supabase/migrations/202612270001_call_logs_24h_expiry.sql), but the thread
 * also holds a *cached* call page on this phone; that copy has to know the rule
 * before the network answers, or a chat would open showing calls the server no
 * longer has.
 *
 * `chat_expiry_conversation_ids()` is the authority. Its answer is kept in
 * memory for the session and persisted beside the local database, so:
 *
 *   - opening the inbox or any chat fills it (see sweepAndPurgeExpiredChats);
 *   - a cold start into a deep-linked chat hydrates it from disk
 *     (hydrateExpiryClock) before the first render can matter;
 *   - an UNKNOWN conversation is treated as "not on the clock" and keeps its
 *     call cards. Guessing the other way would hide a call log from a person
 *     who explicitly turned the setting off — the server's RLS is the
 *     authority, and it never hides an opted-out row.
 */
export function expiryConversationIds(): ReadonlySet<string> {
  return clockIds ?? NO_CLOCK;
}

export function isConversationOnExpiryClock(conversationId: string | null | undefined): boolean {
  if (!conversationId || !clockIds) return false;
  return clockIds.has(conversationId);
}

/** Test hook: forget the in-memory clock (the persisted copy is untouched). */
export function resetExpiryClockCache() {
  clockIds = null;
  clockOwner = null;
  hydrateTask = null;
  lastPurgeAt = 0;
}

async function rememberClock(userId: string, ids: readonly string[]) {
  bindClock(userId);
  clockIds = new Set(ids);
  try {
    await setLocalValue(userId, CLOCK_KEY, [...ids]);
  } catch {
    /* A failed mirror costs one cold-start RPC, never correctness. */
  }
  return clockIds;
}

/**
 * Read the persisted clock set (cold start, deep link straight into a chat).
 * Idempotent and single-flight; never throws.
 */
export async function hydrateExpiryClock(userId: string): Promise<ReadonlySet<string>> {
  bindClock(userId);
  if (clockIds) return clockIds;
  if (!hydrateTask) {
    hydrateTask = (async () => {
      try {
        const stored = await getLocalValue<string[]>(userId, CLOCK_KEY, []);
        const ids = Array.isArray(stored) ? stored.filter((value) => typeof value === "string") : [];
        if (clockOwner !== userId) return NO_CLOCK;
        clockIds = new Set(ids);
        return clockIds;
      } catch {
        return NO_CLOCK;
      } finally {
        hydrateTask = null;
      }
    })();
  }
  return hydrateTask;
}

/**
 * Drop the expired call cards from this phone's copy of a thread.
 *
 * The cached page is a JSON array under `call-logs:<conversationId>` (written by
 * the thread screen). Expired entries are removed from that copy AND from the
 * in-memory snapshot the next open paints from, so a call cannot reappear for a
 * frame on the way back in.
 */
export async function purgeExpiredLocalCallHistory(
  userId: string,
  conversationIds: readonly string[],
  now: number = Date.now()
): Promise<number> {
  if (!conversationIds.length) return 0;
  let removed = 0;
  for (const conversationId of conversationIds) {
    const key = `call-logs:${conversationId}`;
    try {
      const cached = await getLocalValue<CallEntryInfo[]>(userId, key, []);
      if (!Array.isArray(cached) || !cached.length) continue;
      /* ONE predicate, the same one the server policy and the thread's timeline
         use — the cache, the screen and Postgres must never disagree about
         which call counts as expired. */
      const kept = pruneExpiredCallEntries(cached, true, now);
      if (kept.length === cached.length) continue;
      removed += cached.length - kept.length;
      await setLocalValue(userId, key, kept);
      forgetCallEntriesWhere(userId, conversationId, (entry) => !isCallEntryVisible(entry.started_at, true, now));
    } catch {
      /* One unreadable cache entry must not abort the rest of the purge. */
    }
  }
  return removed;
}

/**
 * 24-hour expiry for the native local-first cache.
 *
 * Two things happen when a user opens the inbox or a chat:
 *   1. `sweep_my_expired_direct_messages()` hard-deletes expired rows on the
 *      server (throttled in shared/chatExpiry) — messages AND, since
 *      202612270001, the call cards that belong to the same conversation,
 *      which fires the DELETE broadcasts open threads already handle.
 *   2. `chat_expiry_conversation_ids()` tells us which of this user's threads
 *      are still on the 24-hour clock (BOTH participants opted in), so cached
 *      messages — with their reactions, cached media files and inbox previews —
 *      and cached call history are purged from this phone, even if the app was
 *      closed when the server deleted them and no broadcast was received.
 */
/**
 * Purge this phone's expired copy for a known clock set: cached messages
 * (with reactions/media/previews), cached call history, and the RAM
 * transcript snapshot that mirrors them. Shared by the fresh-RPC path and
 * the offline/throttled paths — the known set is the best answer the phone
 * has in all three, and expired content must not survive just because the
 * network (or the throttle window) kept the RPC from answering.
 */
async function purgeKnownClock(userId: string, ids: ReadonlySet<string>): Promise<number> {
  if (!ids.size) return 0;
  const purged = await purgeExpiredLocalMessages(userId, [...ids]);
  await purgeExpiredLocalCallHistory(userId, [...ids]);
  if (purged) {
    /* Messages left a thread: the RAM snapshot that mirrors them must lose
       exactly those rows, or the next open would paint history the database
       just deleted. The conversation row and the surviving call cards stay —
       the header must still open instantly. */
    const cutoff = Date.now() - CALL_LOG_RETENTION_MS;
    for (const conversationId of ids) {
      forgetTranscriptWhere(userId, conversationId, (row) => {
        const at = Date.parse(row.created_at ?? "");
        return Number.isFinite(at) && at < cutoff;
      });
    }
  }
  return purged;
}

export async function sweepAndPurgeExpiredChats(userId: string): Promise<number> {
  try {
    void sweepMyExpiredDirectMessages(supabase);
    bindClock(userId);
    if (Date.now() - lastPurgeAt < CHAT_EXPIRY_SWEEP_INTERVAL_MS) {
      /* Still bound to a remembered set: purge caches against it without
         paying for a second RPC inside the throttle window. Hydrate from
         disk first — a cold start inside the window must not skip the
         message purge just because memory is empty. */
      const known = clockIds ?? (await hydrateExpiryClock(userId));
      return purgeKnownClock(userId, known);
    }
    lastPurgeAt = Date.now();

    const { data, error } = await supabase.rpc("chat_expiry_conversation_ids");
    if (error || !Array.isArray(data)) {
      /* Offline / RPC error: the last known set is still the best answer
         this phone has, and the cached messages and call pages must
         follow it — expiry does not pause for connectivity. */
      const known = clockIds ?? (await hydrateExpiryClock(userId));
      return purgeKnownClock(userId, known);
    }
    const ids = await rememberClock(userId, (data as string[]).filter((value) => typeof value === "string"));
    return purgeKnownClock(userId, ids);
  } catch {
    return 0; // Never block opening a chat on a cleanup error.
  }
}
