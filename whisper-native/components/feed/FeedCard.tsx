import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import React, { useId } from "react";
import { Pressable, StyleSheet, Text as RNText, View, type TextProps } from "react-native";
import Animated, {
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient as SvgLinearGradient, Path, Stop } from "react-native-svg";
import { LinearGradient } from "expo-linear-gradient";

import { Avatar } from "../Avatar";
import { Poll } from "./Poll";
import { PhotoWhisper } from "./PhotoWhisper";
import { HIGHLIGHT_RADIUS, PostHighlight } from "./PostHighlight";
import type { FeedImageState } from "@/lib/feedState";
import { formatCount, timeAgo } from "@/lib/format";
import { isCreatorPost, topicMeta } from "@/lib/feed";
import type { FeedPost } from "@/lib/types";
import { useAnonName } from "@/lib/identity";
import { COLORS, FILLS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, SPRINGS, useStyles } from "@/lib/theme";

/**
 * One public-feed row, copied from the web timeline: a hairline, not a card.
 * The avatar column is fixed; the name, body, whisper link and actions share
 * the column beside it and do not grow with the screen.
 */

const SEAL_PATH =
  "M12 2 A2.419 2.419 0 0 1 15.827 2.761 A2.419 2.419 0 0 1 19.071 4.929 " +
  "A2.419 2.419 0 0 1 21.239 8.173 A2.419 2.419 0 0 1 22 12 " +
  "A2.419 2.419 0 0 1 21.239 15.827 A2.419 2.419 0 0 1 19.071 19.071 " +
  "A2.419 2.419 0 0 1 15.827 21.239 A2.419 2.419 0 0 1 12 22 " +
  "A2.419 2.419 0 0 1 8.173 21.239 A2.419 2.419 0 0 1 4.929 19.071 " +
  "A2.419 2.419 0 0 1 2.761 15.827 A2.419 2.419 0 0 1 2 12 " +
  "A2.419 2.419 0 0 1 2.761 8.173 A2.419 2.419 0 0 1 4.929 4.929 " +
  "A2.419 2.419 0 0 1 8.173 2.761 A2.419 2.419 0 0 1 12 2 Z";

function Text(props: TextProps) {
  return <RNText allowFontScaling={false} maxFontSizeMultiplier={1} {...props} />;
}

function usernameFromWhisperLink(link?: string | null): string | null {
  if (!link) return null;
  const match = link.match(/\/u\/([^/?#]+)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function VerifiedSeal() {
  const gid = `feedSeal${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <View accessibilityRole="image" accessibilityLabel="Verified by Whisper Officials" style={stylesSeal}>
      <Svg width={15} height={15} viewBox="0 0 24 24">
        <Defs>
          <SvgLinearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor="#c084fc" />
            <Stop offset="0.55" stopColor="#8b5cf6" />
            <Stop offset="1" stopColor="#6d28d9" />
          </SvgLinearGradient>
        </Defs>
        <Path d={SEAL_PATH} fill={`url(#${gid})`} />
        <Path
          d="M7.6 12.5 10.7 15.6 16.6 9"
          fill="none"
          stroke="#ffffff"
          strokeWidth={2.6}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

const stylesSeal = { width: 15, height: 15, flexShrink: 0 } as const;

export function FeedCard({
  post,
  myId,
  liked,
  likeCount,
  replyCount,
  reposted,
  repostCount,
  quotedPost,
  onToggleRepost,
  imageState = "locked",
  openImageUri = null,
  onToggleLike,
  onOpenThread,
  onOpenThreadScreen,
  onOpenAuthor,
  onOpenAnalytics,
  onOpenQuote,
  onOpenMenu,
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
}: {
  post: FeedPost;
  myId: string;
  liked: boolean;
  likeCount: number;
  replyCount: number;
  reposted?: boolean;
  repostCount?: number;
  quotedPost?: FeedPost | null;
  onQuote?: () => void;
  onToggleRepost?: () => void;
  imageState?: FeedImageState;
  openImageUri?: string | null;
  onToggleLike?: () => void;
  onOpenThread?: () => void;
  onOpenThreadScreen?: () => void;
  onOpenAuthor?: () => void;
  onOpenAnalytics?: (post: FeedPost) => void;
  onOpenQuote?: () => void;
  onOpenMenu?: () => void;
  onShare?: () => void;
  saved?: boolean | null;
  onToggleSave?: () => void;
  onVote?: (index: number) => void;
  pollCounts?: number[];
  pollChoice?: number | null;
  pollPending?: boolean;
  enteringIndex?: number;
  onOpenGallery?: () => void;
  readOnlyActions?: boolean;
  highlight?: boolean;
  isRoot?: boolean;
  threadOpen?: boolean;
  /** Kept so older callers still type-check. The web row has no Tip control. */
  onTip?: () => void;
}) {
  const styles = useStyles(makeStyles);
  const name = useAnonName(post.author_id);
  const quotedName = useAnonName(quotedPost?.author_id);
  const official = isCreatorPost(post);
  const verified = !official && post.author_verified === true;
  const isMine = post.author_id === myId;
  const topic = topicMeta(post.topic);
  const sendUsername = isRoot && !official ? usernameFromWhisperLink(post.whisper_link) : null;
  const viewCount = post.view_count ?? 0;

  const heartScale = useSharedValue(1);
  React.useEffect(() => {
    if (liked) {
      heartScale.value = withSequence(withTiming(1.4, { duration: 100 }), withSpring(1, SPRINGS.bouncy));
    }
  }, [heartScale, liked]);
  const heartStyle = useAnimatedStyle(() => ({ transform: [{ scale: heartScale.value }] }));

  const openSend = () => {
    if (!sendUsername) return;
    router.push({ pathname: "/u/[username]", params: { username: sendUsername, send: "1" } });
  };

  const avatar = <Avatar authorId={post.author_id} size={isRoot ? 42 : 34} official={official} />;

  return (
    <Animated.View
      entering={enteringIndex !== undefined ? FadeInDown.delay(enteringIndex * 50).springify() : undefined}
      style={[styles.post, !isRoot && styles.replyPost, highlight && styles.highlighted]}
    >
      {highlight ? <PostHighlight /> : null}
      {isRoot && reposted ? (
        <View style={styles.repostContext}>
          <Ionicons name="repeat-outline" size={14} color={COLORS.info} />
          <Text style={styles.repostContextText}>You reposted</Text>
        </View>
      ) : null}

      <View style={styles.row}>
        {onOpenAuthor || onOpenThreadScreen ? (
          <Pressable
            onPress={onOpenAuthor ?? onOpenThreadScreen}
            style={styles.avatarPress}
            accessibilityRole="button"
            accessibilityLabel="Open author profile"
          >
            {avatar}
          </Pressable>
        ) : (
          <View style={styles.avatarPress}>{avatar}</View>
        )}

        <View style={styles.main}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1}>
              {official ? "Whisper" : name}
            </Text>
            {official ? (
              <View style={styles.official}>
                <LinearGradient colors={GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={styles.officialFill} />
                <Ionicons name="checkmark" size={10} color={COLORS.contrast} />
                <Text style={styles.officialText}>Official</Text>
              </View>
            ) : null}
            {verified ? <VerifiedSeal /> : null}
            {post.featured === true ? <Text style={styles.featured}>✦ Featured</Text> : null}
            <Text style={styles.dot}>·</Text>
            <Text style={styles.time}>{timeAgo(post.created_at)}</Text>
            {topic ? (
              <Text style={styles.topic} numberOfLines={1}>
                {topic.emoji} {topic.label}
              </Text>
            ) : null}
            {!readOnlyActions && onOpenMenu ? (
              <Pressable
                onPress={onOpenMenu}
                style={styles.menuBtn}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Post options"
              >
                <Ionicons name="ellipsis-horizontal" size={18} color={COLORS.muted} />
              </Pressable>
            ) : (
              <View style={styles.menuSpacer} />
            )}
          </View>

          <Text style={styles.body}>{post.body}</Text>

          {quotedPost ? (
            <Pressable
              onPress={onOpenQuote ?? onOpenThreadScreen}
              disabled={!onOpenQuote && !onOpenThreadScreen}
              accessibilityRole="button"
              accessibilityLabel="Open quoted whisper"
              style={styles.quoteCard}
            >
              <View style={styles.quoteHead}>
                <Ionicons name="repeat-outline" size={13} color={COLORS.info} />
                <Text style={styles.quoteAuthor} numberOfLines={1}>
                  {isCreatorPost(quotedPost) ? "Whisper" : quotedName}
                </Text>
                <Text style={styles.quoteTime}>{timeAgo(quotedPost.created_at)}</Text>
              </View>
              <Text style={styles.quoteBody} numberOfLines={4}>
                {quotedPost.body}
              </Text>
            </Pressable>
          ) : null}

          {post.has_image ? (
            <PhotoWhisper
              preview={post.image_preview ?? null}
              state={imageState}
              isAuthor={isMine}
              openUri={openImageUri}
              onOpen={onOpenGallery}
            />
          ) : null}

          {Array.isArray(post.poll_options) && post.poll_options.length >= 2 && onVote ? (
            <Poll
              options={post.poll_options}
              counts={pollCounts ?? post.poll_counts ?? []}
              choice={pollChoice ?? post.viewer_vote ?? null}
              pending={Boolean(pollPending)}
              onVote={onVote}
            />
          ) : null}

          {sendUsername ? (
            <Pressable onPress={openSend} accessibilityRole="link" accessibilityLabel="Send me an anonymous Whisper">
              <Text style={styles.cta} numberOfLines={1}>
                Send me an anonymous Whisper
              </Text>
            </Pressable>
          ) : null}

          {!readOnlyActions ? (
            <View style={styles.actions}>
              {onOpenThread ? (
                <ActionButton
                  icon="chatbubble-outline"
                  label={replyCount > 0 ? formatCount(replyCount) : undefined}
                  accessibilityLabel="Open replies"
                  onPress={onOpenThread}
                />
              ) : (
                <View style={styles.action} />
              )}
              {onToggleRepost ? (
                <Pressable
                  onPress={onToggleRepost}
                  style={styles.action}
                  accessibilityRole="button"
                  accessibilityLabel={reposted ? "Undo repost" : "Repost"}
                >
                  <Ionicons name="repeat-outline" size={17} color={reposted ? COLORS.info : COLORS.muted} />
                  {typeof repostCount === "number" && repostCount > 0 ? (
                    <Text style={[styles.actionLabel, reposted && { color: COLORS.info }]}>{formatCount(repostCount)}</Text>
                  ) : null}
                </Pressable>
              ) : (
                <View style={styles.action} />
              )}
              {onToggleLike ? (
                <Pressable
                  onPress={onToggleLike}
                  style={styles.action}
                  accessibilityRole="button"
                  accessibilityLabel={liked ? "Remove like" : "Like"}
                >
                  <Animated.View style={heartStyle}>
                    <Ionicons name={liked ? "heart" : "heart-outline"} size={17} color={liked ? COLORS.violet : COLORS.muted} />
                  </Animated.View>
                  {likeCount > 0 ? (
                    liked ? (
                      <Text style={styles.actionLabel}>{formatCount(likeCount)}</Text>
                    ) : (
                      <Text style={styles.actionLabel}>{formatCount(likeCount)}</Text>
                    )
                  ) : null}
                </Pressable>
              ) : (
                <View style={styles.action} />
              )}
              <ActionButton
                icon="stats-chart-outline"
                label={formatCount(viewCount)}
                accessibilityLabel="View post analytics"
                onPress={onOpenAnalytics ? () => onOpenAnalytics(post) : onOpenThreadScreen}
              />
              {saved !== null && onToggleSave ? (
                <Pressable
                  onPress={onToggleSave}
                  style={styles.action}
                  accessibilityRole="button"
                  accessibilityLabel={saved ? "Remove from saved" : "Save post"}
                >
                  <Ionicons name={saved ? "bookmark" : "bookmark-outline"} size={16} color={saved ? COLORS.purple : COLORS.muted} />
                </Pressable>
              ) : null}
              {onShare ? (
                <ActionButton icon="share-social-outline" accessibilityLabel="Share post" onPress={onShare} />
              ) : null}
            </View>
          ) : null}
        </View>
      </View>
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
  onPress?: () => void;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={styles.action}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <Ionicons name={icon} size={17} color={COLORS.muted} />
      {label ? <Text style={styles.actionLabel}>{label}</Text> : null}
    </Pressable>
  );
}

export function TopicChip({ label, active }: { label: string; active: boolean }) {
  const styles = useStyles(makeStyles);
  return (
    <LinearGradient
      colors={active ? GRADIENT_COLORS : [FILLS[1], FILLS[1]]}
      start={GRADIENT_START}
      end={GRADIENT_END}
      style={styles.topicChipLarge}
    >
      <Text style={[styles.topicChipText, active && { color: COLORS.contrast }]}>{label}</Text>
    </LinearGradient>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    post: {
      paddingTop: 14,
      paddingBottom: 10,
      paddingHorizontal: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: COLORS.border,
      backgroundColor: "transparent",
    },
    replyPost: { paddingTop: 10, paddingBottom: 8 },
    // `.feed-post.is-highlighted` rounds the row while the mark is on it.
    highlighted: { borderRadius: HIGHLIGHT_RADIUS },
    repostContext: {
      flexDirection: "row",
      alignItems: "center",
      gap: 6,
      height: 18,
      marginBottom: 6,
      marginLeft: 2,
    },
    repostContextText: { color: COLORS.muted, fontSize: 12.5, fontWeight: "800" },
    row: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
    avatarPress: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
    main: { flex: 1, minWidth: 0 },
    nameRow: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 22 },
    name: { color: COLORS.text, fontSize: 15, fontWeight: "800", flexShrink: 1 },
    official: {
      flexDirection: "row",
      alignItems: "center",
      gap: 3,
      paddingHorizontal: 6,
      height: 18,
      borderRadius: RADIUS.pill,
      flexShrink: 0,
      overflow: "hidden",
    },
    // `.official-badge`: the brand ramp as the pill's fill, white label.
    officialFill: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: RADIUS.pill,
    },
    officialText: { color: COLORS.contrast, fontSize: 9.5, fontWeight: "900" },
    featured: { color: COLORS.purple, fontSize: 11, fontWeight: "800", flexShrink: 0 },
    dot: { color: COLORS.muted, fontSize: 13, fontWeight: "700", flexShrink: 0 },
    time: { color: COLORS.muted, fontSize: 13, fontWeight: "500", flexShrink: 0 },
    topic: { color: COLORS.muted, fontSize: 12, fontWeight: "700", flexShrink: 1 },
    menuBtn: {
      marginLeft: "auto",
      width: 28,
      height: 28,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    menuSpacer: { marginLeft: "auto", width: 28, height: 28, flexShrink: 0 },
    body: { color: COLORS.text, fontSize: 15.5, lineHeight: 22, marginTop: 2 },
    cta: { color: COLORS.purple, fontSize: 13, fontWeight: "800", marginTop: 10 },
    quoteCard: {
      marginTop: 10,
      padding: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: FILLS[1],
    },
    quoteHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
    quoteAuthor: { color: COLORS.info, fontSize: 12, fontWeight: "800", flexShrink: 1 },
    quoteTime: { color: COLORS.subtle, fontSize: 11, marginLeft: "auto" },
    quoteBody: { color: COLORS.textSoft, fontSize: 13.5, lineHeight: 19 },
    actions: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "space-between",
      height: 36,
      marginTop: 4,
      marginHorizontal: -6,
    },
    action: {
      flexDirection: "row",
      alignItems: "center",
      justifyContent: "center",
      gap: 4,
      height: 36,
      minWidth: 36,
      paddingHorizontal: 4,
    },
    actionLabel: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
    topicChipLarge: { paddingHorizontal: 12, height: 32, borderRadius: RADIUS.pill, overflow: "hidden", alignItems: "center", justifyContent: "center" },
    topicChipText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
  });
