export type FeedRefreshOptions = {
  seed?: number;
  recentSeenIds?: Iterable<string>;
  persistSession?: boolean;
  recordOnly?: boolean;
};

export type FeedVisitMemory = {
  lastTopIds: string[];
  recentSeenIds: string[];
  newestSeenAt: string | null;
  visitCount: number;
};

const SESSION_KEY = "whisper:feed-visit-v1";
const LAST_TOP_LIMIT = 8;
const SURFACE_BATCH_SIZE = 12;
const RECENT_SEEN_LIMIT = 120;

let seedCounter = 0;
let memoryState: FeedVisitMemory = {
  lastTopIds: [],
  recentSeenIds: [],
  newestSeenAt: null,
  visitCount: 0,
};
let hydratedFromSession = false;

function readSessionStorage(): FeedVisitMemory | null {
  try {
    if (typeof sessionStorage === "undefined") return null;
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FeedVisitMemory> | null;
    if (!parsed || typeof parsed !== "object") return null;
    return {
      lastTopIds: Array.isArray(parsed.lastTopIds) ? parsed.lastTopIds.filter((id): id is string => typeof id === "string").slice(0, LAST_TOP_LIMIT) : [],
      recentSeenIds: Array.isArray(parsed.recentSeenIds) ? parsed.recentSeenIds.filter((id): id is string => typeof id === "string").slice(0, RECENT_SEEN_LIMIT) : [],
      newestSeenAt: typeof parsed.newestSeenAt === "string" ? parsed.newestSeenAt : null,
      visitCount: typeof parsed.visitCount === "number" && Number.isFinite(parsed.visitCount) ? Math.max(0, Math.floor(parsed.visitCount)) : 0,
    };
  } catch {
    return null;
  }
}

function writeSessionStorage(state: FeedVisitMemory): void {
  try {
    if (typeof sessionStorage === "undefined") return;
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(state));
  } catch {
    /* Private browsing / quota limits degrade cleanly to in-memory state. */
  }
}

export function readFeedVisitMemory(): FeedVisitMemory {
  if (!hydratedFromSession) {
    hydratedFromSession = true;
    const stored = readSessionStorage();
    if (stored) memoryState = stored;
  }
  return {
    lastTopIds: [...memoryState.lastTopIds],
    recentSeenIds: [...memoryState.recentSeenIds],
    newestSeenAt: memoryState.newestSeenAt,
    visitCount: memoryState.visitCount,
  };
}

export function rememberFeedVisit<T extends { id: string; parent_post_id?: string | null; created_at?: string | null }>(rows: T[]): void {
  const current = readFeedVisitMemory();
  const roots = rows.filter((row) => !row.parent_post_id && typeof row.id === "string" && !row.id.startsWith("pending-"));
  if (roots.length === 0) return;

  const lastTopIds = roots.slice(0, LAST_TOP_LIMIT).map((row) => row.id);
  const surfaced = roots.slice(0, SURFACE_BATCH_SIZE).map((row) => row.id);
  const dedupedSeen = [...surfaced, ...current.recentSeenIds.filter((id) => !surfaced.includes(id))].slice(0, RECENT_SEEN_LIMIT);

  let newestSeenAt = current.newestSeenAt;
  for (const row of roots) {
    if (!row.created_at) continue;
    const ts = Date.parse(row.created_at);
    if (!Number.isFinite(ts)) continue;
    const prevTs = newestSeenAt ? Date.parse(newestSeenAt) : NaN;
    if (!Number.isFinite(prevTs) || ts > prevTs) {
      newestSeenAt = new Date(ts).toISOString();
    }
  }

  memoryState = {
    lastTopIds,
    recentSeenIds: dedupedSeen,
    newestSeenAt,
    visitCount: current.visitCount + 1,
  };
  writeSessionStorage(memoryState);
}

export function resetFeedVisitMemoryForTests(): void {
  memoryState = { lastTopIds: [], recentSeenIds: [], newestSeenAt: null, visitCount: 0 };
  hydratedFromSession = true;
  try {
    if (typeof sessionStorage !== "undefined") sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export function nextFeedRefreshSeed(): number {
  seedCounter = (seedCounter + 1) >>> 0;
  return ((Date.now() & 0x7fffffff) ^ Math.imul(seedCounter, 0x9e3779b1)) >>> 0;
}

function mulberry32(seed: number): () => number {
  let state = (seed >>> 0) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const copy = [...items];
  const rand = mulberry32(seed);
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function windowedShuffle<T>(items: T[], seed: number, windowSize: number): T[] {
  if (items.length <= 1) return [...items];
  const out: T[] = [];
  for (let offset = 0; offset < items.length; offset += windowSize) {
    out.push(...seededShuffle(items.slice(offset, offset + windowSize), seed + offset * 31));
  }
  return out;
}

/** A manual refresh or feed re-entry promotes new/unseen roots once, never reorders a live scroll. */
export function refreshedFeedRows<
  T extends { id: string; parent_post_id?: string | null; created_at?: string | null }
>(ranked: T[], previousTop: string[], newer: T[] = [], options?: FeedRefreshOptions): T[] {
  const seen = new Set<string>();
  const unique = (rows: T[]) =>
    rows.filter((row) => !row.parent_post_id && !seen.has(row.id) && Boolean(seen.add(row.id)));

  if (!options) {
    const old = new Set(previousTop);
    const fresh = unique(newer);
    const rest = unique(ranked);
    const next = [...fresh, ...rest.filter((row) => !old.has(row.id)), ...rest.filter((row) => old.has(row.id))];
    if (next.length > 1 && next[0].id === previousTop[0]) next.push(next.shift()!);
    return next;
  }

  if (options.recordOnly) {
    const roots = unique(ranked);
    if (options.persistSession) rememberFeedVisit(roots);
    return roots;
  }

  const memory = options.persistSession ? readFeedVisitMemory() : null;
  const avoidTop = new Set<string>([
    ...previousTop.slice(0, LAST_TOP_LIMIT),
    ...(memory?.lastTopIds ?? []),
  ]);
  const seenHistory = new Set<string>([
    ...(options.recentSeenIds ?? []),
    ...(memory?.recentSeenIds ?? []),
    ...previousTop.slice(0, SURFACE_BATCH_SIZE),
  ]);
  const seed = options.seed ?? nextFeedRefreshSeed();

  const fresh = unique(newer);
  const rest = unique(ranked);
  const unseen = windowedShuffle(
    rest.filter((row) => !avoidTop.has(row.id) && !seenHistory.has(row.id)),
    seed,
    12
  );
  const seenEarlier = seededShuffle(
    rest.filter((row) => !avoidTop.has(row.id) && seenHistory.has(row.id)),
    seed ^ 0x9e3779b9
  );
  const fromLastTop = seededShuffle(
    rest.filter((row) => avoidTop.has(row.id)),
    seed ^ 0x85ebca6b
  );

  const next = [...fresh, ...unseen, ...seenEarlier, ...fromLastTop];
  const previousLead = previousTop[0] ?? memory?.lastTopIds[0] ?? null;
  if (next.length > 1 && previousLead && next[0].id === previousLead) {
    next.push(next.shift()!);
  }
  if (options.persistSession) {
    rememberFeedVisit(next);
  }
  return next;
}
