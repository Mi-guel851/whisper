/** Feed timestamps disappear after one day; expiry remains a server rule. */
export function showFeedTimestamp(createdAt: string, now = Date.now()): boolean {
  const stamp = Date.parse(createdAt);
  return Number.isFinite(stamp) && now - stamp < 24 * 60 * 60 * 1000;
}

export const FEED_LIFETIME_TIP = "Your post stays in the public feed for 7 days.";
