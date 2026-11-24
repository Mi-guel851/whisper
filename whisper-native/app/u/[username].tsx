import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Linking, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { apiBase } from "@/lib/feed";
/** Shared links compose exclusively on the website, never inside a native profile. */
export default function SharedWhisperLinkRoute() {
  const { username } = useLocalSearchParams<{ username?: string }>();
  const [failed, setFailed] = useState(false);
  const url = typeof username === "string" ? `${apiBase()}/u/${encodeURIComponent(username)}` : null;
  useEffect(() => { if (url) void Linking.openURL(url).catch(() => setFailed(true)); }, [url]);
  return <View style={{ flex: 1, padding: 24, justifyContent: "center", backgroundColor: "#111124" }}>
    <Text style={{ color: "white", fontSize: 20 }}>Open the anonymous message link</Text>
    <Text style={{ color: "#c5c3d3", marginVertical: 16 }}>Anonymous messages and images are sent on the website.</Text>
    {url ? <Pressable accessibilityRole="link" onPress={() => { void Linking.openURL(url).catch(() => setFailed(true)); }}><Text style={{ color: "#8cafff", paddingVertical: 16 }}>Open in browser</Text></Pressable> : null}
    {failed ? <Text style={{ color: "#ffb2ba" }}>Could not open your browser. Try again using the button above.</Text> : null}
  </View>;
}
