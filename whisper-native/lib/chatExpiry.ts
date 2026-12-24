import { supabase } from "@/lib/supabase";
import { purgeExpiredLocalMessages } from "@/lib/localFirst/repository";
import {
  CHAT_EXPIRY_SWEEP_INTERVAL_MS,
  sweepMyExpiredDirectMessages,
} from "../../shared/chatExpiry";

let lastPurgeAt = 0;

/**
 * 24-hour expiry for the native local-first cache.
 *
 * Two things happen when a user opens the inbox or a chat:
 *   1. `sweep_my_expired_direct_messages()` hard-deletes expired rows on the
 *      server (throttled in shared/chatExpiry), firing the DELETE broadcasts
 *      that open threads already handle via `tombstoneMessage`.
 *   2. `chat_expiry_conversation_ids()` tells us which of this user's threads
 *      are still on the 24-hour clock (BOTH participants opted in), so cached
 *      messages older than 24 hours are purged from SQLite, along with their
 *      reactions, cached media files and inbox previews — even if the app was
 *      closed when the server deleted them and no broadcast was received.
 */
export async function sweepAndPurgeExpiredChats(userId: string): Promise<number> {
  try {
    void sweepMyExpiredDirectMessages(supabase);
    if (Date.now() - lastPurgeAt < CHAT_EXPIRY_SWEEP_INTERVAL_MS) return 0;
    lastPurgeAt = Date.now();

    const { data, error } = await supabase.rpc("chat_expiry_conversation_ids");
    if (error || !Array.isArray(data)) return 0;
    return await purgeExpiredLocalMessages(userId, data as string[]);
  } catch {
    return 0; // Never block opening a chat on a cleanup error.
  }
}
