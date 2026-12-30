import { kvDelete, kvGet, kvKeys, kvSet } from "./storage";
import { renderableFeedRows } from "./feedRows";
import type { FeedPost } from "./types";

export const OFFLINE_FEED_LIMIT = 300;
export const OFFLINE_FEED_PAGE_SIZE = 30;
export const OFFLINE_FEED_MAX_QUERIES = 4;
export const OFFLINE_FEED_MAX_BYTES = 4 * 1024 * 1024;
export const OFFLINE_FEED_MAX_AGE_MS = 7 * 86400000;
const PREFIX = "whisper-feed-history:v1:";
const MAX_QUERY_BYTES = 1024 * 1024;
const FIELDS = new Set(("id author_id body whisper_link created_at expires_at is_anonymous author_display_name author_username author_avatar_url parent_post_id view_count topic has_image image_preview image_url additional_image_previews photo_view_once poll_options poll_counts like_count reply_count viewer_liked viewer_image_viewed viewer_vote rank_score author_role author_verified featured").split(" "));
type Snapshot = { owner: string; at: number; touched: number; rows: FeedPost[] };
const keyFor = (queryKey: string) => PREFIX + queryKey;

/**
 * THE ONE PERSISTED FIRST PAGE (phase 3 feed dedupe).
 *
 * This store is now the ONLY persisted copy of feed rows: the first page a
 * cold open paints and the ≤300-row offline archive are the same snapshot.
 * The screen used to ALSO write the first page to two offlineCache keys
 * (`feed:v2:…` and `public-feed:v4:…`) on every timeline change, then an
 * idle cleanup deleted the `feed:v2:` copy — dual writes racing their own
 * deletion, and three blobs of the same rows on disk. Those keys are legacy:
 * the screen migrates the default query's copy into here once and drops
 * them; nothing writes them any more, so cleanup can no longer delete a
 * fresh copy.
 *
 * PARSE ONCE. A snapshot blob is up to ~1MB / 300 rows, and one feed open
 * used to JSON.parse it up to three times (seed, load paint, reload probe)
 * plus once per offline page. The memo below keeps the parsed snapshot
 * keyed by its exact raw string: a repeat read is one MMKV get + a string
 * compare, never a re-parse. It stays valid only while no row has crossed
 * its expiry and the snapshot is inside its max age, so memoised rows are
 * exactly the rows a fresh parse would return.
 */
type MemoEntry = { raw: string; snapshot: Snapshot; validUntil: number };
const memo = new Map<string, MemoEntry>();
const MEMO_LIMIT = 8;

function rememberSnapshot(key: string, raw: string, snapshot: Snapshot): void {
  let validUntil = snapshot.at + OFFLINE_FEED_MAX_AGE_MS;
  for (const row of snapshot.rows) {
    const expires = Date.parse(row.expires_at);
    if (Number.isFinite(expires) && expires < validUntil) validUntil = expires;
  }
  memo.delete(key);
  memo.set(key, { raw, snapshot, validUntil });
  while (memo.size > MEMO_LIMIT) memo.delete(memo.keys().next().value!);
}

export function offlineFeedRows(rows: unknown, now = Date.now()): FeedPost[] {
  const ids = new Set<string>();
  return renderableFeedRows(rows).filter(row => {
    if (ids.has(row.id) || row.id.startsWith("pending-") || row.send_state) return false;
    const expires = Date.parse(row.expires_at);
    if (Number.isFinite(expires) && expires <= now) return false;
    ids.add(row.id);
    return true;
  }).slice(0, OFFLINE_FEED_LIMIT).map(row => Object.fromEntries(Object.entries(row).filter(([field]) => FIELDS.has(field))) as FeedPost);
}

/** View-counter broadcasts should not repeatedly serialize the same history.
 * Content, ownership, expiry and viewer choices still invalidate the snapshot. */
export function sameFeedHistoryRows(previous: FeedPost[], next: FeedPost[]): boolean {
  if (previous.length !== next.length) return false;
  for (let index = 0; index < next.length; index++) {
    const before = previous[index], after = next[index];
    if (before === after) continue;
    for (const field of FIELDS) {
      if (field === "view_count") continue;
      if ((before as unknown as Record<string, unknown>)[field] !== (after as unknown as Record<string, unknown>)[field]) return false;
    }
  }
  return true;
}

function readSnapshot(queryKey: string, owner: string, now: number): Snapshot | null {
  const key = keyFor(queryKey);
  try {
    const raw = kvGet(key);
    if (!raw || raw.length * 2 > MAX_QUERY_BYTES) { memo.delete(key); return null; }
    const hit = memo.get(key);
    if (hit && hit.raw === raw && hit.snapshot.owner === owner && now < hit.validUntil) {
      /* Refresh LRU position; rows are shared, never mutated by readers
         (pages slice, writes spread) — identity stability also keeps the
         memoized feed cells from repainting on a re-read. */
      memo.delete(key); memo.set(key, hit);
      return hit.snapshot;
    }
    const value = JSON.parse(raw) as Snapshot;
    if (value.owner !== owner) { memo.delete(key); return null; }
    if (!Number.isFinite(value.at) || value.at > now + 60000 || now - value.at > OFFLINE_FEED_MAX_AGE_MS) {
      memo.delete(key); kvDelete(key); return null;
    }
    const snapshot = { ...value, rows: offlineFeedRows(value.rows, now) };
    rememberSnapshot(key, raw, snapshot);
    return snapshot;
  } catch { memo.delete(key); return null; }
}

/** One small page per read; the parsed snapshot behind it is memoised (above). */
export function readFeedHistoryPage(queryKey: string, owner: string, offset = 0, now = Date.now()) {
  const saved = readSnapshot(queryKey, owner, now);
  if (!saved) return null;
  const start = Math.max(0, Math.floor(offset));
  return { rows: saved.rows.slice(start, start + OFFLINE_FEED_PAGE_SIZE), total: saved.rows.length, at: saved.at };
}

/**
 * Paintable-history probe WITHOUT parsing the blob: envelope header +
 * non-empty rows array only. The reload path uses it to decide skeleton
 * vs cache paint before starting the network — parsing ≤300 rows just to
 * answer "is there anything?" would gate the fetch it precedes.
 */
export function hasFeedHistory(queryKey: string, owner: string, now = Date.now()): boolean {
  try {
    const raw = kvGet(keyFor(queryKey));
    if (!raw || raw.length * 2 > MAX_QUERY_BYTES) return false;
    const head = /^\{"owner":("(?:[^"\\]|\\.)*"),"at":([0-9.]+),"touched":[0-9.]+,"rows":\[\{/.exec(raw.slice(0, 512));
    if (!head || JSON.parse(head[1]) !== owner) return false;
    const at = Number(head[2]);
    return Number.isFinite(at) && at <= now + 60000 && now - at <= OFFLINE_FEED_MAX_AGE_MS;
  } catch { return false; }
}

/** Caller supplies server-contact time; offline edits must not freshen stale data. */
export function writeFeedHistory(queryKey: string, owner: string, rows: FeedPost[], at: number): void {
  if (!Number.isFinite(at) || !rows.length) return;
  try {
    const now = Date.now();
    const old = readSnapshot(queryKey, owner, now);
    const candidates = offlineFeedRows([...rows.slice(0, OFFLINE_FEED_LIMIT), ...(old?.rows ?? [])], now);
    const next: FeedPost[] = [];
    let used = JSON.stringify({ owner, at, touched: now, rows: [] }).length * 2;
    // A few unusually large previews must not turn a bounded row count into
    // an unbounded store. Never persist claimed view-once bytes or open URIs.
    for (const row of candidates) {
      const bytes = JSON.stringify(row).length * 2 + 2;
      if (used + bytes > MAX_QUERY_BYTES) break;
      next.push(row); used += bytes;
    }
    const raw = JSON.stringify({ owner, at, touched: now, rows: next });
    if (next.length) {
      kvSet(keyFor(queryKey), raw);
      /* The write already holds the parsed rows: seed the memo so the next
         read (offline page, reload probe) never re-parses what we just
         serialised. */
      rememberSnapshot(keyFor(queryKey), raw, { owner, at, touched: now, rows: next });
    }
    /* Eviction needs only each blob's size and `touched` stamp, which sits
       in the first bytes of the envelope this store writes. Reading it by
       prefix keeps a write from JSON-parsing every other query's ≤300-row
       blob just to decide which one is oldest. A blob that does not match
       the envelope shape is foreign/corrupt and is deleted, as before. */
    const entries = kvKeys(PREFIX).map(key => {
      const value = kvGet(key) ?? "";
      const touched = /^\{"owner":"(?:[^"\\]|\\.)*","at":[0-9.]+,"touched":([0-9.]+)/.exec(value.slice(0, 256));
      if (!touched) { memo.delete(key); kvDelete(key); return null; }
      return { key, bytes: value.length * 2, touched: Number(touched[1]) || 0 };
    }).filter((entry): entry is { key: string; bytes: number; touched: number } => entry !== null)
      .sort((a, b) => b.touched - a.touched || Number(b.key === keyFor(queryKey)) - Number(a.key === keyFor(queryKey)));
    let bytes = 0;
    entries.forEach((entry, index) => {
      bytes += entry.bytes;
      if (index >= OFFLINE_FEED_MAX_QUERIES || bytes > OFFLINE_FEED_MAX_BYTES) { memo.delete(entry.key); kvDelete(entry.key); }
    });
  } catch { /* Read caching never fails a live feed. */ }
}

/** Delete/block/sign-out must also invalidate older query snapshots. */
export function removeFeedHistory(owner: string, target?: { postId?: string; authorId?: string }): void {
  for (const key of kvKeys(PREFIX)) {
    try {
      const saved = JSON.parse(kvGet(key) ?? "null") as Snapshot | null;
      if (!saved || saved.owner !== owner) continue;
      /* Any mutation invalidates the parsed memo for that blob; the next
         read re-parses once and re-memoises. */
      memo.delete(key);
      if (!target) { kvDelete(key); continue; }
      saved.rows = saved.rows.filter(row => row.id !== target.postId && row.author_id !== target.authorId);
      kvSet(key, JSON.stringify(saved));
    } catch { memo.delete(key); kvDelete(key); }
  }
}
