import { pendingMessage } from "./pendingMessage";
import { mergePrivateMessage } from "./messageMerge";
import { isCachedTranscriptMessage, messageTime } from "../messageStoreCore";
import type { ChatReaction, ConversationRow, DirectMessage, Profile } from "../types";
import type { InboxCursor, InboxDelta } from "../inboxDeltaCore";
import {
  withAccountDb,
  notifyLocal,
  getLocalValue,
  setLocalValue,
} from "./database";
import { validOwner } from "./account";
import { forgetMediaForMessages } from "./media";
import { ensureSearchIndex } from "./searchIndex";
import { MESSAGE_SEARCH_SQL, ftsMatchExpression } from "./searchIndexCore";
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

type Db = Parameters<Parameters<typeof withAccountDb>[1]>[0];

/** SQLite caps bound variables per statement; keep every IN (...) well under it. */
const IN_CHUNK = 400;
function chunksOf<T>(values: readonly T[], size = IN_CHUNK): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < values.length; i += size) chunks.push(values.slice(i, i + size));
  return chunks;
}
const placeholdersFor = (values: readonly unknown[]) => values.map(() => "?").join(",");

async function upsertConversationRow(db: Db, owner: string, row: ConversationRow) {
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

/** Persist one preview message, merged with whatever is already cached. */
async function savePreviewMessage(db: Db, preview: DirectMessage) {
  if (!isCachedTranscriptMessage(preview, preview.conversation_id) || preview.send_state) return;
  const conversation = await db.getFirstAsync("SELECT id FROM conversations WHERE id=? AND revoked=0", [preview.conversation_id]);
  if (!conversation) return;
  const dead = await db.getFirstAsync(
    "SELECT id FROM tombstones WHERE kind=? AND id=?",
    ["message", preview.id]
  );
  if (dead) return;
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

export async function saveConversations(
  owner: string,
  rows: readonly ConversationRow[],
  authoritative = false
) {
  const revoked: string[] = [];
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      for (const row of rows) {
        if (!ownedConversation(owner, row)) continue;
        await upsertConversationRow(db, owner, row);
      }
      // Only an exhaustive server result can revoke omitted conversations.
      if (authoritative) {
        const ids = new Set(rows.map((r) => r.id));
        const old = await db.getAllAsync<{ id: string }>(
          "SELECT id FROM conversations WHERE revoked=0"
        );
        for (const row of old)
          if (!ids.has(row.id)) {
            revoked.push(row.id);
            await db.runAsync("UPDATE conversations SET revoked=1 WHERE id=?", [
              row.id,
            ]);
          }
      }
    });
  });
  /* Scoped: listeners re-read only these conversations. An exhaustive
     refresh names every row it touched; the inbox treats an oversized
     scope as a full-window refresh instead of a thousand-row delta. */
  notifyLocal(owner, {
    kind: "inbox",
    conversationIds: [...rows.map((row) => row.id), ...revoked],
  });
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
  notifyLocal(owner, { kind: "inbox", conversationIds: [id] });
}
/** Opening a thread clears its badge on this device immediately. The next
 * server refresh still owns the real count; this is what keeps an offline
 * restart from resurrecting a badge the reader already cleared. */
export async function clearConversationUnread(owner: string, id: string) {
  await withAccountDb(owner, async (db) => {
    await db.runAsync("UPDATE conversations SET unread=0 WHERE id=?", [id]);
  });
  notifyLocal(owner, { kind: "inbox", conversationIds: [id] });
}

/**
 * Persist one scoped inbox delta in a single transaction and notify with
 * exactly the conversation ids it touched. This replaces the old
 * whole-inbox `saveInbox` on every realtime event: one message arriving in
 * one thread is one row upsert, one preview upsert and one unread update,
 * however large the inbox behind it is.
 */
export async function saveInboxDelta(owner: string, delta: InboxDelta) {
  const upserts = delta.upserts ?? [];
  const deletes = delta.deletes ?? [];
  if (!upserts.length && !deletes.length && delta.friendIds === undefined) return;
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      for (const id of deletes)
        await db.runAsync("UPDATE conversations SET revoked=1 WHERE id=?", [id]);
      for (const upsert of upserts) {
        if (upsert.row && ownedConversation(owner, upsert.row))
          await upsertConversationRow(db, owner, upsert.row);
        if (upsert.preview) await savePreviewMessage(db, upsert.preview);
        if (upsert.unread !== undefined || upsert.locked !== undefined) {
          const sets: string[] = [];
          const values: (number | string)[] = [];
          if (upsert.unread !== undefined) { sets.push("unread=?"); values.push(upsert.unread); }
          if (upsert.locked !== undefined) { sets.push("locked=?"); values.push(upsert.locked ? 1 : 0); }
          values.push(upsert.id);
          await db.runAsync(`UPDATE conversations SET ${sets.join(",")} WHERE id=?`, values);
        }
      }
      if (delta.friendIds !== undefined)
        await db.runAsync(
          "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
          ["friend-ids", JSON.stringify(delta.friendIds)]
        );
    });
  });
  notifyLocal(owner, {
    kind: "inbox",
    conversationIds: [...upserts.map((upsert) => upsert.id), ...deletes],
  });
}

/**
 * Whole-snapshot save, kept for exhaustive refreshes and the legacy-cache
 * import. Still one transaction and one scoped notify; per-event callers
 * must use `saveInboxDelta` instead.
 */
export async function saveInbox(owner: string, inbox: LocalInbox) {
  const rowIds = new Set(inbox.rows.map((row) => row.id));
  await saveInboxDelta(owner, {
    upserts: [
      ...inbox.rows.map((row) => ({
        id: row.id,
        row,
        preview: inbox.previews[row.id],
        unread: inbox.unread[row.id] ?? 0,
        locked: inbox.locked.includes(row.id),
      })),
      ...Object.values(inbox.previews)
        .filter((preview) => !rowIds.has(preview.conversation_id))
        .map((preview) => ({ id: preview.conversation_id, preview })),
    ],
    friendIds: inbox.friendIds,
  });
}

type ConversationRecord = {
  id: string;
  stamp: string;
  body: string;
  unread: number;
  locked: number;
};

/** Build a LocalInbox from already-selected conversation records. */
async function readInboxRecords(
  db: Db,
  owner: string,
  records: ConversationRecord[]
): Promise<LocalInbox> {
  const result: LocalInbox = {
    rows: [],
    previews: {},
    unread: {},
    locked: [],
    friendIds: [],
  };
  for (const record of records) {
    try {
      const c = JSON.parse(record.body);
      if (!ownedConversation(owner, c)) continue;
      result.rows.push(c);
      result.unread[record.id] = record.unread;
      if (record.locked) result.locked.push(record.id);
    } catch {}
  }
  const ids = result.rows.map((row) => row.id);
  if (ids.length) {
    const placeholders = ids.map(() => "?").join(",");
    const previews = await db.getAllAsync<{ body: string }>(
      `SELECT m.body FROM conversations c JOIN messages m ON m.rowid=(SELECT rowid FROM messages WHERE conversation_id=c.id ORDER BY sent_at DESC,id DESC LIMIT 1) WHERE c.revoked=0 AND c.id IN (${placeholders})`,
      ids
    );
    for (const row of previews) {
      try {
        const value = JSON.parse(row.body) as DirectMessage;
        if (value.conversation_id)
          result.previews[value.conversation_id] = value;
      } catch {}
    }
    const idSet = new Set(ids);
    const pending = await db.getAllAsync<{ body: string }>(
      "SELECT body FROM outbox WHERE json_extract(body,'$.kind') IS NULL OR json_extract(body,'$.kind') IN ('text','voice','photo','sticker') ORDER BY created_at ASC"
    );
    for (const row of pending) {
      try {
        const entry = JSON.parse(row.body);
        if (entry.senderId !== owner || !idSet.has(entry.conversationId))
          continue;
        const preview = pendingMessage(entry),
          old = result.previews[entry.conversationId];
        if (!old || Date.parse(old.created_at) <= entry.createdAt)
          result.previews[entry.conversationId] = preview;
      } catch {}
    }
  }
  const friends = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM sync_state WHERE key=?",
    ["friend-ids"]
  );
  try {
    result.friendIds = JSON.parse(friends?.value ?? "[]");
  } catch {}
  return result;
}

export type LocalInboxWindow = {
  inbox: LocalInbox;
  /** Keyset cursor of the last window row; pass back for the next page. */
  nextCursor: InboxCursor | null;
  /** True when no older local conversation exists beyond this window. */
  exhausted: boolean;
};

/**
 * One bounded window of the local inbox, newest first, keyset-paged on
 * (stamp, id) — the `conversations_recent` index order. `includeIds` rows
 * (pinned / archived / search hits) are merged in regardless of the window
 * so they never wait for pagination to become visible; they do not move
 * the cursor.
 */
export async function localInboxWindow(
  owner: string,
  options: { limit: number; cursor?: InboxCursor | null; includeIds?: readonly string[] }
): Promise<LocalInboxWindow> {
  const limit = Math.max(1, Math.min(1_000, Math.floor(options.limit) || 80));
  return withAccountDb(owner, async (db) => {
    const cursor = options.cursor ?? null;
    const records = await db.getAllAsync<ConversationRecord>(
      `SELECT id,stamp,body,unread,locked FROM conversations WHERE revoked=0
       ${cursor ? "AND (stamp<? OR (stamp=? AND id<?))" : ""}
       ORDER BY stamp DESC,id DESC LIMIT ?`,
      cursor ? [cursor.stamp, cursor.stamp, cursor.id, limit + 1] : [limit + 1]
    );
    const exhausted = records.length <= limit;
    const page = records.slice(0, limit);
    const last = page[page.length - 1];
    const nextCursor = last ? { stamp: last.stamp, id: last.id } : cursor;

    let merged = page;
    const includeIds = [...new Set(options.includeIds ?? [])].filter(
      (id) => !page.some((record) => record.id === id)
    );
    if (includeIds.length) {
      const extra = await db.getAllAsync<ConversationRecord>(
        `SELECT id,stamp,body,unread,locked FROM conversations WHERE revoked=0 AND id IN (${includeIds.map(() => "?").join(",")})`,
        includeIds
      );
      merged = [...page, ...extra].sort(
        (a, b) => b.stamp.localeCompare(a.stamp) || b.id.localeCompare(a.id)
      );
    }
    return { inbox: await readInboxRecords(db, owner, merged), nextCursor, exhausted };
  });
}

/** Scoped read for a delta: exactly these conversations, if still present. */
export async function localInboxByIds(
  owner: string,
  ids: readonly string[]
): Promise<LocalInbox> {
  const unique = [...new Set(ids)];
  if (!unique.length) return { ...EMPTY_INBOX, rows: [], previews: {}, unread: {}, locked: [], friendIds: [] };
  return withAccountDb(owner, async (db) => {
    const records = await db.getAllAsync<ConversationRecord>(
      `SELECT id,stamp,body,unread,locked FROM conversations WHERE revoked=0 AND id IN (${unique.map(() => "?").join(",")}) ORDER BY stamp DESC,id DESC`,
      unique
    );
    return readInboxRecords(db, owner, records);
  });
}

export async function localInbox(owner: string): Promise<LocalInbox> {
  const { inbox } = await localInboxWindow(owner, { limit: 1000 });
  return inbox;
}
/**
 * Which conversations contain an FTS hit. Same shape as the core query plus
 * the tombstone exclusion the message query already had: a deleted message
 * whose index row has not been retired yet must not resurrect its
 * conversation as a search hit.
 */
const CONVERSATION_SEARCH_SQL = `SELECT DISTINCT d.conversation_id AS conversation_id
   FROM message_search
   JOIN search_docs d ON d.doc_id = message_search.rowid
   JOIN messages m ON m.id = d.message_id
   JOIN conversations c ON c.id = d.conversation_id
   WHERE message_search MATCH ? AND c.revoked = 0
     AND NOT EXISTS(SELECT 1 FROM tombstones t WHERE t.kind = 'message' AND t.id = d.message_id)
   LIMIT ?`;

/** Cached message text, not only the latest preview. This is what makes the
 * inbox search useful offline; the caller debounces it because the local
 * database is encrypted and a scan is more expensive than filtering rows. */
export async function searchConversationIds(owner: string, query: string, limit = 200) {
  const term = query.trim();
  if (!term) return new Set<string>();
  const pattern = likePattern(term);
  const capped = Math.max(1, Math.min(1_000, Math.floor(limit) || 200));
  return withAccountDb(owner, async (db) => {
    /* Same two-tier answer as `searchMessages`, and for the same reason:
       the index is what keeps this off a full scan while the person types. */
    const indexed = await searchIndexReady(owner, db)
      ? ftsMatchExpression(term)
      : null;
    let rows: { conversation_id: string }[] = [];
    /* An FTS query that ran and matched nothing is an answer, not a reason
       to fall through to the leading-wildcard LIKE full scan on every
       keystroke that has no hits. The scan is only for when the index
       cannot answer at all (unavailable, unsearchable term, damaged). */
    let indexedAnswered = false;
    if (indexed) {
      try {
        rows = await db.getAllAsync<{ conversation_id: string }>(
          CONVERSATION_SEARCH_SQL,
          [indexed, capped]
        );
        indexedAnswered = true;
      } catch {
        rows = [];
      }
    }
    if (!indexedAnswered)
      rows = await db.getAllAsync<{ conversation_id: string }>(
        `SELECT DISTINCT m.conversation_id FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.revoked=0 AND NOT EXISTS(SELECT 1 FROM tombstones t WHERE t.kind='message' AND t.id=m.id) AND json_extract(m.body,'$.content') COLLATE NOCASE LIKE ? ESCAPE '\\' LIMIT ?`,
        [pattern, capped]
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
  notifyLocal(owner, { kind: "other" });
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
  notifyLocal(owner, { kind: "inbox", conversationIds: [conversationId] });
}
/** Batched tombstones (phase 4): one queue slot/transaction/notify for a
 *  revalidation window instead of one of each per deleted row. */
export async function tombstoneMessages(
  owner: string,
  entries: readonly { id: string; conversationId: string }[]
) {
  if (!entries.length) return;
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      for (const entry of entries) {
        await db.runAsync(
          "INSERT OR REPLACE INTO tombstones(kind,id,conversation_id,stamp) VALUES(?,?,?,?)",
          ["message", entry.id, entry.conversationId, Date.now()]
        );
        await db.runAsync("DELETE FROM messages WHERE id=?", [entry.id]);
        await db.runAsync("DELETE FROM reactions WHERE message_id=?", [entry.id]);
      }
    });
  });
  notifyLocal(owner, {
    kind: "inbox",
    conversationIds: [...new Set(entries.map((entry) => entry.conversationId))],
  });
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
    const rows: { conversation_id: string; id: string }[] = [];
    for (const chunk of chunksOf([...new Set(conversationIds)]))
      rows.push(
        ...(await db.getAllAsync<{ conversation_id: string; id: string }>(
          `SELECT conversation_id, id FROM messages WHERE conversation_id IN (${placeholdersFor(chunk)}) AND sent_at < ?`,
          /* sent_at is messageTime() — microseconds, not milliseconds.
             Comparing it to a millisecond cutoff matched nothing, ever:
             the local expiry purge silently deleted zero messages. */
          [...chunk, cutoffMs * 1000]
        ))
      );
    return rows;
  });
  if (!doomed.length) return 0;

  const ids = doomed.map((row) => row.id);
  await forgetMediaForMessages(owner, ids);
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      for (const chunk of chunksOf(ids)) {
        await db.runAsync(`DELETE FROM reactions WHERE message_id IN (${placeholdersFor(chunk)})`, chunk);
        await db.runAsync(`DELETE FROM messages WHERE id IN (${placeholdersFor(chunk)})`, chunk);
      }
      for (const row of doomed) {
        await db.runAsync(
          "INSERT OR REPLACE INTO tombstones(kind,id,conversation_id,stamp) VALUES(?,?,?,?)",
          ["message", row.id, row.conversation_id, Date.now()]
        );
      }
    });
  });
  notifyLocal(owner, {
    kind: "inbox",
    conversationIds: [...new Set(doomed.map((row) => row.conversation_id))],
  });
  return doomed.length;
}

export { getLocalValue, setLocalValue };

/* ------------------------------------------------------------------ *
 * Structured profiles (schema `profiles`)
 *
 * The full profile row — username, bio, avatar reference, verification and
 * completion flags — persisted in the account's encrypted database, merged
 * field-by-field. This is the offline answer for every profile surface;
 * the KV offline cache keeps a mirror for sync peeks, but the database is
 * the durable, per-account source. Merging (never REPLACE-with-fragment)
 * is load-bearing: `identity.ts` also stores `anon_name` fragments here.
 * ------------------------------------------------------------------ */

function mergeProfileBody(previous: unknown, patch: Record<string, unknown>): Record<string, unknown> {
  const base =
    previous && typeof previous === "object" && !Array.isArray(previous)
      ? (previous as Record<string, unknown>)
      : {};
  return { ...base, ...patch };
}

export async function saveProfileLocal(
  owner: string,
  profile: Partial<Profile> & { id: string }
): Promise<void> {
  if (!profile?.id) return;
  await withAccountDb(owner, async (db) => {
    const row = await db.getFirstAsync<{ body: string }>(
      "SELECT body FROM profiles WHERE id=?",
      [profile.id]
    );
    let previous: unknown = null;
    if (row) {
      try {
        previous = JSON.parse(row.body);
      } catch {
        previous = null;
      }
    }
    const merged = mergeProfileBody(previous, profile as Record<string, unknown>);
    await db.runAsync(
      "INSERT OR REPLACE INTO profiles(id,body,updated_at) VALUES(?,?,?)",
      [profile.id, JSON.stringify(merged), Date.now()]
    );
  });
}

export async function localProfile(
  owner: string,
  id: string
): Promise<Profile | null> {
  if (!validOwner(owner)) return null;
  try {
    return await withAccountDb(owner, async (db) => {
      const row = await db.getFirstAsync<{ body: string }>(
        "SELECT body FROM profiles WHERE id=?",
        [id]
      );
      if (!row) return null;
      try {
        const value = JSON.parse(row.body) as Profile;
        return value && typeof value === "object" && value.id === id ? value : null;
      } catch {
        return null;
      }
    });
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Per-conversation synchronization cursors (schema v2 `sync_cursors`)
 *
 * A cursor names the newest SERVER message known to be local. It is the
 * only licence the chat screen needs to skip the network: when the newest
 * local server row equals the cursor, opening the thread is a pure local
 * read and realtime/sync still deliver anything newer. Cursors move only
 * forward and every failure here is non-fatal — a missing cursor simply
 * means the next open fetches incrementally instead of skipping.
 * ------------------------------------------------------------------ */

export type ConversationSyncCursor = {
  id: string;
  created_at: string;
  reachedStart: boolean;
};

const compareCursor = (
  a: { created_at: string; id: string },
  b: { created_at: string; id: string }
) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id);

export async function getConversationSyncCursor(
  owner: string,
  conversationId: string
): Promise<ConversationSyncCursor | null> {
  try {
    return await withAccountDb(owner, async (db) => {
      const row = await db.getFirstAsync<{
        cursor_id: string | null;
        cursor_at: string | null;
        reached_start: number;
      }>("SELECT cursor_id,cursor_at,reached_start FROM sync_cursors WHERE scope=? AND key=?", [
        "conversation",
        conversationId,
      ]);
      if (!row?.cursor_id || !row.cursor_at) return null;
      return { id: row.cursor_id, created_at: row.cursor_at, reachedStart: row.reached_start === 1 };
    });
  } catch {
    return null;
  }
}

export async function setConversationSyncCursor(
  owner: string,
  conversationId: string,
  cursor: { id: string; created_at: string },
  reachedStart = false
): Promise<void> {
  try {
    await withAccountDb(owner, async (db) => {
      const row = await db.getFirstAsync<{ cursor_at: string | null; cursor_id: string | null; reached_start: number }>(
        "SELECT cursor_at,cursor_id,reached_start FROM sync_cursors WHERE scope=? AND key=?",
        ["conversation", conversationId]
      );
      const forward =
        !row?.cursor_at || !row.cursor_id || compareCursor(cursor, { created_at: row.cursor_at, id: row.cursor_id }) >= 0;
      if (!forward && !reachedStart) return;
      const keepReached = row?.reached_start === 1 || reachedStart;
      await db.runAsync(
        `INSERT INTO sync_cursors(scope,key,cursor_id,cursor_at,reached_start,updated_at) VALUES(?,?,?,?,?,?)
         ON CONFLICT(scope,key) DO UPDATE SET cursor_id=excluded.cursor_id,cursor_at=excluded.cursor_at,
           reached_start=excluded.reached_start,updated_at=excluded.updated_at`,
        [
          "conversation",
          conversationId,
          forward ? cursor.id : row!.cursor_id,
          forward ? cursor.created_at : row!.cursor_at,
          keepReached ? 1 : 0,
          Date.now(),
        ]
      );
    });
  } catch {
    /* A cursor is an optimisation licence, never a correctness requirement. */
  }
}

/**
 * Batched cursor advance (phase 4): one queue slot, one transaction for
 * the whole sync page. The per-conversation form below queued up to 100
 * separate writes behind — and ahead of — chat-open reads.
 */
export async function advanceConversationSyncCursors(
  owner: string,
  entries: readonly { conversationId: string; message: { id: string; created_at: string } }[]
): Promise<void> {
  const work = entries.filter(
    (entry) => entry.message?.id && entry.message?.created_at && !/^(pending-|sending-|local-)/.test(entry.message.id)
  );
  if (!work.length) return;
  try {
    await withAccountDb(owner, async (db) => {
      await db.withTransactionAsync(async () => {
        for (const entry of work) {
          const row = await db.getFirstAsync<{ cursor_at: string | null; cursor_id: string | null; reached_start: number }>(
            "SELECT cursor_at,cursor_id,reached_start FROM sync_cursors WHERE scope=? AND key=?",
            ["conversation", entry.conversationId]
          );
          const forward =
            !row?.cursor_at || !row.cursor_id ||
            compareCursor(entry.message, { created_at: row.cursor_at, id: row.cursor_id }) >= 0;
          if (!forward) continue;
          await db.runAsync(
            `INSERT INTO sync_cursors(scope,key,cursor_id,cursor_at,reached_start,updated_at) VALUES(?,?,?,?,?,?)
             ON CONFLICT(scope,key) DO UPDATE SET cursor_id=excluded.cursor_id,cursor_at=excluded.cursor_at,
               reached_start=excluded.reached_start,updated_at=excluded.updated_at`,
            ["conversation", entry.conversationId, entry.message.id, entry.message.created_at, row?.reached_start === 1 ? 1 : 0, Date.now()]
          );
        }
      });
    });
  } catch {
    /* A cursor is an optimisation licence, never a correctness requirement. */
  }
}

/** Advance the cursor to a server row just persisted from realtime/sync. */
export async function advanceConversationSyncCursor(
  owner: string,
  conversationId: string,
  message: { id: string; created_at: string }
): Promise<void> {
  if (!message?.id || !message?.created_at) return;
  if (/^(pending-|sending-|local-)/.test(message.id)) return;
  await setConversationSyncCursor(owner, conversationId, message);
}

/** The newest server-origin message stored locally, or null. */
export async function localNewestServerMessage(
  owner: string,
  conversationId: string
): Promise<{ id: string; created_at: string } | null> {
  try {
    return await withAccountDb(owner, async (db) => {
      const row = await db.getFirstAsync<{ id: string; body: string }>(
        `SELECT id,body FROM messages WHERE conversation_id=?
           AND id NOT LIKE 'pending-%' AND id NOT LIKE 'sending-%' AND id NOT LIKE 'local-%'
         ORDER BY sent_at DESC,id DESC LIMIT 1`,
        [conversationId]
      );
      if (!row) return null;
      try {
        const parsed = JSON.parse(row.body) as DirectMessage;
        if (parsed?.id && parsed?.created_at) return { id: parsed.id, created_at: parsed.created_at };
      } catch {}
      return null;
    });
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ *
 * Account preferences that must work offline
 *
 * `verified_only_dms`, the 24-hour auto-delete switch and the notification
 * switches live on the server `profiles` row, but their *local* value is
 * authoritative for rendering on this device. `values` is what the UI
 * shows; `pending` is the subset the server has not confirmed yet and is
 * flushed by `syncPrivateData`. A value is never reported saved while it
 * sits in `pending` — callers surface "saved on this device" instead.
 * ------------------------------------------------------------------ */

export type AccountPrefValues = {
  verified_only_dms?: boolean | null;
  chat_auto_delete_24h?: boolean | null;
  notification_prefs?: Record<string, boolean>;
};

export type LocalAccountPrefs = {
  values: AccountPrefValues;
  pending: AccountPrefValues;
  updatedAt: number;
};

const ACCOUNT_PREFS_KEY = "account-prefs:v1";

function mergeAccountPrefs(
  base: AccountPrefValues,
  patch: AccountPrefValues
): AccountPrefValues {
  const next: AccountPrefValues = { ...base, ...patch };
  if (patch.notification_prefs) {
    next.notification_prefs = {
      ...(base.notification_prefs ?? {}),
      ...patch.notification_prefs,
    };
  }
  return next;
}

export async function localAccountPrefs(
  owner: string
): Promise<LocalAccountPrefs | null> {
  try {
    const raw = await getLocalValue<LocalAccountPrefs | null>(owner, ACCOUNT_PREFS_KEY, null);
    if (!raw || typeof raw !== "object") return null;
    return {
      values: raw.values ?? {},
      pending: raw.pending ?? {},
      updatedAt: typeof raw.updatedAt === "number" ? raw.updatedAt : 0,
    };
  } catch {
    return null;
  }
}

export async function saveLocalAccountPrefs(
  owner: string,
  patch: AccountPrefValues,
  options: { pending?: boolean } = {}
): Promise<LocalAccountPrefs> {
  const current = (await localAccountPrefs(owner)) ?? { values: {}, pending: {}, updatedAt: 0 };
  const values = mergeAccountPrefs(current.values, patch);
  let pending = current.pending;
  if (options.pending) {
    pending = mergeAccountPrefs(pending, patch);
  } else {
    pending = { ...pending };
    if ("verified_only_dms" in patch) delete pending.verified_only_dms;
    if ("chat_auto_delete_24h" in patch) delete pending.chat_auto_delete_24h;
    if (patch.notification_prefs) {
      const rest = { ...(pending.notification_prefs ?? {}) };
      for (const key of Object.keys(patch.notification_prefs)) delete rest[key];
      if (Object.keys(rest).length) pending.notification_prefs = rest;
      else delete pending.notification_prefs;
    }
  }
  const next: LocalAccountPrefs = { values, pending, updatedAt: Date.now() };
  await setLocalValue(owner, ACCOUNT_PREFS_KEY, next);
  return next;
}

/* ------------------------------------------------------------------ *
 * Message-level local search
 *
 * Content hits across every synchronized conversation, newest first. This
 * complements `searchConversationIds` (which filters the inbox): a hit
 * carries the message id so the opener can restore it as the scroll
 * anchor. Tombstoned and pending rows never match.
 * ------------------------------------------------------------------ */

/**
 * Whether this account's message index can answer right now.
 *
 * `ensureSearchIndex` is memoised for the process, so on every keystroke after
 * the first this is a resolved promise, not a database read. When the bundled
 * SQLite build has no FTS5 it answers `unavailable` once and search keeps the
 * literal scan it has always had.
 */
async function searchIndexReady(
  owner: string,
  db: Parameters<Parameters<typeof withAccountDb>[1]>[0]
) {
  try {
    return (await ensureSearchIndex(owner, db)) === "ready";
  } catch {
    return false;
  }
}

export type LocalMessageHit = {
  conversation_id: string;
  message_id: string;
  created_at: string;
  content: string;
};

/**
 * The literal scan this module used as its only search.
 *
 * It is still the recovery path — and the semantic floor. A leading-wildcard
 * LIKE has no index, so on a large history it is the slowest read the app can
 * issue; the FTS index below answers the common case (words, prefixes, several
 * terms) without touching a single unindexed row. LIKE also matches *inside*
 * a word ("orld" in "world") and inside text FTS does not tokenize, but a
 * full scan per no-hit keystroke is the worse trade: it is used only when
 * the index cannot answer at all (unavailable, unsearchable term, damaged),
 * never merely because FTS matched nothing.
 */
async function scanMessages(
  db: Parameters<Parameters<typeof withAccountDb>[1]>[0],
  pattern: string,
  limit: number
) {
  return db.getAllAsync<{ conversation_id: string; id: string; body: string }>(
    `SELECT m.conversation_id,m.id,m.body FROM messages m
     JOIN conversations c ON c.id=m.conversation_id
     WHERE c.revoked=0 AND m.id NOT LIKE 'pending-%' AND m.id NOT LIKE 'sending-%'
       AND NOT EXISTS(SELECT 1 FROM tombstones t WHERE t.kind='message' AND t.id=m.id)
       AND json_extract(m.body,'$.content') COLLATE NOCASE LIKE ? ESCAPE '\\'
     ORDER BY m.sent_at DESC,m.id DESC LIMIT ?`,
    [pattern, limit]
  );
}

const likePattern = (term: string) => `%${term.replace(/[\\%_]/g, (value) => `\\${value}`)}%`;

export async function searchMessages(
  owner: string,
  query: string,
  limit = 50
): Promise<LocalMessageHit[]> {
  const term = query.trim();
  if (!term) return [];
  const pattern = likePattern(term);
  const capped = Math.max(1, Math.min(200, Math.floor(limit) || 50));
  return withAccountDb(owner, async (db) => {
    const indexed = await searchIndexReady(owner, db)
      ? ftsMatchExpression(term)
      : null;
    let rows: { conversation_id: string; id: string; body: string }[] = [];
    let indexedAnswered = false;
    if (indexed) {
      try {
        rows = await db.getAllAsync<{
          conversation_id: string;
          id: string;
          body: string;
        }>(MESSAGE_SEARCH_SQL, [indexed, capped]);
        indexedAnswered = true;
      } catch {
        /* A damaged index must never break search; the scan answers below. */
        rows = [];
      }
    }
    /* Empty FTS result = no hits; do not pay a LIKE full scan to confirm it. */
    if (!indexedAnswered) rows = await scanMessages(db, pattern, capped);
    const hits: LocalMessageHit[] = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(row.body) as DirectMessage;
        if (parsed?.content && parsed?.created_at)
          hits.push({
            conversation_id: row.conversation_id,
            message_id: row.id,
            created_at: parsed.created_at,
            content: parsed.content.slice(0, 240),
          });
      } catch {}
    }
    return hits;
  });
}
