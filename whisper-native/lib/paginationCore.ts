/**
 * When to fetch the next page before the reader reaches the end.
 *
 * `onEndReached` alone is a distance-from-the-end signal: it fires late on
 * a fast fling (the request starts when the footer is already close) and
 * can be missed entirely when a deduped page adds no height. Viewability
 * is the complementary signal — once the reader has seen ~70% of the
 * loaded rows, the next page should already be on its way, so reaching
 * the bottom is a paint, not a wait. The caller's single-flight guard and
 * hasMore flag decide whether a fetch actually happens; this only decides
 * whether to ask.
 *
 * Pure and import-free so Node tests can load it directly.
 */
export const PREFETCH_VIEWABLE_FRACTION = 0.7;

export function shouldPrefetchNextPage(
  maxViewableIndex: number,
  totalRows: number,
  fraction: number = PREFETCH_VIEWABLE_FRACTION
): boolean {
  if (!Number.isFinite(maxViewableIndex) || !Number.isFinite(totalRows)) return false;
  if (totalRows <= 0 || maxViewableIndex < 0) return false;
  return (maxViewableIndex + 1) / totalRows >= fraction;
}

/** The deepest viewable row index in a viewability event, or -1. */
export function maxViewableIndex(
  viewableItems: readonly { index?: number | null; isViewable?: boolean }[]
): number {
  let max = -1;
  for (const token of viewableItems) {
    if (token.isViewable === false) continue;
    if (typeof token.index === "number" && token.index > max) max = token.index;
  }
  return max;
}
