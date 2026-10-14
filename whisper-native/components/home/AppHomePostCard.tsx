import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { useEffect } from "react";
import { Pressable, Share, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { apiBase } from "@/lib/feed";
import { compactCount, timeAgo } from "@/lib/format";
import { topicMeta } from "@/lib/feed";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import type { FeedPost } from "@/lib/types";
import { COLORS, SPRINGS, useStyles } from "@/lib/theme";

/**
 * ONE PUBLIC WHISPER, as the dashboard draws it.
 *
 * Source: `components/dashboard/PublicFeedPreview.tsx` + `.dashboard-feed-card`.
 *
 *   head     38px avatar, bold name, "Anonymous · 18m" under it, and the
 *            topic pill pinned to the right
 *   body     the whisper, with a media note when it carries a photo or a poll
 *   footer   like (pink when it is yours), comments, views pushed right-ish,
 *            and a Share button
 *
 * The native Public Feed has its own, heavier row (`components/feed/FeedCard`)
 * with reposts, saves, polls and photos — a *destination* row. This is the
 * preview card the home shows, and it stays flat: no blur, no shadow.
 */
export function AppHomePostCard({
  post,
  liked,
  likeCount,
  replyCount,
  highlight = false,
  onToggleLike,
  onOpen,
  onShare,
}: {
  post: FeedPost;
  liked: boolean;
  likeCount: number;
  replyCount: number;
  highlight?: boolean;
  onToggleLike: () => void;
  onOpen: () => void;
  onShare?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const anonName = useAnonName(post.author_id);
  const name = post.is_anonymous === false
    ? post.author_display_name?.trim() || post.author_username || anonName
    : anonName;
  const views = post.view_count ?? 0;
  /* The web card's top-right pill. The demo data hard-codes an "ADVICE" flag; a
     real row carries the topic, so the pill is the topic's own label. */
  const topic = topicMeta(post.topic);
  /* A non-anonymous row is signed — the web only ever prints "Anonymous"
     because every row in its preview is anonymous. */
  const meta = post.is_anonymous === false ? timeAgo(post.created_at) : `Anonymous · ${timeAgo(post.created_at)}`;
  const hasPoll = Boolean(post.poll_options?.length);

  const heartScale = useSharedValue(1);
  useEffect(() => {
    if (liked) heartScale.value = withSequence(withTiming(1.4, { duration: 100 }), withSpring(1, SPRINGS.bouncy));
  }, [heartScale, liked]);
  const heartStyle = useAnimatedStyle(() => ({ transform: [{ scale: heartScale.value }] }));

  const sharePost = () => {
    if (onShare) {
      onShare();
      return;
    }
    vibrate("tap");
    const url = `${apiBase()}/post/${encodeURIComponent(post.id)}`;
    void Share.share({ message: url, url, title: "Anonymous whisper" }).catch(() => {});
  };

  /* Glass wraps the card; the Pressable inside carries the press, the padding
     and the accessibility role. Text sits on the subtle tier, so contrast does
     not depend on the blur alone (see components/glass/FrostPanel). */
  return (
    <FrostPanel variant="subtle" style={[styles.glassCard, highlight && styles.highlighted]}>
    <Pressable
      onPress={onOpen}
      accessibilityRole="button"
      accessibilityLabel={`Open whisper by ${name}`}
      style={({ pressed }) => [styles.card, pressed && styles.pressed]}
    >
      <View style={styles.head}>
        <Avatar authorId={post.author_id} size={38} ring={false} imageUrl={post.is_anonymous === false ? post.author_avatar_url : null} />
        <View style={styles.who}>
          <Text style={styles.user} numberOfLines={1}>{name}</Text>
          <Text style={styles.meta} numberOfLines={1}>{meta}</Text>
        </View>
        {topic ? (
          <View style={styles.topic}>
            <Text style={styles.topicText}>{topic.emoji} {topic.label}</Text>
          </View>
        ) : null}
      </View>

      <Text style={styles.body}>{post.body}</Text>

      {post.has_image || hasPoll ? (
        <View style={styles.mediaNote}>
          <Ionicons
            name={post.has_image ? "image-outline" : "stats-chart-outline"}
            size={14}
            color={COLORS.muted}
          />
          <Text style={styles.mediaNoteText}>{post.has_image ? "Anonymous photo" : "Community poll"}</Text>
        </View>
      ) : null}

      <View style={styles.actions}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={liked ? "Unlike this whisper" : "Like this whisper"}
          accessibilityState={{ selected: liked }}
          onPress={(event) => {
            event.stopPropagation();
            onToggleLike();
          }}
          hitSlop={6}
          style={styles.action}
        >
          <Animated.View style={heartStyle}>
            <Ionicons name={liked ? "heart" : "heart-outline"} size={16} color={liked ? COLORS.pink : COLORS.muted} />
          </Animated.View>
          <Text style={[styles.actionText, liked && styles.actionTextLiked]}>{compactCount(likeCount)}</Text>
        </Pressable>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="View comments"
          onPress={(event) => {
            event.stopPropagation();
            onOpen();
          }}
          hitSlop={6}
          style={styles.action}
        >
          <Ionicons name="chatbubble-outline" size={16} color={COLORS.muted} />
          <Text style={styles.actionText}>{compactCount(replyCount)}</Text>
        </Pressable>

        <View style={styles.views}>
          <Ionicons name="stats-chart-outline" size={16} color={COLORS.muted} />
          <Text style={styles.viewsText}>{compactCount(views)}</Text>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share this whisper"
          onPress={(event) => {
            event.stopPropagation();
            sharePost();
          }}
          hitSlop={6}
          style={styles.action}
        >
          <Ionicons name="share-social-outline" size={16} color={COLORS.muted} />
          <Text style={styles.actionText}>Share</Text>
        </Pressable>
      </View>
    </Pressable>
    </FrostPanel>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    glassCard: { borderRadius: 16 },
    card: {
      padding: 14,
    },
    highlighted: { borderColor: "#a855f7" },
    pressed: { opacity: 0.9 },
    head: { flexDirection: "row", alignItems: "center", gap: 10 },
    who: { flex: 1, minWidth: 0 },
    user: { fontSize: 13.5, fontWeight: "800", color: COLORS.text },
    meta: { marginTop: 2, fontSize: 11, fontWeight: "400", color: COLORS.muted },
    topic: {
      flexShrink: 0,
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: "rgba(124, 58, 237, 0.16)",
      borderWidth: 1,
      borderColor: "rgba(124, 58, 237, 0.4)",
    },
    topicText: { color: COLORS.violet, fontSize: 10, fontWeight: "700" },
    body: { marginTop: 10, fontSize: 13.5, fontWeight: "400", lineHeight: 20, color: COLORS.text },
    mediaNote: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 },
    mediaNoteText: { color: COLORS.muted, fontSize: 11.5, fontWeight: "600" },
    actions: { flexDirection: "row", alignItems: "center", gap: 14, marginTop: 12 },
    action: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 3 },
    actionText: { fontSize: 13, fontWeight: "600", color: COLORS.muted },
    actionTextLiked: { color: COLORS.pink },
    views: { flexDirection: "row", alignItems: "center", gap: 5, marginLeft: "auto" },
    viewsText: { fontSize: 13, fontWeight: "600", color: COLORS.muted },
  });
