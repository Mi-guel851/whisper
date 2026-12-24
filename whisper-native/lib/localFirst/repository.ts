import { pendingMessage } from "./pendingMessage";
import { mergePrivateMessage } from "./messageMerge";
import { isCachedTranscriptMessage, messageTime } from "../messageStoreCore";
import type { ChatReaction, ConversationRow, DirectMessage } from "../types";
import {
  withAccountDb,
  notifyLocal,
  getLocalValue,
  setLocalValue,
} from "./database";
import { validOwner } from "./account";
import { forgetMediaForMessages } from "./media";
export type LocalInbox = {
  rows: ConversationRow[];
  previews: Record<string, DirectMessage>;
  unread: Record<string, number>;
  locked: string[];
  friendIds: string[];
};
export const EMPTY_INBOX: LocalInbox = {
  rows: [],
  previews: {},
  unread: {},
  locked: [],
  friendIds: [],
};
export function ownedConversation(
  owner: string,
  row: ConversationRow | null | undefined
): row is ConversationRow {
  return (
    !!row &&
    validOwner(row.id) &&
    (row.user_a === owner || row.user_b === owner)
  );
}
export async function saveConversations(
  owner: string,
  rows: readonly ConversationRow[],
  authoritative = false
) {
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      for (const row of rows) {
        if (!ownedConversation(owner, row)) continue;
        await db.runAsync(
          `INSERT INTO conversations(id,peer_id,stamp,body,revoked) VALUES(?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET peer_id=excluded.peer_id,stamp=excluded.stamp,body=excluded.body,revoked=0`,
          [
            row.id,
            row.user_a === owner ? row.user_b : row.user_a,
            row.latest_message_at ?? row.last_message_at ?? "",
            JSON.stringify(row),
          ]
        );
      }
      // Only an exhaustive server result can revoke omitted conversations.
      if (authoritative) {
        const ids = new Set(rows.map((r) => r.id));
        const old = await db.getAllAsync<{ id: string }>(
          "SELECT id FROM conversations WHERE revoked=0"
        );
        for (const row of old)
          if (!ids.has(row.id))
            await db.runAsync("UPDATE conversations SET revoked=1 WHERE id=?", [
              row.id,
            ]);
      }
    });
  });
  notifyLocal(owner);
}
export async function localConversation(
  owner: string,
  id: string
): Promise<ConversationRow | null> {
  return withAccountDb(owner, async (db) => {
    const row = await db.getFirstAsync<{ body: string }>(
      "SELECT body FROM conversations WHERE id=? AND revoked=0",
      [id]
    );
    if (!row) return null;
    try {
      const value = JSON.parse(row.body);
      return ownedConversation(owner, value) ? value : null;
    } catch {
      return null;
    }
  });
}
export async function canReadConversation(owner: string, id: string) {
  return !!(await localConversation(owner, id));
}
export async function revokeConversation(owner: string, id: string) {
  await withAccountDb(owner, async (db) => {
    await db.runAsync("UPDATE conversations SET revoked=1 WHERE id=?", [id]);
  });
  notifyLocal(owner);
}
/** Opening a thread clears its badge on this device immediately. The next
 * server refresh still owns the real count; this is what keeps an offline
 * restart from resurrecting a badge the reader already cleared. */
export async function clearConversationUnread(owner: string, id: string) {
  await withAccountDb(owner, async (db) => {
    await db.runAsync("UPDATE conversations SET unread=0 WHERE id=?", [id]);
  });
  notifyLocal(owner);
}
export async function saveInbox(owner: string, inbox: LocalInbox) {
  await saveConversations(owner, inbox.rows);
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      for (const preview of Object.values(inbox.previews)) {
        if (!isCachedTranscriptMessage(preview, preview.conversation_id) || preview.send_state) continue;
        const conversation = await db.getFirstAsync("SELECT id FROM conversations WHERE id=? AND revoked=0", [preview.conversation_id]);
        if (!conversation) continue;
        const dead = await db.getFirstAsync(
          "SELECT id FROM tombstones WHERE kind=? AND id=?",
          ["message", preview.id]
        );
        if (!dead) {
          const saved = await db.getFirstAsync<{ body: string }>(
            "SELECT body FROM messages WHERE conversation_id=? AND id=?", [preview.conversation_id, preview.id]
          );
          let previous: DirectMessage | undefined;
          if (saved) {
            try {
              const parsed: unknown = JSON.parse(saved.body);
              if (isCachedTranscriptMessage(parsed, preview.conversation_id)) previous = parsed;
            } catch { /* A corrupt cached row can be repaired by this valid preview. */ }
          }
          const merged = mergePrivateMessage(previous, preview);
          await db.runAsync(
            "INSERT OR REPLACE INTO messages(conversation_id,id,sent_at,body) VALUES(?,?,?,?)",
            [
              preview.conversation_id,
              preview.id,
              messageTime(preview.created_at),
              JSON.stringify({
                ...merged,
                media_url:
                  merged.is_view_once !== false ? null : merged.media_url,
              }),
            ]
          );
        }
      }
      for (const row of inbox.rows)
        await db.runAsync(
          "UPDATE conversations SET unread=?,locked=? WHERE id=?",
          [
            inbox.unread[row.id] ?? 0,
            inbox.locked.includes(row.id) ? 1 : 0,
            row.id,
          ]
        );
      await db.runAsync(
        "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
        ["friend-ids", JSON.stringify(inbox.friendIds)]
      );
    });
  });
  notifyLocal(owner);
}
export async function localInbox(owner: string): Promise<LocalInbox> {
  return withAccountDb(owner, async (db) => {
    const rows = await db.getAllAsync<{
      id: string;
      body: string;
      unread: number;
      locked: number;
    }>(
      "SELECT id,body,unread,locked FROM conversations WHERE revoked=0 ORDER BY stamp DESC,id DESC LIMIT 1000"
    );
    const result: LocalInbox = {
      ...EMPTY_INBOX,
      rows: [],
      previews: {},
      unread: {},
      locked: [],
      friendIds: [],
    };
    for (const row of rows) {
      try {
        const c = JSON.parse(row.body);
        if (!ownedConversation(owner, c)) continue;
        result.rows.push(c);
        result.unread[row.id] = row.unread;
        if (row.locked) result.locked.push(row.id);
      } catch {}
    }
    const previews = await db.getAllAsync<{ body: string }>(
      `SELECT m.body FROM conversations c JOIN messages m ON m.rowid=(SELECT rowid FROM messages WHERE conversation_id=c.id ORDER BY sent_at DESC,id DESC LIMIT 1) WHERE c.revoked=0 ORDER BY c.stamp DESC,c.id DESC LIMIT 1000`
    );
    for (const row of previews) {
      try {
        const value = JSON.parse(row.body) as DirectMessage;
        if (value.conversation_id)
          result.previews[value.conversation_id] = value;
      } catch {}
    }
    const friends = await db.getFirstAsync<{ value: string }>(
      "SELECT value FROM sync_state WHERE key=?",
      ["friend-ids"]
    );
    try {
      result.friendIds = JSON.parse(friends?.value ?? "[]");
    } catch {}
    const pending = await db.getAllAsync<{ body: string }>(
      "SELECT body FROM outbox WHERE json_extract(body,'$.kind') IS NULL OR json_extract(body,'$.kind') IN ('text','voice','photo','sticker') ORDER BY created_at ASC"
    );
    for (const row of pending) {
      try {
        const entry = JSON.parse(row.body);
        if (
          entry.senderId !== owner ||
          !result.rows.some((c) => c.id === entry.conversationId)
        )
          continue;
        const preview = pendingMessage(entry),
          old = result.previews[entry.conversationId];
        if (!old || Date.parse(old.created_at) <= entry.createdAt)
          result.previews[entry.conversationId] = preview;
      } catch {}
    }
    return result;
  });
}
/** Cached message text, not only the latest preview. This is what makes the
 * inbox search useful offline; the caller debounces it because the local
 * database is encrypted and a scan is more expensive than filtering rows. */
export async function searchConversationIds(owner: string, query: string, limit = 200) {
  const term = query.trim();
  if (!term) return new Set<string>();
  const escaped = term.replace(/[\\%_]/g, (value) => `\\${value}`);
  return withAccountDb(owner, async (db) => {
    const rows = await db.getAllAsync<{ conversation_id: string }>(
      `SELECT DISTINCT m.conversation_id FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.revoked=0 AND json_extract(m.body,'$.content') COLLATE NOCASE LIKE ? ESCAPE '\\' LIMIT ?`,
      [`%${escaped}%`, limit]
    );
    return new Set(rows.map((row) => row.conversation_id));
  });
}
export async function saveReactions(
  owner: string,
  messageIds: string[],
  rows: ChatReaction[]
) {
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      for (const id of messageIds)
        await db.runAsync("DELETE FROM reactions WHERE message_id=?", [id]);
      for (const row of rows)
        await db.runAsync(
          "INSERT OR REPLACE INTO reactions(message_id,user_id,emoji,created_at) VALUES(?,?,?,?)",
          [row.message_id, row.user_id, row.emoji, row.created_at ?? null]
        );
    });
  });
  notifyLocal(owner);
}
export async function localReactions(
  owner: string,
  conversationId: string,
  messageIds?: readonly string[]
) {
  return withAccountDb(owner, async (db) => {
    const ids = messageIds ? new Set(messageIds) : null;
    const rows = await db.getAllAsync<ChatReaction>(
      "SELECT r.* FROM reactions r JOIN messages m ON m.id=r.message_id JOIN conversations c ON c.id=m.conversation_id WHERE m.conversation_id=? AND c.revoked=0",
      [conversationId]
    );
    const result = new Map(
      rows
        .filter((row) => !ids || ids.has(row.message_id))
        .map((row) => [`${row.message_id}:${row.user_id}`, row])
    );
    const pending = await db.getAllAsync<{ body: string }>(
      "SELECT body FROM outbox WHERE conversation_id=? AND json_extract(body,'$.kind')='reaction' ORDER BY created_at,id",
      [conversationId]
    );
    for (const record of pending) {
      try {
        const entry = JSON.parse(record.body);
        if (entry.error || (ids && !ids.has(entry.targetId))) continue;
        const key = `${entry.targetId}:${owner}`;
        if (entry.emoji)
          result.set(key, {
            message_id: entry.targetId,
            user_id: owner,
            emoji: entry.emoji,
          });
        else result.delete(key);
      } catch {}
    }
    return [...result.values()];
  });
}
export async function tombstoneMessage(
  owner: string,
  id: string,
  conversationId: string
) {
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        "INSERT OR REPLACE INTO tombstones(kind,id,conversation_id,stamp) VALUES(?,?,?,?)",
        ["message", id, conversationId, Date.now()]
      );
      await db.runAsync("DELETE FROM messages WHERE id=?", [id]);
      await db.runAsync("DELETE FROM reactions WHERE message_id=?", [id]);
    });
  });
  notifyLocal(owner);
}
/**
 * Purge locally cached messages older than 24 hours for conversations whose
 * both participants are on the default auto-delete clock. Called when the app
 * reopens after offline time, when no DELETE broadcast could have arrived.
 * Mirrors the server's hard delete: messages, reactions, media files, and the
 * inbox preview are all removed so expired content cannot be recovered from
 * the device either.
 */
export async function purgeExpiredLocalMessages(
  owner: string,
  conversationIds: string[],
  cutoffMs: number = Date.now() - 24 * 60 * 60 * 1000
) {
  if (!conversationIds.length) return 0;
  const doomed = await withAccountDb(owner, async (db) => {
    const placeholders = conversationIds.map(() => "?").join(",");
    return db.getAllAsync<{ conversation_id: string; id: string }>(
      `SELECT conversation_id, id FROM messages WHERE conversation_id IN (${placeholders}) AND sent_at < ?`,
      [...conversationIds, cutoffMs]
    );
  });
  if (!doomed.length) return 0;

  const ids = doomed.map((row) => row.id);
  await forgetMediaForMessages(owner, ids);
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      const placeholders = ids.map(() => "?").join(",");
      await db.runAsync(`DELETE FROM reactions WHERE message_id IN (${placeholders})`, ids);
      await db.runAsync(`DELETE FROM messages WHERE id IN (${placeholders})`, ids);
      for (const row of doomed) {
        await db.runAsync(
          "INSERT OR REPLACE INTO tombstones(kind,id,conversation_id,stamp) VALUES(?,?,?,?)",
          ["message", row.id, row.conversation_id, Date.now()]
        );
      }
    });
  });
  notifyLocal(owner);
  return doomed.length;
}

export { getLocalValue, setLocalValue };
