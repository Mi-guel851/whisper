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
  try {
    const raw = kvGet(keyFor(queryKey));
    if (!raw || raw.length * 2 > MAX_QUERY_BYTES) return null;
    const value = JSON.parse(raw) as Snapshot;
    if (value.owner !== owner) return null;
    if (!Number.isFinite(value.at) || value.at > now + 60000 || now - value.at > OFFLINE_FEED_MAX_AGE_MS) {
      kvDelete(keyFor(queryKey)); return null;
    }
    return { ...value, rows: offlineFeedRows(value.rows, now) };
  } catch { return null; }
}

/** Disk-only history. A read returns one small page; no in-process history map. */
export function readFeedHistoryPage(queryKey: string, owner: string, offset = 0, now = Date.now()) {
  const saved = readSnapshot(queryKey, owner, now);
  if (!saved) return null;
  const start = Math.max(0, Math.floor(offset));
  return { rows: saved.rows.slice(start, start + OFFLINE_FEED_PAGE_SIZE), total: saved.rows.length, at: saved.at };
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
    if (next.length) kvSet(keyFor(queryKey), raw);
    const entries = kvKeys(PREFIX).map(key => {
      const value = kvGet(key) ?? "";
      try { return { key, bytes: value.length * 2, touched: Number(JSON.parse(value).touched) || 0 }; }
      catch { kvDelete(key); return null; }
    }).filter((entry): entry is { key: string; bytes: number; touched: number } => entry !== null)
      .sort((a, b) => b.touched - a.touched || Number(b.key === keyFor(queryKey)) - Number(a.key === keyFor(queryKey)));
    let bytes = 0;
    entries.forEach((entry, index) => {
      bytes += entry.bytes;
      if (index >= OFFLINE_FEED_MAX_QUERIES || bytes > OFFLINE_FEED_MAX_BYTES) kvDelete(entry.key);
    });
  } catch { /* Read caching never fails a live feed. */ }
}

/** Delete/block/sign-out must also invalidate older query snapshots. */
export function removeFeedHistory(owner: string, target?: { postId?: string; authorId?: string }): void {
  for (const key of kvKeys(PREFIX)) {
    try {
      const saved = JSON.parse(kvGet(key) ?? "null") as Snapshot | null;
      if (!saved || saved.owner !== owner) continue;
      if (!target) { kvDelete(key); continue; }
      saved.rows = saved.rows.filter(row => row.id !== target.postId && row.author_id !== target.authorId);
      kvSet(key, JSON.stringify(saved));
    } catch { kvDelete(key); }
  }
}
