import { memo, useMemo, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { aiSourceMeta, aiSourceTitle, type AiSource } from "../../shared/aiContext";
import { COLORS, FILLS, useStyles } from "@/lib/theme";

/** Compact references live outside the answer bubble and expand only on demand. */
export const AiPostSources = memo(function AiPostSources({ sources, onOpen }: { sources: AiSource[]; onOpen: (postId: string) => void }) {
  const [expanded, setExpanded] = useState(false);
  const styles = useStyles(makeStyles);
  const cards = useMemo(() => sources.map(source => ({ source, title: aiSourceTitle(source), meta: aiSourceMeta(source) })), [sources]);
  if (!sources.length) return null;
  return <View style={styles.shelf}>
    {(expanded ? cards : cards.slice(0, 3)).map(({ source, title, meta }) => <Pressable
      key={source.postId}
      accessibilityRole="button"
      accessibilityLabel={`Open post by ${source.author || "Anonymous user"}`}
      onPress={() => onOpen(source.postId)}
      style={({ pressed }) => [styles.card, pressed && { opacity: 0.75 }]}
    >
      <View style={styles.heading}><Text style={styles.author} numberOfLines={1}>{title}</Text><Text style={styles.arrow}>↗</Text></View>
      <Text style={styles.excerpt} numberOfLines={2}>{source.excerpt}</Text>
      {meta ? <Text style={styles.meta} numberOfLines={2}>{meta}</Text> : null}
    </Pressable>)}
    {sources.length > 3 ? <Pressable onPress={() => setExpanded(value => !value)} accessibilityRole="button" accessibilityState={{ expanded }} style={styles.more}>
      <Text style={styles.moreText}>{expanded ? "Show fewer posts" : `Show ${sources.length - 3} more posts`}</Text>
    </Pressable> : null}
  </View>;
});
const makeStyles = () => StyleSheet.create({
  shelf: { width: "94%", gap: 8, marginTop: 10 },
  card: { padding: 11, borderRadius: 14, backgroundColor: FILLS[1], borderWidth: StyleSheet.hairlineWidth, borderColor: COLORS.border, gap: 5 },
  heading: { flexDirection: "row", alignItems: "center", gap: 8 },
  author: { flex: 1, fontSize: 12.5, fontWeight: "800", color: COLORS.text },
  arrow: { color: COLORS.muted, fontSize: 14 },
  excerpt: { color: COLORS.text, fontSize: 12.5, lineHeight: 18 },
  meta: { color: COLORS.muted, fontSize: 10.5, lineHeight: 15 },
  more: { minHeight: 36, justifyContent: "center", paddingHorizontal: 8 },
  moreText: { color: COLORS.purple, fontSize: 12, fontWeight: "700" },
});
