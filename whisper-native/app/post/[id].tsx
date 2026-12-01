import { Redirect, router, useLocalSearchParams } from "expo-router";
import { StyleSheet, Text, View } from "react-native";

import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { isRouteId } from "@/lib/notificationActionCore";

/**
 * `https://whi-sper.me/post/<id>` INSIDE THE APP.
 *
 * A shared public post is the one website surface that has a native equivalent:
 * `app/whisper-detail.tsx` already renders a single post (it is what a
 * notification tap opens). So the link is claimed as an Android App Link and an
 * iOS Universal Link, and this route forwards to that screen.
 *
 * WHY A REDIRECT INSTEAD OF RENDERING THE POST HERE
 *
 * `whisper-detail` owns the feed queries, the offline cache, the like/reply
 * state and the share sheet. Rendering a second copy of a post screen would
 * duplicate all of it and drift. This route exists so the URL has a home in the
 * router; the post itself is shown by the screen that already does it well.
 *
 * THE FALLBACK IS NOT DEAD CODE
 *
 * `whisper://post/<id>` is not claimed, but a stale link can still arrive, and a
 * hand-edited URL can carry a malformed id. Showing "that link is incomplete"
 * with a way back to the feed is better than a blank screen or a query for a
 * row that cannot exist. Users without the app never reach this file at all —
 * they get `app/post/[id]/page.tsx` on the website, which is the intended
 * browser experience.
 */
export default function SharedPostLinkRoute() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const postId = typeof id === "string" ? id : null;

  if (postId && isRouteId(postId)) {
    return <Redirect href={{ pathname: "/whisper-detail", params: { postId } }} />;
  }

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>That post link is incomplete</Text>
      <Text style={styles.body}>
        The link did not include a post. Open the public feed to find it.
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={() => router.replace("/public-feed")}
        style={styles.button}
      >
        <Text style={styles.buttonText}>Open the public feed</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    padding: 24,
    justifyContent: "center",
    backgroundColor: "#111124",
  },
  title: { color: "#ffffff", fontSize: 20, fontWeight: "700" },
  body: { color: "#c5c3d3", marginVertical: 16, lineHeight: 21 },
  button: { paddingVertical: 14 },
  buttonText: { color: "#8cafff", fontWeight: "600" },
});
