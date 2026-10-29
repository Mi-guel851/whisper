import type { FeedPost } from "./types";

/** A bad cached/server row must not take an entire feed or profile down.
 * Keep the original, valid rows unchanged; do not invent text or identities. */
export function renderableFeedRows<T extends FeedPost>(value: T[]): T[];
export function renderableFeedRows(value: unknown): FeedPost[];
export function renderableFeedRows(value: unknown): FeedPost[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is FeedPost => {
    if (!entry || typeof entry !== "object") return false;
    const row = entry as Partial<FeedPost>;
    return typeof row.id === "string" && row.id.length > 0
      && typeof row.author_id === "string" && row.author_id.length > 0
      && typeof row.body === "string"
      && typeof row.created_at === "string" && row.created_at.length > 0;
  });
}
