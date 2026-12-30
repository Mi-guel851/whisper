import { fetchFeedPage, type FeedSort } from "./feed";
import type { FeedPost } from "./types";

/**
 * THE DASHBOARD PREVIEW'S ONE READ PATH.
 *
 * The Home tab and the background route prefetch both read the preview under
 * the same envelope: the same cache key, the same query, the same six-root
 * cap (the web's `DASHBOARD_POST_COUNT`). Extracting it here is what makes a
 * global warm possible without the screen and the prefetch ever drifting
 * apart — whichever runs first writes the cache the other hydrates from.
 */
export const HOME_PREVIEW_COUNT = 6;

/**
 * How old a persisted preview may be and still paint. The preview always
 * revalidates on open (cache-first paint + network refresh), but it had no
 * max age at all: a phone reopened after a month painted month-old rows —
 * most long expired — as the current feed until the refresh landed, and
 * served them as the fallback if it failed. A day bounds that while keeping
 * the warm-launch paint for any realistic return visit.
 */
export const HOME_PREVIEW_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function homePreviewKey(userId: string, sort: FeedSort): string {
  return `home-preview:${userId}:${sort}`;
}

export async function loadHomePreview(sort: FeedSort): Promise<FeedPost[]> {
  const page = await fetchFeedPage({ sort, topic: null, search: "" }, 0, HOME_PREVIEW_COUNT * 2);
  return page.rows.filter((row) => !row.parent_post_id).slice(0, HOME_PREVIEW_COUNT);
}
