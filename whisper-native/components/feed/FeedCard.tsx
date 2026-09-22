import { Ionicons } from "@expo/vector-icons";
import React from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { BlurView } from "expo-blur";
import { BLUR_METHOD } from "@/lib/blur";
import { LinearGradient } from "expo-linear-gradient";

import { Avatar } from "../Avatar";
import { Poll } from "./Poll";
import { PhotoWhisper } from "./PhotoWhisper";
import type { FeedImageState } from "@/lib/feedState";
import { formatCount, timeAgo } from "@/lib/format";
import { isCreatorPost, topicMeta } from "@/lib/feed";
import type { FeedPost } from "@/lib/types";
import { useAnonName } from "@/lib/identity";
import { vibrate } from "@/lib/haptics";
import { COLORS, FILLS, GLASS, RADIUS, useStyles, GRADIENT_COLORS, SPRINGS } from "@/lib/theme";

/**
 * WHISPER NATIVE 3.0 — Feed Card Premium Rebuild
 * Frosted glass card with premium layout.
 */

export function FeedCard({
  post,
  myId,
  liked,
  likeCount,
  replyCount,
  reposted,
  repostCount,
  quotedPost,
  onQuote,
  onToggleRepost,
  imageState,
  openImageUri,
  onToggleLike,
  onOpenThread,
  onOpenThreadScreen,
  onOpenAuthor,
  onOpenAnalytics,
  onOpenQuote,
  onOpenMenu,
  onTip,
  onShare,
  saved = null,
  onToggleSave,
  onVote,
  pollCounts,
  pollChoice,
  pollPending,
  enteringIndex,
  onOpenGallery,
  readOnlyActions = false,
  highlight = false,
  isRoot = false,
}: any) {
  const styles = useStyles(makeStyles);
  const name = useAnonName(post.author_id);
  const quotedName = useAnonName(quotedPost?.author_id);
  const official = isCreatorPost(post);
  const isMine = post.author_id === myId;
  const topic = topicMeta(post.topic);

  const scale = useSharedValue(1);
  const heartScale = useSharedValue(1);
  const viewCount = post.view_count ?? 0;

  React.useEffect(() => {
    if (liked) {
      heartScale.value = withSequence(withTiming(1.4, { duration: 100 }), withSpring(1, SPRINGS.bouncy));
    }
  }, [liked]);

  const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const heartStyle = useAnimatedStyle(() => ({ transform: [{ scale: heartScale.value }] }));

  return (
    <Animated.View entering={enteringIndex !== undefined ? FadeInDown.delay(enteringIndex * 50).springify() : undefined} style={[styles.container, animatedStyle]}>
      {/* X's context line: a post that reached the feed through your repost says
          so above the card; the card below still shows the actual author. */}
      {isRoot && reposted ? (
        <View style={styles.repostContext}>
          <Ionicons name="repeat-outline" size={13} color={COLORS.cyan} />
          <Text style={styles.repostContextText}>You reposted</Text>
        </View>
      ) : null}
      <BlurView intensity={70} tint={GLASS.tint} experimentalBlurMethod={BLUR_METHOD} style={[styles.card, highlight && styles.highlighted]}>
        <View style={styles.cardOverlay} />

        <View style={styles.head}>
          {onOpenAuthor || onOpenThreadScreen ? (
            <Pressable onPress={onOpenAuthor ?? onOpenThreadScreen} style={styles.avatarPress} accessibilityRole="button" accessibilityLabel="Open author profile">
              <Avatar authorId={post.author_id} size={44} official={official} />
            </Pressable>
          ) : (
            <View style={styles.avatarPress}>
              <Avatar authorId={post.author_id} size={44} official={official} />
            </View>
          )}
          <View style={styles.headText}>
            <View style={styles.nameRow}>
              <Text style={styles.name}>{official ? "Whisper" : name}</Text>
              {official && (
                <View style={styles.official}>
                  <Ionicons name="checkmark" size={10} color={COLORS.contrast} />
                  <Text style={styles.officialText}>Official</Text>
                </View>
              )}
              <View style={styles.dot} />
              <Text style={styles.time}>{timeAgo(post.created_at)}</Text>
            </View>
            <View style={styles.metaRow}>
              {topic && <View style={styles.topicChip}><Text style={styles.topicText}>{topic.label}</Text></View>}
            </View>
          </View>
          {!readOnlyActions && onOpenMenu ? (
            <Pressable onPress={onOpenMenu} style={styles.menuBtn} hitSlop={12} accessibilityRole="button" accessibilityLabel="Post options">
              <Ionicons name="ellipsis-horizontal" size={20} color={COLORS.muted} />
            </Pressable>
          ) : null}
        </View>

        <Text style={styles.body}>{post.body}</Text>

        {quotedPost && (
          <Pressable
            onPress={onOpenQuote ?? onOpenThreadScreen}
            disabled={!onOpenQuote && !onOpenThreadScreen}
            accessibilityRole="button"
            accessibilityLabel="Open quoted whisper"
            style={styles.quoteCard}
          >
            <View style={styles.quoteHead}>
              <Ionicons name="repeat-outline" size={13} color={COLORS.cyan} />
              <Text style={styles.quoteAuthor} numberOfLines={1}>
                {isCreatorPost(quotedPost) ? "Whisper" : quotedName}
              </Text>
              <Text style={styles.quoteTime}>{timeAgo(quotedPost.created_at)}</Text>
            </View>
            <Text style={styles.quoteBody} numberOfLines={4}>{quotedPost.body}</Text>
          </Pressable>
        )}

        {post.has_image && (
          <PhotoWhisper
            preview={post.image_preview ?? null}
            state={imageState}
            isAuthor={isMine}
            openUri={openImageUri}
            onOpen={onOpenGallery}
          />
        )}

        {Array.isArray(post.poll_options) && post.poll_options.length >= 2 && onVote && (
          <Poll
            options={post.poll_options}
            counts={pollCounts ?? post.poll_counts ?? []}
            choice={pollChoice ?? post.viewer_vote ?? null}
            pending={Boolean(pollPending)}
            onVote={onVote}
          />
        )}

        {!readOnlyActions && (
          <View style={styles.actions}>
            {onOpenThread ? (
              <ActionButton
                icon="chatbubble-outline"
                label={replyCount > 0 ? formatCount(replyCount) : undefined}
                accessibilityLabel="Open replies"
                onPress={onOpenThread}
              />
            ) : null}
            {onToggleRepost ? (
              <Pressable onPress={onToggleRepost} style={styles.action} accessibilityRole="button" accessibilityLabel={reposted ? "Undo repost" : "Repost"}>
                <Ionicons name="repeat-outline" size={18} color={reposted ? COLORS.cyan : COLORS.muted} />
                {repostCount > 0 && <Text style={[styles.actionLabel, reposted && { color: COLORS.cyan }]}>{formatCount(repostCount)}</Text>}
              </Pressable>
            ) : null}
            {onToggleLike ? (
              <Pressable onPress={onToggleLike} style={styles.action} accessibilityRole="button" accessibilityLabel={liked ? "Remove like" : "Like"}>
                <Animated.View style={heartStyle}><Ionicons name={liked ? "heart" : "heart-outline"} size={18} color={liked ? COLORS.danger : COLORS.muted} /></Animated.View>
                {likeCount > 0 && <Text style={[styles.actionLabel, liked && { color: COLORS.danger }]}>{formatCount(likeCount)}</Text>}
              </Pressable>
            ) : null}
            {(onOpenAnalytics || onOpenThreadScreen) ? (
              <ActionButton
                icon="stats-chart-outline"
                label={viewCount > 0 ? formatCount(viewCount) : undefined}
                accessibilityLabel="View post analytics"
                onPress={onOpenAnalytics ? () => onOpenAnalytics(post) : onOpenThreadScreen}
              />
            ) : null}
            {saved !== null && onToggleSave ? (
              <Pressable onPress={onToggleSave} style={styles.action} accessibilityRole="button" accessibilityLabel={saved ? "Remove from saved" : "Save post"}>
                <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={17} color={saved ? COLORS.cyan : COLORS.muted} />
              </Pressable>
            ) : null}
            {onShare ? (
              <ActionButton
                icon="share-social-outline"
                accessibilityLabel="Share post"
                onPress={onShare}
              />
            ) : null}
            {onTip ? (
              <Pressable onPress={onTip} style={styles.tipBtn} accessibilityRole="button" accessibilityLabel="Tip author">
                <LinearGradient colors={GRADIENT_COLORS} style={styles.tipGradient}>
                  <Ionicons name="diamond" size={12} color={COLORS.contrast} />
                  <Text style={styles.tipText}>Tip</Text>
                </LinearGradient>
              </Pressable>
            ) : null}
          </View>
        )}
      </BlurView>
    </Animated.View>
  );
}

function ActionButton({
  icon,
  label,
  accessibilityLabel,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label?: string;
  accessibilityLabel: string;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      style={styles.action}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Ionicons name={icon} size={18} color={COLORS.muted} />
      {label && <Text style={styles.actionLabel}>{label}</Text>}
    </Pressable>
  );
}

export function TopicChip({ label, active }: { label: string; active: boolean }) {
  const styles = useStyles(makeStyles);
  return (
    <LinearGradient
      colors={active ? GRADIENT_COLORS : [FILLS[1], FILLS[1]]}
      start={{ x: 0, y: 0 }}
      end={{ x: 1, y: 0 }}
      style={styles.topicChipLarge}
    >
      <Text style={[styles.topicChipText, active && { color: COLORS.contrast }]}>
        {label}
      </Text>
    </LinearGradient>
  );
}

const makeStyles = () => StyleSheet.create({
  container: { marginBottom: 12, paddingHorizontal: 16 },
  card: { borderRadius: 24, overflow: "hidden", borderWidth: 1, borderColor: GLASS.card.border, backgroundColor: GLASS.card.bg },
  cardOverlay: { ...StyleSheet.absoluteFillObject, backgroundColor: FILLS[0] },
  highlighted: { borderColor: COLORS.cyan },
  head: { flexDirection: "row", alignItems: "center", padding: 14, gap: 12 },
  avatarPress: { borderRadius: 22, overflow: "hidden" },
  headText: { flex: 1, gap: 2 },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 6 },
  name: { color: COLORS.text, fontSize: 15, fontWeight: "800" },
  official: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    height: 19,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.cyan,
  },
  officialText: { color: COLORS.contrast, fontSize: 9.5, fontWeight: "900" },
  dot: { width: 3, height: 3, borderRadius: 2, backgroundColor: COLORS.subtle },
  time: { color: COLORS.muted, fontSize: 12, fontWeight: "600" },
  metaRow: { flexDirection: "row", alignItems: "center" },
  topicChip: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: COLORS.cyanSoft },
  topicText: { color: COLORS.cyan, fontSize: 10, fontWeight: "800" },
  menuBtn: { padding: 4 },
  body: { color: COLORS.text, fontSize: 15, lineHeight: 22, paddingHorizontal: 16, paddingBottom: 16 },
  quoteCard: { marginHorizontal: 16, marginBottom: 16, padding: 12, borderRadius: RADIUS.md, borderWidth: 1, borderColor: COLORS.borderStrong, backgroundColor: COLORS.cyanSoft },
  quoteHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  quoteAuthor: { color: COLORS.cyan, fontSize: 12, fontWeight: "800", flexShrink: 1 },
  quoteTime: { color: COLORS.subtle, fontSize: 11, marginLeft: "auto" },
  quoteBody: { color: COLORS.textSoft, fontSize: 13.5, lineHeight: 19 },
  actions: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", padding: 12, borderTopWidth: 1, borderTopColor: COLORS.border },
  repostContext: { flexDirection: "row", alignItems: "center", gap: 5, paddingHorizontal: 16, paddingBottom: 2 },
  repostContextText: { color: COLORS.cyan, fontSize: 12, fontWeight: "700" },
  action: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 8, paddingVertical: 4 },
  actionLabel: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
  tipBtn: { borderRadius: 999, overflow: "hidden" },
  tipGradient: { flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 12, paddingVertical: 6 },
  tipText: { color: COLORS.contrast, fontSize: 12, fontWeight: "900" },
  topicChipLarge: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: RADIUS.pill, overflow: "hidden" },
  topicChipText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
});
