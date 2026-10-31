import { Stack } from "expo-router";
import { PUBLIC_FEED_TRANSITION } from "@/lib/transitions";

import PublicFeedScreen from "@/screens/feed/PublicFeedScreen";

/**
 * The Public Feed.
 *
 * This used to be a `<Redirect href="/(tabs)/feed" />`, which was correct while
 * the Home tab *was* the public feed. Now that Home is the dashboard-equivalent
 * (see `app/(tabs)/feed.tsx`), this route is the real surface — and the feed
 * implementation simply moved here wholesale from `app/(tabs)/feed.tsx` to
 * `screens/feed/PublicFeedScreen.tsx`, the same shared-screen pattern the
 * Profile tab already uses for `/u`.
 *
 * It is presented as an ordinary pushed screen with a back gesture, because
 * that is what it is: something you visit from Home and come back from.
 */
export default function PublicFeedRoute() {
  return (
    <>
      <Stack.Screen options={PUBLIC_FEED_TRANSITION} />
      <PublicFeedScreen showBack />
    </>
  );
}

