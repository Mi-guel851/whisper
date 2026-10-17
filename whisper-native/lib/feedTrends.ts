/**
 * WHAT IS ACTUALLY HOT — counted, not asserted.
 *
 * X's Explore opens with Trends: the topics people are posting under right now,
 * ranked, each one a link to its own page. Ours had no such list — Explore was
 * people only, and the feed's topic chips were a filter rather than a ranking —
 * so there was no way to see WHERE the 24-hour window's activity had gone.
 *
 * There is no `trending_topics` RPC in this schema, and inventing a number
 * ("1.2K posts") would be a lie the server cannot back. So the ranking is
 * computed from rows the app has genuinely fetched: one `trending` page of the
 * live feed, counted by topic. The rail says what it counted, so nobody reads it
 * as a global total.
 *
 * Pure: no supabase, so the counting is unit-tested and the ordering is
 * deterministic (a tie must not shuffle between renders).
 */

/**
 * The topic vocabulary is PASSED IN rather than imported. `FEED_TOPICS` lives in
 * `lib/feed.ts`, which imports supabase and therefore cannot load in a plain
 * Node test; taking the list as an argument keeps this module pure and keeps one
 * definition of the topics in the app (see `lib/feed.ts`).
 */
export type TopicMeta = { key: string; label: string; emoji: string };

export type TrendingTopic = {
  key: string;
  label: string;
  emoji: string;
  /** How many of the counted rows carried this topic. Always a real count. */
  count: number;
};

/**
 * Ranks the topics present in `rows`, highest count first.
 *
 * Rows with no topic (or a topic this build does not know) are skipped rather
 * than bucketed into an "other" pile: the rail is a list of places to go, and
 * "other" is not one. Ties break on the caller's topic order, so the same rows
 * always produce the same rail.
 */
export function rankTopics(
  rows: readonly { topic?: string | null }[],
  topics: readonly TopicMeta[],
  limit = 5
): TrendingTopic[] {
  if (limit <= 0 || topics.length === 0) return [];

  const vocabulary = new Map(topics.map((topic, index) => [topic.key, { topic, index }]));

  const counts = new Map<string, number>();
  for (const row of rows) {
    const key = row?.topic;
    if (typeof key !== "string" || !key) continue;
    if (!vocabulary.has(key)) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  return [...counts.entries()]
    .map(([key, count]) => {
      const entry = vocabulary.get(key)!;
      return { key, label: entry.topic.label, emoji: entry.topic.emoji, count, order: entry.index };
    })
    .sort((left, right) => {
      if (right.count !== left.count) return right.count - left.count;
      return left.order - right.order;
    })
    .map(({ order: _order, ...topic }) => topic)
    .slice(0, limit);
}

/**
 * What the rail's counting line says. It names the window and the sample, so a
 * count over one page is never read as the whole app's total.
 */
export function trendsCaption(sampleSize: number): string {
  if (sampleSize <= 0) return "No whispers in the last 24 hours yet.";
  return `Counted across ${sampleSize} of the loudest whispers from the last 24 hours.`;
}
