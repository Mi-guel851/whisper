import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import React, { useEffect } from "react";
import { Pressable, Share, StyleSheet, Text, View } from "react-native";
import Animated, { useAnimatedStyle, useSharedValue, withSequence, withSpring, withTiming } from "react-native-reanimated";

import { Avatar } from "@/components/Avatar";
import { FrostPanel } from "@/components/glass/FrostPanel";
import { OfficialBadge } from "@/components/OfficialBadge";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { apiBase, isCreatorPost, topicMeta } from "@/lib/feed";
import { compactCount, timeAgo } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { COLORS, SPRINGS, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

/**
 * ONE PUBLIC WHISPER, as the redesigned home draws it.
 *
 *   head     40px avatar inside a purple-tinted ring, bold name with the
 *            verified / official seal when the row carries one, and under it
 *            "2h ago · 🌐" — the timestamp plus the globe that says public
 *   body     the whisper, with the media note when it carries a photo or poll
 *   footer   like (pink when it is yours) · comments · reposts, and the share
 *            icon pushed to the right edge
 *
 * Same surface as before (FrostPanel subtle, 16px radius, one hairline) — the
 * row keeps the app's card tokens and only the anatomy moves to match the new
 * home. Tapping the card still opens the thread; every icon in the footer is
 * its own ≥44px target so the row tap never swallows a like.
 */
export function AppHomePostCard({
  post,
  liked,
  likeCount,
  replyCount,
  reposted = false,
  repostCount = 0,
  highlight = false,
  onToggleLike,
  onToggleRepost,
  onOpen,
  onShare,
}: {
  post: FeedPost;
  liked: boolean;
  likeCount: number;
  replyCount: number;
  reposted?: boolean;
  repostCount?: number;
  highlight?: boolean;
  onToggleLike: () => void;
  onToggleRepost?: () => void;
  onOpen: () => void;
  onShare?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const anonName = useAnonName(post.author_id);
  const official = isCreatorPost(post);
  const name = official
    ? "Whisper"
    : post.is_anonymous === false
      ? post.author_username || anonName
      : anonName;
  /* The globe under the name is the visibility mark: every row on this list is
     a public whisper, and the icon says so without a word. */
  const hasPoll = Boolean(post.poll_options?.length);
  const topic = topicMeta(post.topic);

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

  return (
    <FrostPanel variant="subtle" style={[styles.glassCard, highlight && styles.highlighted]}>
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`Open whisper by ${name}`}
        style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      >
        <View style={styles.head}>
          <Avatar
            authorId={post.author_id}
            size={40}
            ring
            imageUrl={post.is_anonymous === false ? post.author_avatar_url : null}
          />
          <View style={styles.who}>
            <View style={styles.nameRow}>
              <Text style={styles.user} numberOfLines={1}>
                {name}
              </Text>
              {official ? <OfficialBadge /> : post.author_verified ? <VerifiedBadge size={14} /> : null}
            </View>
            <View style={styles.metaRow}>
              <Text style={styles.meta} numberOfLines={1}>
                {timeAgo(post.created_at)}
              </Text>
              <Ionicons name="globe" size={12} color={COLORS.info} />
            </View>
          </View>
          {topic ? (
            <View style={styles.topic}>
              <Text style={styles.topicText}>
                {topic.emoji} {topic.label}
              </Text>
            </View>
          ) : null}
        </View>

        <Text style={styles.body}>{post.body}</Text>

        {post.has_image || hasPoll ? (
          <View style={styles.mediaNote}>
            <Ionicons name={post.has_image ? "image-outline" : "stats-chart-outline"} size={14} color={COLORS.muted} />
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
            hitSlop={8}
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
            hitSlop={8}
            style={styles.action}
          >
            <Ionicons name="chatbubble-outline" size={16} color={COLORS.muted} />
            <Text style={styles.actionText}>{compactCount(replyCount)}</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={reposted ? "Undo repost" : "Repost this whisper"}
            accessibilityState={{ selected: reposted }}
            onPress={(event) => {
              event.stopPropagation();
              if (onToggleRepost) onToggleRepost();
            }}
            hitSlop={8}
            style={[styles.action, !onToggleRepost && styles.actionInert]}
          >
            <Ionicons name="repeat" size={16} color={reposted ? COLORS.success : COLORS.muted} />
            <Text style={[styles.actionText, reposted && styles.actionTextReposted]}>{compactCount(repostCount)}</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share this whisper"
            onPress={(event) => {
              event.stopPropagation();
              sharePost();
            }}
            hitSlop={8}
            style={styles.share}
          >
            <Ionicons name="share-social-outline" size={17} color={COLORS.muted} />
          </Pressable>
        </View>
      </Pressable>
    </FrostPanel>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    glassCard: { borderRadius: 16 },
    card: { padding: 14 },
    highlighted: { borderColor: "#a855f7" },
    pressed: { opacity: 0.9 },
    head: { flexDirection: "row", alignItems: "center", gap: 10 },
    who: { flex: 1, minWidth: 0 },
    nameRow: { flexDirection: "row", alignItems: "center", gap: 5 },
    user: { flexShrink: 1, fontSize: 14, fontWeight: "800", color: COLORS.text },
    metaRow: { marginTop: 2, flexDirection: "row", alignItems: "center", gap: 5 },
    meta: { fontSize: 11, fontWeight: "500", color: COLORS.muted },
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
    actions: { flexDirection: "row", alignItems: "center", gap: 16, marginTop: 12 },
    action: { flexDirection: "row", alignItems: "center", gap: 5, paddingVertical: 3, minHeight: 28 },
    actionInert: { opacity: 0.9 },
    actionText: { fontSize: 13, fontWeight: "600", color: COLORS.muted },
    actionTextLiked: { color: COLORS.pink },
    actionTextReposted: { color: COLORS.success },
    share: { marginLeft: "auto", alignItems: "center", justifyContent: "center", width: 44, height: 28 },
  });
