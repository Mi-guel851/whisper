"use client";

/**
 * Session cache for profile surfaces — the fix for "the profile page keeps
 * refreshing/reloading when I leave and open it again".
 *
 * Root cause: the web profile page (and its stats row, content tabs, and
 * the people profile) mounted with empty state every time. Next's router
 * unmounts a page when you navigate away — there is no keep-alive — so
 * every revisit replayed the full cold load: skeleton, session read,
 * profile query, display-name RPC, stats queries, tab RPC, engagement
 * queries. Nothing was cached between mounts.
 *
 * This is the same pattern the inbox instant-open snapshot already uses
 * (components/inbox/InboxScreen.tsx), generalised:
 * - module-level entries survive page unmounts for the whole session;
 * - a revisit seeds state synchronously on first render, so the profile
 *   paints instantly — no skeleton, no blank, no flash;
 * - entries younger than PROFILE_REVALIDATE_MS are not refetched at all;
 *   older ones revalidate silently in the background and swap in place;
 * - in-flight revalidations are deduped per key, so a double mount or a
 *   tab bounce cannot start a refetch storm;
 * - every key carries the account/subject id, and callers seed only when
 *   the signed-in user matches, so an account switch can never paint the
 *   previous account's profile.
 *
 * In-memory only: a full page reload starts cold (skeleton once), which
 * is correct — nothing private is persisted to storage.
 */
export const PROFILE_REVALIDATE_MS = 30_000;

type Entry<T> = { value: T; at: number };

const entries = new Map<string, Entry<unknown>>();
const inflight = new Map<string, Promise<unknown>>();

export function peekProfileCache<T>(key: string): Entry<T> | null {
  return (entries.get(key) as Entry<T> | undefined) ?? null;
}

export function writeProfileCache<T>(key: string, value: T): void {
  entries.set(key, { value, at: Date.now() });
}

export function profileCacheFresh(entry: Entry<unknown> | null): boolean {
  return Boolean(entry && Date.now() - entry.at < PROFILE_REVALIDATE_MS);
}

/**
 * Run `load` at most once per key at a time; concurrent callers share the
 * same promise. The result is written to the cache before it resolves.
 */
export function revalidateProfileCache<T>(
  key: string,
  load: () => Promise<T>
): Promise<T> {
  const pending = inflight.get(key) as Promise<T> | undefined;
  if (pending) return pending;
  const run = load()
    .then((value) => {
      writeProfileCache(key, value);
      return value;
    })
    .finally(() => {
      if (inflight.get(key) === run) inflight.delete(key);
    });
  inflight.set(key, run);
  return run;
}
