import { borderlessPopupStyle } from "@/lib/popupChrome";

import { usePostViewCount } from "@/lib/useFeedImpressions";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Sheet } from "@/components/Sheet";
import { formatCount, formatFullCount } from "@/lib/format";
import { COLORS, FILLS, GLASS, RADIUS, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

type FeedAnalyticsSheetProps = {
  post: FeedPost | null;
  likes: number;
  replies: number;
  reposts: number;
  saved: boolean | null;
  onClose: () => void;
};

function postDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })} · ${date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  })}`;
}

/**
 * Per-post engagement, matching the web's compact analytics sheet rather than
 * sending a tap to the account-wide dashboard. The post stays in context while
 * the private save state remains the only save number exposed.
 */
export function FeedAnalyticsSheet({
  post,
  likes,
  replies,
  reposts,
  saved,
  onClose,
}: FeedAnalyticsSheetProps) {
  const styles = useStyles(makeStyles);
  const views = usePostViewCount(post?.id ?? "", post?.view_count ?? 0, Boolean(post));
  const denominator = Math.max(views, 0);
  const rate = denominator > 0 ? ((likes + replies + reposts) / denominator) * 100 : 0;
  const rows = [
    { icon: "eye-outline" as const, label: "Views", value: views },
    { icon: "heart-outline" as const, label: "Likes", value: likes },
    { icon: "chatbubble-outline" as const, label: "Replies", value: replies },
    { icon: "repeat-outline" as const, label: "Reposts", value: reposts },
  ];

  return (
    <Sheet visible={Boolean(post)} onClose={onClose} title="Analytics" scroll>
      {post ? (
        <View style={borderlessPopupStyle(styles.body)}>
          <Text style={styles.excerpt} numberOfLines={2}>{post.body.slice(0, 160)}</Text>
          <Text style={styles.date}>{postDate(post.created_at)}</Text>

          <View style={borderlessPopupStyle(styles.metricList)} accessibilityLabel="Engagement totals">
            {rows.map((row, index) => (
              <View key={row.label} style={borderlessPopupStyle([styles.metricRow, index > 0 && styles.metricDivider])}>
                <View style={borderlessPopupStyle(styles.metricIcon)}>
                  <Ionicons name={row.icon} size={14} color={COLORS.purple} />
                </View>
                <Text style={styles.metricLabel}>{row.label}</Text>
                <Text style={styles.metricValue} accessibilityLabel={`${row.label}: ${formatFullCount(row.value)}`}>{formatCount(row.value)}</Text>
              </View>
            ))}
          </View>

          <View style={borderlessPopupStyle(styles.rateCard)}>
            <View style={borderlessPopupStyle(styles.rateIcon)}>
              <Ionicons name="stats-chart-outline" size={14} color={COLORS.purple} />
            </View>
            <View style={borderlessPopupStyle(styles.rateCopy)}>
              <View style={borderlessPopupStyle(styles.rateHeading)}>
                <Text style={styles.rateValue}>{rate.toFixed(1)}%</Text>
                <Text style={styles.rateLabel}>ENGAGEMENT RATE</Text>
              </View>
              <Text style={styles.rateHint}>Likes, replies and reposts divided by views.</Text>
              <View style={borderlessPopupStyle(styles.rateTrack)} accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.max(0, Math.min(100, rate)) }}>
                <View style={borderlessPopupStyle([styles.rateFill, { width: `${Math.max(0, Math.min(100, rate))}%` }])} />
              </View>
            </View>
          </View>

          {saved !== null ? (
            <View style={borderlessPopupStyle(styles.savedRow)}>
              <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={14} color={COLORS.muted} />
              <Text style={styles.savedText}>{saved ? "Saved by you" : "Not saved by you"}</Text>
            </View>
          ) : null}

          <Pressable
            onPress={onClose}
            style={borderlessPopupStyle(({ pressed }) => [styles.closeButton, pressed && styles.pressed])}
            accessibilityRole="button"
          >
            <Text style={styles.closeText}>Close</Text>
          </Pressable>
        </View>
      ) : null}
    </Sheet>
  );
}

const makeStyles = () => StyleSheet.create({
  body: { paddingTop: 2, paddingBottom: 6 },
  excerpt: { color: COLORS.textSoft, fontSize: 13.5, lineHeight: 20, fontWeight: "500" },
  date: { color: COLORS.muted, fontSize: 11, fontWeight: "600", marginTop: 4, letterSpacing: 0.2 },
  metricList: {
    marginTop: 16,
    overflow: "hidden",
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: FILLS[1],
  },
  metricRow: { minHeight: 42, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 12 },
  metricDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: GLASS.border },
  metricIcon: {
    width: 30,
    height: 30,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.cyanSoft,
  },
  metricLabel: { flex: 1, color: COLORS.text, fontSize: 13.5, fontWeight: "700" },
  metricValue: { color: COLORS.text, fontSize: 13.5, fontWeight: "800", fontVariant: ["tabular-nums"] },
  rateCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: COLORS.cyanSoft,
  },
  rateIcon: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.cyanSoft,
  },
  rateCopy: { flex: 1 },
  rateTrack: { height: 5, marginTop: 9, borderRadius: 3, overflow: "hidden", backgroundColor: GLASS.borderStrong },
  rateFill: { height: "100%", borderRadius: 3, backgroundColor: COLORS.purple },
  rateHeading: { flexDirection: "row", alignItems: "baseline", gap: 8 },
  rateValue: { color: COLORS.text, fontSize: 14, fontWeight: "900", fontVariant: ["tabular-nums"] },
  rateLabel: { color: COLORS.muted, fontSize: 11.5, fontWeight: "800", letterSpacing: 0.7 },
  rateHint: { color: COLORS.muted, fontSize: 11.5, lineHeight: 16, marginTop: 2 },
  savedRow: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 12, paddingHorizontal: 2 },
  savedText: { color: COLORS.muted, fontSize: 12.5, fontWeight: "600" },
  closeButton: {
    height: 44,
    marginTop: 16,
    borderRadius: RADIUS.xl,
    borderWidth: 1,
    borderColor: GLASS.border,
    backgroundColor: GLASS.buttonSecondary.bg,
    alignItems: "center",
    justifyContent: "center",
  },
  closeText: { color: COLORS.text, fontSize: 14, fontWeight: "800" },
  pressed: { opacity: 0.78, transform: [{ scale: 0.99 }] },
});

export default FeedAnalyticsSheet;
