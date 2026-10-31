/**
 * ONE SEARCH, THREE KINDS OF ANSWER.
 *
 * X's search opens on tabs — Top, People, Photos, Lists — because a person
 * typing "love" may want the topic, and a person typing "Mystery.4821" wants
 * that account. Ours only ever searched whisper text, so half the things this
 * app can find were unreachable: a topic had no searchable name, and a person
 * could only be found by scrolling Discover.
 *
 * THE IDENTITY RULE THIS FILE OBEYS
 *
 * Whisper shows people as their stable anon name (`Mystery.4821`), not their
 * handle; the handle is a shared-link secret (`/u/<username>` and
 * `publicLinkIdentity`). So People searches MATCH the anon name the app already
 * shows, and a handle lookup is only a fallback for the person who pasted a
 * shared link — it resolves to an id and is then rendered as the anon name like
 * everyone else. Nothing here ever prints a username.
 *
 * Pure: the ranking is unit-tested, and both callers (the screen and the tests)
 * pass their own vocabularies in.
 */

/** The tabs, in X's order. `top` is the whisper-text search that already existed. */
export type SearchTabKey = "top" | "latest" | "people" | "media" | "topics";

export const SEARCH_TABS: { key: SearchTabKey; label: string }[] = [
  { key: "top", label: "Top" },
  { key: "latest", label: "Latest" },
  { key: "people", label: "People" },
  { key: "media", label: "Media" },
  { key: "topics", label: "Topics" },
];

export type TopicOption = { key: string; label: string; emoji: string };
export type PersonOption = {
  id: string;
  /** The app's own name for this account — never a username. */
  name: string;
  /** True when this is already a friendship. */
  friend?: boolean;
  country?: string | null;
};

/**
 * How well `query` matches `candidate`, lower being better, `-1` being no match.
 *
 * The ladder matters: typing a full name should put that name first, a prefix
 * should beat a word inside a sentence, and substring matches come last. Without
 * it, "art" buries "Art" under "Earth".
 */
export function scoreMatch(query: string, candidate: string): number {
  const needle = query.trim().toLowerCase();
  const haystack = candidate.trim().toLowerCase();
  if (!needle || !haystack) return -1;
  if (haystack === needle) return 0;
  if (haystack.startsWith(needle)) return 1;
  /* A word inside the name starting with the query: "48" in "Mystery.4821". */
  if (haystack.split(/[\s._-]+/).some((word) => word.startsWith(needle))) return 2;
  if (haystack.includes(needle)) return 3;
  return -1;
}

/**
 * Topics matching the query, best first.
 *
 * Both the label and the slug are matched, because both are things a person
 * types — "confession" and "Confession" must find the same topic.
 */
export function matchTopics(
  query: string,
  topics: readonly TopicOption[],
  limit = 6
): TopicOption[] {
  if (limit <= 0) return [];
  const scored: { option: TopicOption; score: number; order: number }[] = [];

  topics.forEach((option, order) => {
    /* A topic matches on its best side: label first, slug as a fallback. */
    const byLabel = scoreMatch(query, option.label);
    const byKey = scoreMatch(query, option.key);
    const score = byLabel === -1 ? byKey : byKey === -1 ? byLabel : Math.min(byLabel, byKey);
    if (score === -1) return;
    scored.push({ option, score, order });
  });

  return scored
    .sort((left, right) => (left.score !== right.score ? left.score - right.score : left.order - right.order))
    .slice(0, limit)
    .map((entry) => entry.option);
}

/**
 * People matching the query, best first.
 *
 * Ties break on the caller's order (Discover's ranking), so the same pool
 * produces the same list twice — a search result that reshuffles between
 * keystrokes is unusable.
 */
export function matchPeople(query: string, people: readonly PersonOption[], limit = 12): PersonOption[] {
  if (limit <= 0) return [];
  const scored: { person: PersonOption; score: number; order: number }[] = [];

  people.forEach((person, order) => {
    const score = scoreMatch(query, person.name);
    if (score === -1) return;
    scored.push({ person, score, order });
  });

  return scored
    .sort((left, right) => (left.score !== right.score ? left.score - right.score : left.order - right.order))
    .slice(0, limit)
    .map((entry) => entry.person);
}

/**
 * Does this look like a shared-link handle rather than a name to search?
 *
 * The same shape `fetchProfileByUsername` accepts (`^[a-z0-9_]{3,20}$`), minus
 * the leading `@` a person may paste with it. An anon name (`Mystery.4821`)
 * contains a digit after a dot and never matches this.
 */
export function looksLikeHandle(query: string): boolean {
  return /^@?[a-z0-9_]{3,20}$/i.test(query.trim());
}

/** The handle to look up, or null when the query is not one. */
export function handleFromQuery(query: string): string | null {
  const clean = query.trim().replace(/^@/, "").toLowerCase();
  return /^[a-z0-9_]{3,20}$/.test(clean) ? clean : null;
}

