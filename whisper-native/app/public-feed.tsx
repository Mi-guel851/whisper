import { Stack } from "expo-router";
import { Platform } from "react-native";
import { FAST_ANDROID_PUSH_TRANSITION, PUBLIC_FEED_TRANSITION } from "@/lib/transitions";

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
      {/* Android must not inherit the iOS slide: react-native-screens v4
          ignores animationDuration there and the slide costs ~400ms before
          the feed can paint (see lib/transitions.ts). The 150ms native fade
          is the same choice the root stack makes for every other push;
          this route previously overrode it back to the slow slide. */}
      <Stack.Screen options={Platform.OS === "android" ? FAST_ANDROID_PUSH_TRANSITION : PUBLIC_FEED_TRANSITION} />
      <PublicFeedScreen showBack />
    </>
  );
}

