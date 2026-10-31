/**
 * THE PUBLIC FEED'S RANKING ALGORITHM.
 *
 * The feed is no longer a pure chronological wall: every refresh re-ranks the
 * gathered posts so different voices rise to the top each time (the signed-off
 * "algorithm thingy"). The mix is deliberate, not a plain shuffle:
 *
 *   score = 0.55 * noise(id, seed)  +  0.45 * recency(post)
 *
 * - `noise` is a stable per-post hash XORed with the refresh seed, so within
 *   one session the order is stable (pagination never reshuffles under your
 *   thumb) and a new seed produces a genuinely different front page.
 * - `recency` decays over ~36 hours, so fresh whispers keep a real advantage
 *   and day-old posts can still surface - but a three-day-old gem can too.
 *
 * Deterministic and pure: same posts + same seed = same order, which is what
 * makes it testable and keeps FlashList's keys stable.
 */

export interface Rankable {
  id: string;
  created_at: string | null;
}

/** FNV-1a 32-bit: tiny, stable across runs and platforms. */
export function hashSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** 32-bit mix to a float in [0, 1). */
export function rand01(seed: number): number {
  let x = seed >>> 0;
  x ^= x >>> 16;
  x = Math.imul(x, 0x7feb352d) >>> 0;
  x ^= x >>> 15;
  x = Math.imul(x, 0x846ca68b) >>> 0;
  x ^= x >>> 16;
  return x / 4294967296;
}

/** A fresh seed per refresh: time-mixed randomness, 32-bit. */
export function newFeedSeed(): number {
  return (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
}

const RECENCY_HALF_LIFE_HOURS = 36;

export function recencyScore(createdAt: string | null, now = Date.now()): number {
  if (!createdAt) return 0.2;
  const stamp = Date.parse(createdAt);
  if (!Number.isFinite(stamp)) return 0.2;
  const age = Math.max(0, now - stamp);
  const hours = age / 3_600_000;
  return Math.pow(0.5, hours / RECENCY_HALF_LIFE_HOURS);
}

export function rankScore(post: Rankable, seed: number, now = Date.now()): number {
  return 0.55 * rand01(hashSeed(post.id) ^ seed) + 0.45 * recencyScore(post.created_at, now);
}

/** Stable within a seed; a new seed re-deals the front page. */
export function rankFeed<T extends Rankable>(posts: T[], seed: number, now = Date.now()): T[] {
  return posts.map(post => ({ post, score: rankScore(post, seed, now) }))
    .sort((a, b) => b.score - a.score).map(entry => entry.post);
}


/** One retained timeline's ranker. Counter edits reuse its deal; appending a
 * page scores only the new rows and inserts them into the existing order. */
export function createFeedRanker() {
  let currentSeed: number | null = null;
  let snapshotAt = 0;
  const scores = new Map<string, { created: string | null; score: number }>();
  let order: string[] = [];
  return function rank<T extends Rankable>(posts: T[], seed: number, now = Date.now()): T[] {
    if (seed !== currentSeed) { currentSeed = seed; snapshotAt = now; scores.clear(); order = []; }
    const rows = new Map(posts.map(post => [post.id, post]));
    const changed: string[] = [];
    for (const post of posts) {
      if (!scores.has(post.id) || scores.get(post.id)!.created !== post.created_at) {
        scores.set(post.id, { created: post.created_at, score: rankScore(post, seed, snapshotAt) }); changed.push(post.id);
      }
    }
    const changedIds = new Set(changed);
    order = order.filter(id => rows.has(id) && !changedIds.has(id));
    for (const id of scores.keys()) if (!rows.has(id)) scores.delete(id);
    const compare = (a: string, b: string) => scores.get(b)!.score - scores.get(a)!.score || a.localeCompare(b);
    if (!order.length) order = changed.sort(compare);
    else for (const id of changed) {
      let low = 0, high = order.length;
      while (low < high) { const mid = (low + high) >>> 1; if (compare(id, order[mid]) < 0) high = mid; else low = mid + 1; }
      order.splice(low, 0, id);
    }
    return order.map(id => rows.get(id)!);
  };
}
