/**
 * THE POOL THE PEOPLE TAB SEARCHES.
 *
 * There was no way to search for an account in this app, and there is no
 * `search_profiles` RPC to build one on — so the People tab matches against a
 * pool the app can legitimately read today, plus the one exact lookup the client
 * already performs. The screen does the matching (with `matchPeople`), one
 * debounce at a time; this module only produces the pool and resolves a handle.
 *
 * WHAT THE POOL IS
 *
 * The same scan the Discover rail makes: `profiles` ordered by id, minus
 * everyone the viewer already knows. `fetchDiscoverPage` reads
 * `(page + 1) * size * 4` rows and returns the first `(page + 1) * size`, so one
 * call here is one round trip. It is a WINDOW, not the whole table, and the
 * People tab says so in its empty state rather than pretending otherwise.
 *
 * WHAT THE FALLBACK IS
 *
 * `fetchProfileByUsername` — the exact-handle lookup the friends screen uses for
 * a pasted `@name`. It resolves to an id, and the screen renders that account as
 * its anon name like every other person: a username is a shared-link secret and
 * must not appear in a result row (see `lib/searchCore.ts`).
 */

import { fetchDiscoverPage, fetchProfileByUsername, fetchRelatedUserIds, type RelatedUserIds } from "./friends";

/**
 * How many profiles the pool holds. Bounded on purpose: this is a phone on a
 * mobile connection, and a person searching a name finds it in the top of the
 * list or not at all.
 */
export const PEOPLE_POOL_SIZE = 120;

export type PeoplePool = {
  /** Profile ids, in the order Discover ranked them. */
  ids: string[];
  /** Who the viewer already knows, so results can be labelled and blocked ones dropped. */
  related: RelatedUserIds;
};

export async function fetchPeoplePool(userId: string): Promise<PeoplePool> {
  const related = await fetchRelatedUserIds(userId);
  const { people } = await fetchDiscoverPage(userId, 0, PEOPLE_POOL_SIZE, related);
  return { ids: people.map((person) => person.id), related };
}

/**
 * The exact account behind a pasted handle, or null.
 *
 * One indexed `eq("username", …)` through the app's existing lookup. A failure
 * returns null: a search that cannot reach the server still has the anon-name
 * matches the pool provides.
 */
export async function resolveHandle(handle: string): Promise<string | null> {
  const found = await fetchProfileByUsername(handle).catch(() => null);
  return found?.id ?? null;
}


/** Indexed server search returns public anonymous identities only. */
export async function searchPeople(query: string, offset = 0) {
  const { supabase } = await import("./supabase");
  const { data, error } = await supabase.rpc("search_anonymous_people", {
    p_query: query.trim().slice(0, 100), p_offset: offset, p_limit: 50,
  });
  if (error) throw error;
  return ((data ?? []) as { id: string; anon_name: string }[])
    .map(row => ({ id: row.id, name: row.anon_name }));
}
