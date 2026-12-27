import type { SQLiteDatabase } from "expo-sqlite";
import {
  SEARCH_INDEX_DDL,
  SEARCH_INDEX_DROP,
  SEARCH_INDEX_STATE_KEY,
  SEARCH_INDEX_VERSION,
  type SearchIndexState,
} from "./searchIndexCore";

/**
 * Keeps the offline message index in step with the `messages` table.
 *
 * Called once per account database, immediately after migrations (see
 * `database.ts`), so the cost lands in the launch window the root already
 * reserves for opening SQLCipher — never on the first keystroke in the inbox.
 *
 * The index is derived data and is treated as such:
 *
 *   - A build without FTS5 (a compile-time option of the SQLite inside the
 *     shipped APK) leaves the account on the LIKE fallback. Nothing is lost,
 *     no migration fails, and the database still opens.
 *   - A build interrupted mid-creation records `pending` and resumes: every
 *     statement is idempotent and the backfill is checkpointed by rowid.
 *   - A bump of `SEARCH_INDEX_VERSION` drops and rebuilds the index, which is
 *     the only correct answer when its shape changes — the messages themselves
 *     are never touched.
 */

type StoredState = { state: SearchIndexState; version: number };

const PAGE = 250;

/** One attempt per account per process; the result is reused by every query. */
const resolved = new Map<string, Promise<SearchIndexState>>();

async function readStoredState(db: SQLiteDatabase): Promise<StoredState | null> {
  const row = await db.getFirstAsync<{ value: string }>(
    "SELECT value FROM sync_state WHERE key=?",
    [SEARCH_INDEX_STATE_KEY]
  );
  if (!row) return null;
  try {
    const value = JSON.parse(row.value) as Partial<StoredState>;
    if (value?.state !== "ready" && value?.state !== "unavailable" && value?.state !== "pending")
      return null;
    return {
      state: value.state,
      version: Number.isFinite(value.version) ? Number(value.version) : 0,
    };
  } catch {
    return null;
  }
}

async function writeStoredState(db: SQLiteDatabase, state: SearchIndexState) {
  await db.runAsync(
    "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
    [SEARCH_INDEX_STATE_KEY, JSON.stringify({ state, version: SEARCH_INDEX_VERSION })]
  );
}

/**
 * Create the index and fill it from the messages already on the device.
 *
 * Bounded per page and checkpointed by `messages.rowid`: a first run on a
 * large history is a handful of indexed inserts, and an interrupted run picks
 * up where it stopped instead of restarting. The delete-then-insert per page
 * makes a resumed page idempotent (FTS5 refuses a duplicate rowid).
 */
async function build(db: SQLiteDatabase) {
  await db.withTransactionAsync(async () => {
    await db.execAsync(SEARCH_INDEX_DDL.join("\n"));
  });
  await writeStoredState(db, "pending");

  let after = 0;
  for (;;) {
    const page = await db.getAllAsync<{ row_key: number; upper: number }>(
      "SELECT rowid AS row_key,(SELECT IFNULL(MAX(rowid),0) FROM messages) AS upper FROM messages WHERE rowid > ? ORDER BY rowid LIMIT ?",
      [after, PAGE]
    );
    if (!page.length) break;
    const from = after;
    const to = page.at(-1)!.row_key;
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        "INSERT OR IGNORE INTO search_docs(message_id,conversation_id) SELECT id,conversation_id FROM messages WHERE rowid > ? AND rowid <= ?",
        [from, to]
      );
      await db.runAsync(
        "DELETE FROM message_search WHERE rowid IN (SELECT d.doc_id FROM search_docs d JOIN messages m ON m.id=d.message_id WHERE m.rowid > ? AND m.rowid <= ?)",
        [from, to]
      );
      await db.runAsync(
        `INSERT INTO message_search(rowid,content)
           SELECT d.doc_id,IFNULL(json_extract(m.body,'$.content'),'')
           FROM search_docs d JOIN messages m ON m.id=d.message_id
           WHERE m.rowid > ? AND m.rowid <= ?
             AND IFNULL(json_extract(m.body,'$.content'),'') <> ''`,
        [from, to]
      );
    });
    after = to;
  }

  // A message that vanished while the index was being built (an expiry sweep,
  // a tombstone) must not survive as a search hit.
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      "DELETE FROM message_search WHERE rowid IN (SELECT d.doc_id FROM search_docs d WHERE NOT EXISTS(SELECT 1 FROM messages m WHERE m.id=d.message_id))"
    );
    await db.runAsync(
      "DELETE FROM search_docs WHERE NOT EXISTS(SELECT 1 FROM messages m WHERE m.id=search_docs.message_id)"
    );
  });
  await writeStoredState(db, "ready");
}

async function ensure(owner: string, db: SQLiteDatabase): Promise<SearchIndexState> {
  const stored = await readStoredState(db);
  if (stored && stored.version === SEARCH_INDEX_VERSION) {
    if (stored.state === "ready" || stored.state === "unavailable") return stored.state;
  } else if (stored) {
    /* The index shape changed. Rebuild from messages; never touch messages. */
    await db.withTransactionAsync(async () => {
      await db.execAsync(SEARCH_INDEX_DROP.join("\n"));
    });
  }
  try {
    await build(db);
    return "ready";
  } catch (error) {
    // Keep the message store fully usable: fall back to the LIKE scan.
    console.warn(
      "[localFirst] Offline message index unavailable; search falls back to a scan.",
      (error as Error)?.message ?? error
    );
    try {
      await writeStoredState(db, "unavailable");
    } catch {
      /* Recording the outcome is best-effort; the fallback needs no state. */
    }
    return "unavailable";
  }
}

/** Idempotent, memoised readiness for one account database. */
export function ensureSearchIndex(owner: string, db: SQLiteDatabase): Promise<SearchIndexState> {
  const existing = resolved.get(owner);
  if (existing) return existing;
  const task = ensure(owner, db).catch((): SearchIndexState => "unavailable");
  resolved.set(owner, task);
  return task;
}

/** Forgets the in-process result so the next read re-checks the database. */
export function resetSearchIndexCache(owner?: string) {
  if (owner) resolved.delete(owner);
  else resolved.clear();
}

/** Called when an account's database is closed or the account changes. */
export function forgetSearchIndex(owner: string) {
  resolved.delete(owner);
}
