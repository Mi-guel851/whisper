/**
 * OFFLINE MESSAGE SEARCH — the index definition, kept pure.
 *
 * WHY THIS EXISTS
 *
 * The inbox's search box used to answer from two `json_extract(m.body,'$.content')
 * LIKE '%term%'` scans over every cached message — one to find matching
 * conversations, one to find the jump target inside them. Both are full table
 * scans: no index can serve a leading-wildcard LIKE, and `json_extract` has to
 * parse the JSON body of every row first. On a phone with a few thousand cached
 * messages that is a multi-hundred-millisecond main-thread read per keystroke,
 * debounced or not, and it grows without bound as history accumulates. That is
 * the opposite of the offline-first promise: the cached inbox should get
 * *faster* to search than the network, not slower.
 *
 * THE SHAPE
 *
 *   search_docs    a plain table: doc_id → (message_id, conversation_id).
 *                  Its doc_id is the FTS rowid, so deleting or replacing one
 *                  message is an O(log n) rowid operation rather than a scan.
 *   message_search an FTS5 table holding the message text. `unicode61` with
 *                  `remove_diacritics 2` is the portable choice: case- and
 *                  accent-insensitive for Latin, and it tokenizes Cyrillic,
 *                  Greek and CJK text instead of treating them as noise.
 *   triggers       keep the index exact for every write path that already
 *                  exists (messageStore's batched `INSERT OR REPLACE`, the
 *                  repository's inserts, tombstones' `DELETE`s) without any of
 *                  those call sites knowing the index is there.
 *
 * WHY TRIGGERS AND NOT A `saveTranscript` HOOK
 *
 * Messages are written from half a dozen places (realtime arrivals, page
 * saves, preview persistence, outbox acknowledgements, legacy import). A hook
 * in one of them silently leaves the index stale the first time a new write
 * path appears. Triggers cannot be forgotten.
 *
 * WHY THE INDEX IS NOT A MIGRATION STEP
 *
 * FTS5 is a compile-time option of the SQLite build inside the shipped APK.
 * The bundled SQLCipher build is expected to have it, but "expected" is not a
 * guarantee we may bet a user's ability to open their database on. The index
 * is *derived* data: it can be created, dropped or rebuilt at any time from
 * the `messages` table that remains the source of truth. So it is ensured
 * separately from `PRAGMA user_version` (see `searchIndex.ts`), and a build
 * without FTS5 keeps working through the LIKE fallback with no data loss and
 * no failed migration.
 */

/** Bumped only when the DDL below changes shape; a stale index is rebuilt. */
export const SEARCH_INDEX_VERSION = 1;

/** `sync_state` key holding `{ state, version }` for this account database. */
export const SEARCH_INDEX_STATE_KEY = "search-index";

export type SearchIndexState = "ready" | "unavailable" | "pending";

/**
 * The statements that create the index. Every one is idempotent, so a retry
 * after a partial build (or an app upgrade that bumps the version) is safe.
 *
 * The insert/update triggers deliberately start by deleting the FTS row that
 * may already exist for this message id: `INSERT OR REPLACE INTO messages`
 * does not fire delete triggers unless recursive triggers are enabled, so the
 * old index row has to be retired by the replace path itself. Deleting by
 * `rowid = (subquery)` keeps that a rowid lookup instead of an FTS scan.
 */
export const SEARCH_INDEX_DDL: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS search_docs(doc_id INTEGER PRIMARY KEY AUTOINCREMENT,message_id TEXT NOT NULL UNIQUE,conversation_id TEXT NOT NULL);`,
  `CREATE INDEX IF NOT EXISTS search_docs_conversation ON search_docs(conversation_id);`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS message_search USING fts5(content,tokenize='unicode61 remove_diacritics 2');`,
  `CREATE TRIGGER IF NOT EXISTS messages_search_ai AFTER INSERT ON messages BEGIN
     DELETE FROM message_search WHERE rowid = (SELECT doc_id FROM search_docs WHERE message_id = new.id);
     INSERT INTO search_docs(message_id,conversation_id) VALUES(new.id,new.conversation_id)
       ON CONFLICT(message_id) DO UPDATE SET conversation_id = excluded.conversation_id;
     INSERT INTO message_search(rowid,content)
       SELECT (SELECT doc_id FROM search_docs WHERE message_id = new.id), IFNULL(json_extract(new.body,'$.content'),'')
       WHERE IFNULL(json_extract(new.body,'$.content'),'') <> '';
   END;`,
  `CREATE TRIGGER IF NOT EXISTS messages_search_au AFTER UPDATE OF body ON messages BEGIN
     DELETE FROM message_search WHERE rowid = (SELECT doc_id FROM search_docs WHERE message_id = new.id);
     INSERT INTO search_docs(message_id,conversation_id) VALUES(new.id,new.conversation_id)
       ON CONFLICT(message_id) DO UPDATE SET conversation_id = excluded.conversation_id;
     INSERT INTO message_search(rowid,content)
       SELECT (SELECT doc_id FROM search_docs WHERE message_id = new.id), IFNULL(json_extract(new.body,'$.content'),'')
       WHERE IFNULL(json_extract(new.body,'$.content'),'') <> '';
   END;`,
  `CREATE TRIGGER IF NOT EXISTS messages_search_ad AFTER DELETE ON messages BEGIN
     DELETE FROM message_search WHERE rowid = (SELECT doc_id FROM search_docs WHERE message_id = old.id);
     DELETE FROM search_docs WHERE message_id = old.id;
   END;`,
];

/** Statements that retire the whole derived index (version upgrades/rebuild). */
export const SEARCH_INDEX_DROP: readonly string[] = [
  `DROP TRIGGER IF EXISTS messages_search_ai;`,
  `DROP TRIGGER IF EXISTS messages_search_au;`,
  `DROP TRIGGER IF EXISTS messages_search_ad;`,
  `DROP TABLE IF EXISTS message_search;`,
  `DROP TABLE IF EXISTS search_docs;`,
];

/**
 * The jump-target query: newest matching message per conversation, newest
 * first, with exactly the visibility rules the old LIKE scan applied —
 * revoked conversations, locally pending ids and tombstoned messages never
 * come back as search hits.
 *
 * `message_search` is intentionally not aliased: FTS5 requires the MATCH
 * operator's left operand to be the table (or its alias, on newer builds);
 * the bare name is portable to the oldest build we support.
 */
export const MESSAGE_SEARCH_SQL = `SELECT d.conversation_id AS conversation_id,m.id AS id,m.body AS body
   FROM message_search
   JOIN search_docs d ON d.doc_id = message_search.rowid
   JOIN messages m ON m.id = d.message_id
   JOIN conversations c ON c.id = d.conversation_id
   WHERE message_search MATCH ?
     AND c.revoked = 0
     AND m.id NOT LIKE 'pending-%' AND m.id NOT LIKE 'sending-%' AND m.id NOT LIKE 'local-%'
     AND NOT EXISTS(SELECT 1 FROM tombstones t WHERE t.kind = 'message' AND t.id = d.message_id)
   ORDER BY m.sent_at DESC,m.id DESC LIMIT ?`;

/** Which conversations contain a hit — the inbox filter's second input. */
export const CONVERSATION_SEARCH_SQL = `SELECT DISTINCT d.conversation_id AS conversation_id
   FROM message_search
   JOIN search_docs d ON d.doc_id = message_search.rowid
   JOIN conversations c ON c.id = d.conversation_id
   WHERE message_search MATCH ? AND c.revoked = 0
   LIMIT ?`;

/**
 * Turn what a person typed into an FTS5 MATCH expression.
 *
 * - Lower-cased and split on anything that is not a letter or a digit, so
 *   punctuation, emoji and stray quotes can never reach the query parser
 *   (an unbalanced quote is a `fts5: syntax error`, which would surface as a
 *   search that silently returns nothing).
 * - Every term is quoted and prefixed (`"mes"*`), which is what makes search
 *   usable while typing — the old LIKE '%mes%' also matched mid-word, and a
 *   prefix term is the indexed equivalent.
 * - Terms are ANDed, mirroring "all of these words appear in the message"
 *   rather than the looser ANY semantics of bare FTS.
 * - Duplicate terms are collapsed and the list is capped: a 40-word paste
 *   should not build a 40-term query.
 *
 * Returns null when nothing searchable survives (e.g. an emoji-only query),
 * which tells the caller to fall back to the literal LIKE scan rather than run
 * an FTS query that cannot possibly match.
 */
export function ftsMatchExpression(query: string): string | null {
  const tokens = query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const unique: string[] = [];
  for (const token of tokens) {
    if (token && !unique.includes(token)) unique.push(token);
    if (unique.length >= 8) break;
  }
  if (!unique.length) return null;
  return unique.map((token) => `"${token.replace(/"/g, '""')}"*`).join(" AND ");
}

/** A cheap "is this query worth an FTS round trip" check for callers. */
export function canUseSearchIndex(state: SearchIndexState): boolean {
  return state === "ready";
}
