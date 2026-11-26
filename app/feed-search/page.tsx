import PublicFeedPage from "@/app/public-feed/FeedClient";

/** Dedicated search destination. Shares the feed's server-backed result rows,
 * actions and safety gates but opens the search field immediately. */
export default function FeedSearchPage() {
  return <PublicFeedPage searchPage />;
}
