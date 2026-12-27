import type { DirectMessage } from "./types";

/** The small async SQLite surface this cache needs. Kept injectable for tests. */
type Bind = string | number | null;
export type TranscriptDatabase = {
  execAsync(sql: string): Promise<void>;
  runAsync(sql: string, params: Bind[]): Promise<unknown>;
  getAllAsync<T>(sql: string, params: Bind[]): Promise<T[]>;
  withTransactionAsync(task: () => Promise<void>): Promise<void>;
};

type Logger = (message: string, error: unknown) => void;
export function messageTime(stamp:string):number {
 const milliseconds=Date.parse(stamp);const fraction=/\.(\d+)(?:Z|[+-]\d\d:?\d\d)$/.exec(stamp)?.[1]??"";
 return milliseconds*1000+Number(fraction.padEnd(6,"0").slice(3,6));
}
const BATCH_SIZE = 40; // 160 bind parameters, safely under older SQLite limits.

const STRING_FIELDS = [
  "client_id", "edited_at", "content", "image_path", "image_viewed_at", "audio_path", "audio_viewed_at",
  "audio_mime", "media_url", "media_kind", "delivered_at", "read_at", "reply_to_id",
] as const;
const NUMBER_FIELDS = ["audio_duration_ms", "media_width", "media_height"] as const;

/**
 * Disk is not a trusted source of a TypeScript type. Older/corrupt cache rows
 * can be valid JSON while still crashing render (e.g. content: {} or a null
 * message). Skip such rows and let the server refill them. Missing optional
 * fields from older app versions remain acceptable.
 */
export function isCachedTranscriptMessage(value: unknown, conversationId: string): value is DirectMessage {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  if (typeof row.id !== "string" || !row.id || row.conversation_id !== conversationId ||
      typeof row.sender_id !== "string" || !row.sender_id || typeof row.created_at !== "string" ||
      !Number.isFinite(Date.parse(row.created_at))) return false;
  for (const key of STRING_FIELDS) {
    if (row[key] != null && typeof row[key] !== "string") return false;
  }
  for (const key of NUMBER_FIELDS) {
    if (row[key] != null && (typeof row[key] !== "number" || !Number.isFinite(row[key]))) return false;
  }
  if (row.is_view_once != null && typeof row.is_view_once !== "boolean") return false;
  if (row.audio_waveform != null && (!Array.isArray(row.audio_waveform) ||
      !row.audio_waveform.every((peak: unknown) => typeof peak === "number" && Number.isFinite(peak)))) return false;
  if (row.send_state != null && row.send_state !== "sending" && row.send_state !== "failed") return false;
  return true;
}

/** Validate both the SQLite rows and the older MMKV blob before rendering. */
export function normalizeCachedTranscript(value: unknown, conversationId: string): DirectMessage[] {
  if (!Array.isArray(value)) return [];
  const unique = new Map<string, DirectMessage>();
  for (const row of value) {
    if (isCachedTranscriptMessage(row, conversationId)) unique.set(row.id, row);
  }
  return [...unique.values()].sort((a, b) =>
    messageTime(a.created_at) - messageTime(b.created_at) || a.id.localeCompare(b.id)
  );
}

/**
 * Prefer SQLite when it responds promptly, but never let a stalled native read
 * hide an available blob cache. If neither source has data yet, keep listening
 * for a late SQLite answer; the screen has its own independent loading budget.
 */
export async function hydrateCachedTranscript(
  conversationId: string,
  loadRows: () => Promise<DirectMessage[] | null>,
  loadBlob: () => Promise<unknown>,
  rowBudgetMs = 250,
): Promise<DirectMessage[]> {
  const rowsTask = Promise.resolve().then(loadRows).catch(() => null);
  const timedOut = Symbol("sqlite timeout");
  let timer: ReturnType<typeof setTimeout> | undefined;
  const first = await Promise.race([
    rowsTask,
    new Promise<typeof timedOut>((resolve) => { timer = setTimeout(() => resolve(timedOut), rowBudgetMs); }),
  ]);
  if (timer) clearTimeout(timer);
  if (first !== timedOut && first?.length) return first;

  const blobTask = Promise.resolve().then(loadBlob)
    .then((value) => normalizeCachedTranscript(value, conversationId))
    .catch(() => [] as DirectMessage[]);
  if (first !== timedOut) return blobTask;

  // After the budget, take the first source that actually has rows. Either
  // storage backend may be slow; one must not make a completed other wait.
  const next = await Promise.race([
    rowsTask.then((rows) => ({ source: "rows" as const, rows: rows ?? [] })),
    blobTask.then((rows) => ({ source: "blob" as const, rows })),
  ]);
  if (next.rows.length) return next.rows;
  return next.source === "rows" ? blobTask : (await rowsTask) ?? [];
}

/**
 * Asynchronous, ordered transcript cache. This database is only a cache: the
 * server and the durable outbox remain authoritative. All operations are
 * serialized on the one connection, including reads, so an older pending write
 * cannot overtake a deletion or a later read. A failed operation never poisons
 * the queue. Each transaction uses bounded, parameterized batches rather than
 * one synchronous bridge call per message on the UI's JS thread.
 */
export function createMessageStore(openDatabase: () => Promise<TranscriptDatabase>, log: Logger = console.warn) {
  let database: Promise<TranscriptDatabase | null> | null = null;
  let tail: Promise<void> = Promise.resolve();

  function open(): Promise<TranscriptDatabase | null> {
    if (!database) {
      database = Promise.resolve().then(openDatabase).then(async (handle) => {
        await handle.execAsync(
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
        return handle;
      }).catch((error) => {
        log("[messageStore] unavailable, falling back to blob cache:", error);
        return null;
      });
    }
    return database;
  }

  function enqueue<T>(name: string, fallback: T, task: (handle: TranscriptDatabase) => Promise<T>): Promise<T> {
    const result = tail.then(async () => {
      const handle = await open();
      if (!handle) return fallback;
      try {
        return await task(handle);
      } catch (error) {
        log(`[messageStore] ${name} failed:`, error);
        return fallback;
      }
    });
    // Even an unexpected rejection must not block every operation after it.
    tail = result.then(() => undefined, () => undefined);
    return result;
  }

  function saveTranscript(conversationId: string, messages: readonly DirectMessage[]): Promise<void> {
    if (!conversationId || !messages.length) return Promise.resolve();
    // Copy the array at enqueue time. React message rows are immutable snapshots.
    const rows = messages.filter((row) => isCachedTranscriptMessage(row, conversationId) && !/^(sending-|pending-|local-)/.test(row.id)).map(row => {
      // Never persist reusable bytes or claims for view-once content. Metadata
      // remains so the transcript can render the server's unopened/opened state.
      if (row.is_view_once !== false && (row.audio_path || row.image_path || row.media_url)) return { ...row, media_url: null };
      return row;
    });
    if (!rows.length) return Promise.resolve();
    return enqueue("save", undefined, async (handle) => {
      await handle.withTransactionAsync(async () => {
        for (let start = 0; start < rows.length; start += BATCH_SIZE) {
          const batch = rows.slice(start, start + BATCH_SIZE);
          const params: Bind[] = [];
          for (const row of batch) params.push(conversationId, row.id, messageTime(row.created_at), JSON.stringify(row));
          await handle.runAsync(
            `INSERT OR REPLACE INTO messages (conversation_id, id, sent_at, body) VALUES ${batch.map(() => "(?, ?, ?, ?)").join(", ")}`,
            params,
          );
        }
      });
    });
  }

  function loadTranscript(conversationId: string, limit = 120): Promise<DirectMessage[] | null> {
    if (!conversationId) return Promise.resolve(null);
    const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.floor(limit))) : 120;
    return enqueue("load", null as DirectMessage[] | null, async (handle) => {
      const rows = await handle.getAllAsync<{ id: string; body: string }>(
        "SELECT id, body FROM messages WHERE conversation_id = ? ORDER BY sent_at DESC, id DESC LIMIT ?",
        [conversationId, safeLimit],
      );
      const parsed: unknown[] = [];
      for (const row of rows) {
        try {
          const value: unknown = JSON.parse(row.body);
          if (isCachedTranscriptMessage(value, conversationId) && value.id === row.id) parsed.push(value);
        } catch {
          // A corrupt row must not blank the whole conversation.
        }
      }
      const valid = normalizeCachedTranscript(parsed, conversationId);
      return valid.length ? valid : null;
    });
  }

  /** Local keyset pagination; cached absence never proves server deletion. */
  function loadTranscriptBefore(conversationId: string, before: { created_at: string; id: string }, limit = 60): Promise<DirectMessage[]> {
    const timestamp = messageTime(before.created_at);
    if (!conversationId || !before.id || !Number.isFinite(timestamp)) return Promise.resolve([]);
    const count = Number.isFinite(limit) ? Math.max(1, Math.min(120, Math.floor(limit))) : 60;
    return enqueue("older", [] as DirectMessage[], async handle => {
      const rows = await handle.getAllAsync<{ id: string; body: string }>(
        "SELECT id, body FROM messages WHERE conversation_id = ? AND (sent_at < ? OR (sent_at = ? AND id < ?)) ORDER BY sent_at DESC, id DESC LIMIT ?",
        [conversationId, timestamp, timestamp, before.id, count],
      );
      const parsed: unknown[] = [];
      for (const row of rows) {
        try {
          const value: unknown = JSON.parse(row.body);
          if (isCachedTranscriptMessage(value, conversationId) && value.id === row.id) parsed.push(value);
        } catch { /* Skip corrupt cache rows. */ }
      }
      return normalizeCachedTranscript(parsed, conversationId);
    });
  }

  function removeTranscriptMessages(conversationId: string, ids: readonly string[]): Promise<void> {
    const keys = ids.filter((id) => typeof id === "string" && id.length > 0);
    if (!conversationId || !keys.length) return Promise.resolve();
    return enqueue("remove", undefined, async (handle) => {
      await handle.withTransactionAsync(async () => {
        for (let start = 0; start < keys.length; start += BATCH_SIZE) {
          const batch = keys.slice(start, start + BATCH_SIZE);
          await handle.runAsync(
            `DELETE FROM messages WHERE conversation_id = ? AND id IN (${batch.map(() => "?").join(", ")})`,
            [conversationId, ...batch],
          );
        }
      });
    });
  }

  /**
   * When the server beat a slow cache read, the rendered rows could not diff
   * against the old SQLite contents. Remove only unseen rows in the server's
   * authoritative range; retain older pages and realtime/optimistic IDs.
   */
  function reconcileCachedRange(
    conversationId: string,
    range: { oldest: { created_at: string; id: string } | null; newest?: { created_at: string; id: string } | null; reachedStart: boolean; keepIds: readonly string[] },
  ): Promise<void> {
    if (!conversationId) return Promise.resolve();
    const oldestTime = range.oldest ? messageTime(range.oldest.created_at) : NaN;
    if (!range.reachedStart && (!range.oldest || !Number.isFinite(oldestTime))) return Promise.resolve();
    const keep = new Set(range.keepIds);
    return enqueue("reconcile", undefined, async (handle) => {
      await handle.withTransactionAsync(async () => {
        const cached = range.reachedStart
          ? await handle.getAllAsync<{ id: string; sent_at: number; body: string }>(
            "SELECT id, sent_at, body FROM messages WHERE conversation_id = ?", [conversationId],
          )
          : await handle.getAllAsync<{ id: string; sent_at: number; body: string }>(
            "SELECT id, sent_at, body FROM messages WHERE conversation_id = ? AND sent_at >= ?",
            [conversationId, oldestTime],
          );
        /* An upper bound keeps arrivals that landed after the page was
           requested out of the audit: they are not evidence of a deletion. */
        const newestTime = range.newest ? messageTime(range.newest.created_at) : NaN;
        const remove = cached.filter((row) => {
          if (keep.has(row.id)) return false;
          if (Number.isFinite(newestTime) &&
            (row.sent_at > newestTime || (row.sent_at === newestTime && row.id > range.newest!.id))) return false;
          if (range.reachedStart || row.sent_at > oldestTime) return true;
          // SQLite indexes milliseconds but PostgreSQL timestamps can include
          // microseconds. At the boundary, delete only an exact timestamp tie
          // whose ID is in range; conservatively retain different timestamps
          // within the same millisecond rather than discard an older page.
          try {
            const value: unknown = JSON.parse(row.body);
            return isCachedTranscriptMessage(value, conversationId) &&
              value.created_at === range.oldest!.created_at && row.id >= range.oldest!.id;
          } catch {
            return false;
          }
        }).map((row) => row.id);
        for (let start = 0; start < remove.length; start += BATCH_SIZE) {
          const batch = remove.slice(start, start + BATCH_SIZE);
          await handle.runAsync(
            `DELETE FROM messages WHERE conversation_id = ? AND id IN (${batch.map(() => "?").join(", ")})`,
            [conversationId, ...batch],
          );
        }
      });
    });
  }

  function clearTranscript(conversationId?: string): Promise<void> {
    return enqueue("clear", undefined, async (handle) => {
      if (conversationId) await handle.runAsync("DELETE FROM messages WHERE conversation_id = ?", [conversationId]);
      else await handle.runAsync("DELETE FROM messages", []);
    });
  }

  return { saveTranscript, loadTranscript, loadTranscriptBefore, removeTranscriptMessages, reconcileCachedRange, clearTranscript };
}


/** Reject stale conversation state when the signed-in account changes. */
export function ownsOfflineConversation(owner: string | null, row: { id: string; user_a: string; user_b: string } | null, id: string): boolean {
  return Boolean(owner && row?.id === id && (row.user_a === owner || row.user_b === owner));
}
