import { router } from "expo-router";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { COLORS, useStyles } from "@/lib/theme";

/**
 * The catch-all route.
 *
 * expo-router shows its own development "Unmatched Route" screen, which in a
 * production build is a dead end: a stale deep link or a link to a removed page
 * leaves the user on an empty window with no way back. This route is the
 * recovery: it explains the situation once and offers the two destinations
 * that always exist.
 */
export default function NotFoundRoute() {
  const styles = useStyles(makeStyles);
  return (
    <View style={styles.root}>
      <Text style={styles.code}>404</Text>
      <Text style={styles.title}>This page isn&apos;t here</Text>
      <Text style={styles.body}>The link may be old, or the whisper it pointed to is gone.</Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open the home feed"
        onPress={() => router.replace("/(tabs)/feed")}
        style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
      >
        <Text style={styles.primaryText}>Go home</Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open the inbox"
        onPress={() => router.replace("/(tabs)/dms")}
        style={({ pressed }) => [styles.secondary, pressed && styles.pressed]}
      >
        <Text style={styles.secondaryText}>Open inbox</Text>
      </Pressable>
    </View>
  );
}

const makeStyles = () => StyleSheet.create({
  root: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    paddingHorizontal: 32,
    /* The theme's own canvas, not a fixed indigo (#0B0917). A dead link is
       still a page of the app, so it reads as black in dark — the same
       reasoning as every other screen. */
    backgroundColor: COLORS.background,
  },
  code: { color: "#51A9EF", fontSize: 13, fontWeight: "900", letterSpacing: 3 },
  title: { color: "#FFFFFF", fontSize: 20, fontWeight: "900", textAlign: "center" },
  body: { color: "rgba(255,255,255,0.62)", fontSize: 13.5, lineHeight: 20, textAlign: "center" },
  primary: {
    marginTop: 10,
    minHeight: 46,
    minWidth: 170,
    paddingHorizontal: 22,
    borderRadius: 16,
    backgroundColor: "#51A9EF",
    alignItems: "center",
    justifyContent: "center",
  },
  primaryText: { color: "#FFFFFF", fontSize: 14.5, fontWeight: "900" },
  secondary: { minHeight: 42, paddingHorizontal: 18, alignItems: "center", justifyContent: "center" },
  secondaryText: { color: "rgba(255,255,255,0.78)", fontSize: 13.5, fontWeight: "700" },
  pressed: { opacity: 0.8 },
});
