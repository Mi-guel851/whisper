import * as SQLite from "expo-sqlite";

import type { DirectMessage } from "./types";

/**
 * Durable per-conversation message transcript, stored in expo-sqlite.
 *
 * Why SQLite when offlineCache (now MMKV-backed) already persists JSON
 * blobs? A transcript blob rewrites the whole conversation on every new
 * message — O(conversation size) per send, and the whole blob is parsed
 * to render. The table below upserts one row per message instead: writes
 * are O(1), reads are one indexed range scan, and (future) pagination is
 * a LIMIT clause instead of a slice of a giant string.
 *
 * This store is a CACHE, not a source of truth — the server remains
 * authoritative, every row is a JSON copy of the verified DirectMessage
 * shape, and any failure (old APK without the native module, DB locked,
 * schema drift) is swallowed so the screen falls back to the existing
 * blob cache / network path untouched. Nothing here can lose a message:
 * the outbox (MMKV) still owns unsent state; this only accelerates reads.
 */

let db: SQLite.SQLiteDatabase | null | undefined;

function open(): SQLite.SQLiteDatabase | null {
  if (db !== undefined) return db;
  try {
    db = SQLite.openDatabaseSync("whisper.db");
    db.execSync(
      `CREATE TABLE IF NOT EXISTS messages (
         conversation_id TEXT NOT NULL,
         id TEXT NOT NULL,
         sent_at INTEGER NOT NULL,
         body TEXT NOT NULL,
         PRIMARY KEY (conversation_id, id)
       );
       CREATE INDEX IF NOT EXISTS idx_messages_conv_time
         ON messages (conversation_id, sent_at DESC);`
    );
  } catch (error) {
    // Native module missing (pre-rebuild build) or DB unavailable: the
    // blob cache keeps working exactly as before.
    console.warn("[messageStore] unavailable, falling back to blob cache:", error);
    db = null;
  }
  return db;
}

/** Upserts a batch of messages (used after fetch/reconcile and on send). */
export function saveTranscript(conversationId: string, messages: readonly DirectMessage[]): void {
  const handle = open();
  if (!handle || messages.length === 0) return;
  try {
    handle.withTransactionSync(() => {
      for (const message of messages) {
        handle.runSync(
          "INSERT OR REPLACE INTO messages (conversation_id, id, sent_at, body) VALUES (?, ?, ?, ?)",
          conversationId,
          message.id,
          Date.parse(message.created_at) || 0,
          JSON.stringify(message)
        );
      }
    });
  } catch (error) {
    console.warn("[messageStore] save failed:", error);
  }
}

/** Newest `limit` messages for a conversation, oldest-first (render order). */
export function loadTranscript(conversationId: string, limit = 120): DirectMessage[] | null {
  const handle = open();
  if (!handle) return null;
  try {
    const rows = handle.getAllSync<{ body: string }>(
      "SELECT body FROM messages WHERE conversation_id = ? ORDER BY sent_at DESC LIMIT ?",
      conversationId,
      limit
    );
    if (rows.length === 0) return null;
    const parsed: DirectMessage[] = [];
    for (let i = rows.length - 1; i >= 0; i -= 1) {
      try {
        parsed.push(JSON.parse(rows[i].body) as DirectMessage);
      } catch {
        /* one corrupt row must not blank the conversation */
      }
    }
    return parsed.length > 0 ? parsed : null;
  } catch (error) {
    console.warn("[messageStore] load failed:", error);
    return null;
  }
}

/** Remove rows deleted from an authoritative server page or realtime event. */
export function removeTranscriptMessages(conversationId: string, ids: string[]): void {
  const handle = open();
  if (!handle || !conversationId || !ids.length) return;
  try {
    handle.withTransactionSync(() => {
      for (const id of ids) {
        handle.runSync("DELETE FROM messages WHERE conversation_id = ? AND id = ?", conversationId, id);
      }
    });
  } catch (error) {
    console.warn("[messageStore] remove failed:", error);
  }
}

/** Drops one conversation (e.g. after leave/delete) or everything. */
export function clearTranscript(conversationId?: string): void {
  const handle = open();
  if (!handle) return;
  try {
    if (conversationId) handle.runSync("DELETE FROM messages WHERE conversation_id = ?", conversationId);
    else handle.runSync("DELETE FROM messages");
  } catch (error) {
    console.warn("[messageStore] clear failed:", error);
  }
}
