import { PublicPostTranslation } from "./PublicPostTranslation";
import { openAiForPost } from "../../../shared/aiContext";
import { PostActionIcon } from "@/components/feed/PostActionIcon";
import { emojiSafeLineHeight } from "@/lib/emojiFit";
import LinkifiedText from "@/components/LinkifiedText";
import WebsitePreview from "@/components/WebsitePreview";
import { showFeedTimestamp } from "../../../shared/feedPresentation";
import { parsePostBody } from "../../../shared/hashtags";
import { usePostViewCount } from "@/lib/useFeedImpressions";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { router } from "expo-router";
import { FeedRepostMenu } from "./FeedRepostMenu";
import { FeedInteractionsSheet } from "./FeedInteractionsSheet";
import React from "react";
import { StyleSheet, Text as RNText, View, type TextProps } from "react-native";
import { LeanPressable as Pressable } from "@/components/LeanPressable";
import Animated, {
  Easing,
  FadeInDown,
  useReducedMotion,
} from "react-native-reanimated";
import { LikeBurst, LikeBurstLayer, LikeBurstProvider } from "@/components/feed/LikeBurst";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { LinearGradient } from "expo-linear-gradient";

import { Avatar } from "../Avatar";
import { Poll } from "./Poll";
import { PhotoWhisper } from "./PhotoWhisper";
import { isOrdinaryFeedPhoto } from "@/lib/feedCapabilities";
import { publicFeedPhotoUrl } from "@/lib/feed";
import { HIGHLIGHT_RADIUS, PostHighlight } from "./PostHighlight";
import type { FeedImageState } from "@/lib/feedState";
import { formatCount, timeAgo } from "@/lib/format";
import { topicMeta } from "@/lib/feed";
import type { FeedPost } from "@/lib/types";
import { useAnonNames } from "@/lib/identity";
import { COLORS, FILLS, GLASS, GRADIENT_COLORS, GRADIENT_END, GRADIENT_START, RADIUS, useStyles } from "@/lib/theme";
import { TYPE } from "@/lib/typography";
import { measureAndMorph } from "@/lib/morphOverlay";
import { morphTag, postMorphTarget, profileMorphTarget } from "@/lib/sharedMorph";
import { Dimensions } from "react-native";

/**
 * One public-feed row, copied from the web timeline: a hairline, not a card.
 * The avatar column is fixed; the name, body, whisper link and actions share
 * the column beside it and do not grow with the screen.
 */

function Text(props: TextProps) {
  return <RNText allowFontScaling={false} maxFontSizeMultiplier={1} {...props} />;
}



function formatReplyHandle(target: FeedPost | null | undefined, anonFallback: string): string {
  if (!target) return `@${anonFallback}`;
  if (target.is_anonymous === false && target.author_username) {
    return `@${target.author_username.replace(/^@/, "")}`;
  }
  return `@${anonFallback}`;
}

function formatFocalTimestamp(iso?: string | null): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const timePart = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const datePart = date.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });
  return `${timePart} · ${datePart}`;
}

export const FeedCard = React.memo(function FeedCard({
  post,
  myId,
  liked,
  likeCount,
  replyCount,
  reposted,
  repostCount,
  quotedPost,
  onToggleRepost,
  onQuote,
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
  onRetryPost,
  saved = null,
  isFriend = false,
  onToggleSave,
  onVote,
  pollCounts,
  pollChoice,
  pollPending,
  enteringIndex,
  onOpenGallery,
  onDoubleTapLike,
  readOnlyActions = false,
  highlight = false,
  isRoot = false,
  isFocal = false,
  railTop = false,
  railBottom = false,
  parentPost = null,
  rootPost = null,
  onPressParent,
  onPressRoot,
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
  /** Shown only on the author's own in-flight or refused row. */
  onRetryPost?: () => void;
  saved?: boolean | null;
  /** Server-derived relationship for public-feed author metadata. */
  isFriend?: boolean;
  onToggleSave?: () => void;
  onVote?: (index: number) => void;
  pollCounts?: number[];
  pollChoice?: number | null;
  pollPending?: boolean;
  enteringIndex?: number;
  onOpenGallery?: () => void;
  /**
   * Double-tap-to-like on the photo, X's shortcut. Passed straight through to
   * `PhotoWhisper`, which owns the timing and the heart; the card never sees the
   * gesture, so a post without a photo is unaffected.
   */
  onDoubleTapLike?: () => void;
  readOnlyActions?: boolean;
  highlight?: boolean;
  isRoot?: boolean;
  /** X-style focal post presentation on the conversation screen. */
  isFocal?: boolean;
  /** Continuous vertical thread connector entering the avatar from the parent row above. */
  railTop?: boolean;
  /** Continuous vertical thread connector leaving the avatar into the child row below. */
  railBottom?: boolean;
  /** Immediate parent post being answered ("Replying to @Parent"). */
  parentPost?: FeedPost | null;
  /** Thread-origin post ("and @Origin" when replying deeper in a thread). */
  rootPost?: FeedPost | null;
  onPressParent?: () => void;
  onPressRoot?: () => void;
  threadOpen?: boolean;
  /** Kept so older callers still type-check. The web row has no Tip control. */
  onTip?: () => void;
}) {
  const bodySegments = React.useMemo(() => parsePostBody(post.body), [post.body]);
  const styles = useStyles(makeStyles);
  const reducedMotion = useReducedMotion();
  /* One subscription for author/parent/root/quote, not four: each hook is a
     state + effect + store subscription per recycled row. */
  const [anonName, parentAnonName, rootAnonName, quotedAnonName] = useAnonNames([
    post.author_id, parentPost?.author_id, rootPost?.author_id, quotedPost?.author_id,
  ]);
  const publicDisplayName = post.is_anonymous === false ? post.author_display_name?.trim() : "";
  const name = post.is_anonymous === false
    ? publicDisplayName || post.author_username || (post.author_id === myId ? "You" : anonName)
    : anonName;
  const parentHandle = parentPost ? formatReplyHandle(parentPost, parentAnonName) : null;
  const showOriginHandle = Boolean(
    parentPost &&
      rootPost &&
      rootPost.id !== parentPost.id &&
      rootPost.id !== post.id &&
      rootPost.author_id !== parentPost.author_id
  );
  const rootHandle = showOriginHandle && rootPost ? formatReplyHandle(rootPost, rootAnonName) : null;
  const quotedName = quotedPost?.is_anonymous === false
    ? quotedPost.author_display_name?.trim() || quotedPost.author_username || quotedAnonName
    : quotedAnonName;
  const isMine = post.author_id === myId;
  const surfaceEpoch=React.useRef({id:post.id,epoch:0});
  if(surfaceEpoch.current.id!==post.id)surfaceEpoch.current={id:post.id,epoch:surfaceEpoch.current.epoch+1};
  const surfaceKey=`${post.id}:${surfaceEpoch.current.epoch}`;
  const [repostSurface,setRepostSurface] = React.useState<{owner:string;kind:"menu"|"interactions"|"closed"}|null>(null);
  const surfaceOwner = React.useRef(surfaceKey); surfaceOwner.current=surfaceKey;
  const topic = topicMeta(post.topic);
  const viewCount = usePostViewCount(post.id, post.view_count ?? 0);

  const burstHost = React.useRef<View>(null);
  /* Shared-element morph sources (Phase B). Refs only — measuring happens
     on the tap, never on render or recycle, so FlashList rows pay nothing
     until pressed. The clone is additive paint over the unchanged push;
     a recycled row measured late simply does not morph. */
  const cardHost = React.useRef<View>(null);
  const avatarHost = React.useRef<View>(null);
  const quoteHost = React.useRef<View>(null);
  const morphWindow = () => Dimensions.get("window");
  const openAuthorWithMorph = () => {
    if (onOpenAuthor) {
      measureAndMorph(avatarHost.current, {
        kind: "avatar",
        tag: morphTag("avatar", post.author_id),
        radius: 21,
        targetKey: profileMorphTarget(post.author_id),
        targetRadius: 44,
        authorId: post.author_id,
        imageUrl: post.is_anonymous === false ? post.author_avatar_url : null,
        avatarSize: isRoot || isFocal ? 42 : 34,
      }, morphWindow());
      onOpenAuthor();
    } else if (onOpenThreadScreen) {
      openThreadWithMorph();
    }
  };
  const openThreadWithMorph = () => {
    if (!onOpenThreadScreen) return;
    /* The focal post on the detail screen is this same row, larger. When
       this card already IS the focal post, its body tap goes to the root
       post instead — morphing this card into a different post would lie,
       so focal rows keep the plain transition. */
    if (!isFocal) {
      measureAndMorph(cardHost.current, {
        kind: "card",
        tag: morphTag("card", post.id),
        radius: 0,
        targetKey: postMorphTarget(post.id),
        targetRadius: 0,
        authorId: post.author_id,
        imageUrl: post.is_anonymous === false ? post.author_avatar_url : null,
        title: name,
        body: post.body,
      }, morphWindow());
    }
    onOpenThreadScreen();
  };
  const openQuoteWithMorph = () => {
    if (!quotedPost) return;
    if (onOpenQuote) {
      measureAndMorph(quoteHost.current, {
        kind: "card",
        tag: morphTag("card", quotedPost.id),
        radius: 16,
        targetKey: postMorphTarget(quotedPost.id),
        targetRadius: 0,
        authorId: quotedPost.author_id,
        imageUrl: quotedPost.is_anonymous === false ? quotedPost.author_avatar_url : null,
        title: quotedName,
        body: quotedPost.body,
      }, morphWindow());
      onOpenQuote();
    } else {
      openThreadWithMorph();
    }
  };



  const avatar = <Avatar timeline authorId={post.author_id} size={isRoot || isFocal ? 42 : 34} imageUrl={post.is_anonymous === false ? post.author_avatar_url : null} />;

  return (
    <><LikeBurstProvider hostRef={burstHost}><Animated.View
      ref={cardHost}
      collapsable={false}
      entering={
        enteringIndex !== undefined && !reducedMotion
          ? FadeInDown.delay(Math.min(enteringIndex, 6) * 30)
              .duration(220)
              .easing(Easing.out(Easing.quad))
          : undefined
      }
      style={[
        styles.post,
        !isRoot && !isFocal && styles.replyPost,
        isFocal && styles.focalPost,
        railTop && styles.postWithRailTop,
        railBottom && styles.postWithRailBottom,
        highlight && styles.highlighted,
      ]}
    >
      {highlight ? <PostHighlight /> : null}
      {isRoot && reposted ? (
        <View style={styles.repostContext}>
          <Ionicons name="repeat-outline" size={14} color={COLORS.info} />
          <Text style={styles.repostContextText}>You reposted</Text>
        </View>
      ) : null}

      <View ref={burstHost} collapsable={false} style={styles.row}>
        <View style={styles.avatarColumn}>
          {railTop ? (
            <View
              pointerEvents="none"
              style={[styles.railSegment, isRoot || isFocal ? styles.railTopRoot : styles.railTopReply]}
            />
          ) : null}
          {onOpenAuthor || onOpenThreadScreen ? (
            <Pressable
              ref={avatarHost}
              onPress={openAuthorWithMorph}
              hitSlop={{ top: isRoot || isFocal ? 3 : 7, bottom: isRoot || isFocal ? 3 : 7, left: 3, right: 3 }}
              style={[styles.avatarPress, !(isRoot || isFocal) && styles.avatarPressReply]}
              accessibilityRole="button"
              accessibilityLabel="Open author profile"
            >
              {avatar}
            </Pressable>
          ) : (
            <View style={[styles.avatarPress, !(isRoot || isFocal) && styles.avatarPressReply]}>{avatar}</View>
          )}
          {railBottom ? (
            <View
              pointerEvents="none"
              style={[styles.railSegment, styles.railBottom]}
            />
          ) : null}
        </View>

        <View style={styles.main}>
          <View style={styles.nameRow}>
            <Text style={styles.name} numberOfLines={1}>
              {name}
            </Text>
            <VerifiedBadge size={15} userId={post.author_id} />
            {post.featured === true ? <Text style={styles.featured}>✦ Featured</Text> : null}
            {showFeedTimestamp(post.created_at) ? <Text style={styles.dot}>·</Text> : null}
            {showFeedTimestamp(post.created_at) ? <Text style={styles.time}>{timeAgo(post.created_at)}</Text> : null}
            {topic ? (
              /* X sends a topic tap to that topic's own page. Before this the
                 label was inert text: the only way to see more of a topic was to
                 find its chip in the feed header, which the reader had already
                 scrolled past. */
              <Pressable
                onPress={() => {
                  if (!post.topic) return;
                  router.push({ pathname: "/topic/[topic]", params: { topic: post.topic } });
                }}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Open the ${topic.label} topic`}
              >
                <Text style={styles.topic} numberOfLines={1}>
                  {topic.emoji} {topic.label}
                </Text>
              </Pressable>
            ) : null}
            <View style={styles.nameRowTrailing}>
              {isFriend && !isMine ? (
                <View style={styles.friendBadge} accessibilityLabel="You are friends">
                  <Text style={styles.friendBadgeText}>friends</Text>
                </View>
              ) : null}
              {!readOnlyActions && onOpenMenu ? (
                <Pressable
                  onPress={onOpenMenu}
                  style={styles.menuBtn}
                  hitSlop={10}
                  accessibilityRole="button"
                  accessibilityLabel="Post options"
                >
                  <Ionicons name="ellipsis-horizontal" size={18} color={COLORS.muted} />
                </Pressable>
              ) : (
                <View style={styles.menuSpacer} />
              )}
            </View>
          </View>
          {publicDisplayName && post.author_username ? (
            <Text style={styles.authorHandle} numberOfLines={1}>
              @{post.author_username.replace(/^@/, "")}
            </Text>
          ) : null}

          {!isRoot && parentHandle ? (
            <View style={styles.replyingToRow}>
              <Text style={styles.replyingToLabel} numberOfLines={1}>
                Replying to{" "}
                <Text
                  style={styles.replyingToHandle}
                  onPress={onPressParent}
                  accessibilityRole={onPressParent ? "link" : undefined}
                >
                  {parentHandle}
                </Text>
                {rootHandle ? (
                  <>
                    {" and "}
                    <Text
                      style={styles.replyingToHandle}
                      onPress={onPressRoot}
                      accessibilityRole={onPressRoot ? "link" : undefined}
                    >
                      {rootHandle}
                    </Text>
                  </>
                ) : null}
              </Text>
            </View>
          ) : null}

          <Text
            style={[styles.body, isFocal && styles.focalBody]}
            onPress={onOpenThreadScreen ? openThreadWithMorph : undefined}
            accessibilityRole={onOpenThreadScreen ? "button" : undefined}
          >
            {bodySegments.map((segment, index) => segment.kind === "hashtag" ? (
              <RNText key={index} accessibilityRole="link" style={{ color: "#60A5FA"}} onPress={event => { event.stopPropagation(); router.push({ pathname: "/feed-search", params: { q: `#${segment.tag}` } }); }}>{segment.text}</RNText>
            ) : <RNText key={index}><LinkifiedText text={segment.text}/></RNText>)}
          </Text>

          <PublicPostTranslation postId={post.id} body={post.body} detectedLanguage={post.detected_language}/>
          <WebsitePreview text={post.body} />
          {/* SEND STATE — the web row's own strip, in the same place and with
              the same words. A clock while the request is in flight, and a real
              Retry if it was refused. The row stays on screen either way:
              silently removing something the author watched appear is worse
              than showing one that did not go through. `post.send_state` is only
              ever set on the author's own optimistic rows, so no one else can
              see this. */}
          {post.send_state ? (
            <View
              style={styles.sendState}
              accessibilityLiveRegion={post.send_state === "failed" ? "assertive" : "polite"}
            >
              {post.send_state === "sending" ? (
                <>
                  <View style={styles.sendPulse} />
                  <Text style={styles.sendSending}>Posting…</Text>
                </>
              ) : (
                <>
                  <Text style={styles.sendFailed}>Couldn&apos;t post</Text>
                  {onRetryPost ? (
                    <Pressable onPress={onRetryPost} hitSlop={8} accessibilityRole="button" accessibilityLabel="Retry posting">
                      <Text style={styles.sendRetry}>Retry</Text>
                    </Pressable>
                  ) : null}
                </>
              )}
            </View>
          ) : null}

          {quotedPost ? (
            <Pressable
              ref={quoteHost}
              onPress={openQuoteWithMorph}
              disabled={!onOpenQuote && !onOpenThreadScreen}
              accessibilityRole="button"
              accessibilityLabel="Open quoted whisper"
              style={styles.quoteCard}
            >
              {/* NO BLUR INSIDE A LIST ROW.
                  A quoted card used to mount a live frost over the post behind
                  it. That is one GPU blur per quoted post, per recycled row, in
                  the one place the user is scrolling fastest — the single
                  clearest "per-card blur" in the audit. A quoted card is a
                  *surface*, not a window: it sits on the post's own opaque
                  plate, so there is nothing behind it worth sampling. */}
              <View style={[StyleSheet.absoluteFill, styles.quotePlate]} pointerEvents="none" />
              <View style={styles.quoteHead}>
                <Ionicons name="repeat-outline" size={13} color={COLORS.info} />
                <Text style={styles.quoteAuthor} numberOfLines={1}>
                  {quotedName}
                </Text>
                <VerifiedBadge size={14} userId={quotedPost.author_id} />
                {showFeedTimestamp(quotedPost.created_at) ? <Text style={styles.quoteTime}>{timeAgo(quotedPost.created_at)}</Text> : null}
              </View>
              <Text style={styles.quoteBody} numberOfLines={4}>
                {quotedPost.body}
              </Text>
            </Pressable>
          ) : null}

          {post.has_image ? (
            <PhotoWhisper
              postId={post.id}
              timelineUri={isOrdinaryFeedPhoto(post) ? (post.send_state && post.image_url ? post.image_url : publicFeedPhotoUrl(post.id, 0, "feed")) : null}
              preview={post.image_preview ?? null}
              state={imageState}
              isAuthor={isMine}
              openUri={openImageUri}
              /* An ordinary photo's address is derived, never carried — a row
                 that says "normal" always has somewhere to point. */
              ordinaryUri={isOrdinaryFeedPhoto(post) ? (post.send_state && post.image_url ? post.image_url : publicFeedPhotoUrl(post.id)) : null}
              ordinaryUris={isOrdinaryFeedPhoto(post)
                ? post.send_state && post.image_url ? [post.image_url, ...(post.additional_image_previews ?? [])] : [publicFeedPhotoUrl(post.id), ...(post.additional_image_previews ?? []).map((_, index) => publicFeedPhotoUrl(post.id, index + 1))]
                : undefined}
              timelineUris={isOrdinaryFeedPhoto(post)
                ? post.send_state && post.image_url ? [post.image_url, ...(post.additional_image_previews ?? [])] : [publicFeedPhotoUrl(post.id, 0, "feed"), ...(post.additional_image_previews ?? []).map((_, index) => publicFeedPhotoUrl(post.id, index + 1, "feed"))]
                : undefined}
              onOpen={onOpenGallery}
              onDoubleTapLike={onDoubleTapLike}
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



          {isFocal ? (
            <Text style={styles.focalTimestamp}>{formatFocalTimestamp(post.created_at)}</Text>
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
                  onPress={() => setRepostSurface({owner:surfaceKey,kind:"menu"})}
                  style={styles.action}
                  hitSlop={{ top: 6, bottom: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel={reposted ? "Undo repost" : "Repost"}
                >
                  <PostActionIcon name="repeat-outline" size={17} color={reposted ? COLORS.info : COLORS.muted} />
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
                  hitSlop={{ top: 6, bottom: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel={liked ? "Remove like" : "Like"} springLike={liked}
                >
                  <View style={styles.heartWrap}>
                    <LikeBurst active={liked} />
                    <PostActionIcon name={liked ? "heart" : "heart-outline"} size={17} color={liked ? COLORS.info : COLORS.muted} />
                  </View>
                  <Text style={[styles.actionLabel, liked && { color: COLORS.info }]}>{formatCount(likeCount)}</Text>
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
                  hitSlop={{ top: 6, bottom: 6 }}
                  accessibilityRole="button"
                  accessibilityLabel={saved ? "Remove from saved" : "Save post"}
                >
                  <PostActionIcon name={saved ? "bookmark" : "bookmark-outline"} size={16} color={saved ? COLORS.purple : COLORS.muted} />
                </Pressable>
              ) : null}
              {!post.send_state && <ActionButton icon="sparkles-outline" accessibilityLabel="Ask Whisper AI about this post" onPress={() => openAiForPost(post.id, post.body)} />}
              {onShare ? (
                <ActionButton icon="share-social-outline" accessibilityLabel="Share post" onPress={onShare} />
              ) : null}
            </View>
          ) : null}
        </View>
        <LikeBurstLayer />
      </View>
    </Animated.View></LikeBurstProvider>
    {repostSurface?.owner === surfaceKey ? <>
      <FeedRepostMenu visible={repostSurface.kind==="menu"} reposted={Boolean(reposted)} onClose={()=>setRepostSurface({owner:surfaceKey,kind:"closed"})}
        onRepost={()=>{if(surfaceOwner.current===surfaceKey)onToggleRepost?.();}}
        onQuote={()=>{if(surfaceOwner.current!==surfaceKey)return; if(onQuote)onQuote();else router.push({pathname:"/create-whisper",params:{quotePostId:post.id,quoteBody:post.body.slice(0,120)}});}}
        onInteractions={()=>{if(surfaceOwner.current===surfaceKey)setRepostSurface({owner:surfaceKey,kind:"interactions"});}} />
      <FeedInteractionsSheet post={repostSurface.kind==="interactions"?post:null} onClose={()=>setRepostSurface(null)} />
    </> : null}</>
  );
});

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
      hitSlop={{ top: 6, bottom: 6 }}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
    >
      <PostActionIcon name={icon} size={17} color={COLORS.muted} />
      {label ? <Text style={styles.actionLabel}>{label}</Text> : null}
    </Pressable>
  );
}

export const TopicChip = React.memo(function TopicChip({ label, active }: { label: string; active: boolean }) {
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
});

const makeStyles = () =>
  StyleSheet.create({
    post: {
      width: "100%",
      paddingTop: 12,
      paddingBottom: 10,
      paddingHorizontal: 16,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: COLORS.border,
      /* THE FEED IS THE PAGE (2026-11-19).
         It painted `surfaceSolid` — a blue-violet #13131A — so every row sat on
         a coloured slab inside the pure-black column and the gaps between rows
         read as a purple band. The web's `.feed-post` has *no* background at
         all: the row is the page plus a hairline. Dark theme is fully black
         now, so the row is too. (`surfaceSolid` also stays near-black in the
         dark palette; this is belt and braces for the feed's own contrast.) */
      backgroundColor: COLORS.background,
    },
    replyPost: { paddingTop: 10, paddingBottom: 8 },
    focalPost: { paddingTop: 14, paddingBottom: 12 },
    postWithRailTop: { paddingTop: 8 },
    postWithRailBottom: { borderBottomWidth: 0, paddingBottom: 6 },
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
    row: { flexDirection: "row", alignItems: "stretch", gap: 12, overflow: "visible" },
    avatarColumn: { width: 42, alignItems: "center" },
    avatarPress: { width: 42, height: 42, alignItems: "center", justifyContent: "center" },
    avatarPressReply: { width: 42, height: 34 },
    railSegment: {
      width: 2,
      backgroundColor: COLORS.borderStrong,
      borderRadius: 1,
    },
    railTopRoot: { height: 10, marginTop: -8, marginBottom: 4 },
    railTopReply: { height: 10, marginTop: -8, marginBottom: 4 },
    railBottom: { flex: 1, minHeight: 12, marginTop: 4, marginBottom: -6 },
    main: { flex: 1, minWidth: 0 },
    nameRow: { flexDirection: "row", alignItems: "center", gap: 5, minHeight: 22 },
    nameRowTrailing: { flexDirection: "row", alignItems: "center", gap: 6, marginLeft: "auto", flexShrink: 0 },
    friendBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 999, borderWidth: StyleSheet.hairlineWidth, borderColor: "rgba(59,130,246,0.42)", backgroundColor: "rgba(59,130,246,0.10)" },
    friendBadgeText: { color: "#60A5FA", fontSize: 11, fontWeight: "700", lineHeight: 15 },
    name: { ...TYPE.titleSmall, color: COLORS.text, flexShrink: 1 },
    authorHandle: { color: COLORS.muted, fontSize: 10, fontWeight: "500", lineHeight: 11, marginTop: -2 },
    featured: { color: COLORS.purple, fontSize: 11, fontWeight: "800", flexShrink: 0 },
    dot: { color: COLORS.muted, fontSize: 13, fontWeight: "700", flexShrink: 0 },
    time: { ...TYPE.bodySmall, color: COLORS.muted, fontWeight: "500", flexShrink: 0 },
    topic: { color: COLORS.muted, fontSize: 12, fontWeight: "700", flexShrink: 1 },
    replyingToRow: { marginTop: 1, marginBottom: 2 },
    replyingToLabel: { color: COLORS.muted, fontSize: 13, lineHeight: 17, fontWeight: "500" },
    replyingToHandle: { color: COLORS.purple, fontWeight: "700" },
    menuBtn: {
      width: 28,
      height: 28,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    menuSpacer: { width: 28, height: 28, flexShrink: 0 },
    sendState: { flexDirection: "row", alignItems: "center", gap: 7, marginTop: 8 },
    sendPulse: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.purple, opacity: 0.7 },
    sendSending: { color: COLORS.muted, fontSize: 11.5, fontWeight: "600" },
    sendFailed: { color: COLORS.danger, fontSize: 11.5, fontWeight: "700" },
    sendRetry: { color: COLORS.danger, fontSize: 11.5, fontWeight: "700", textDecorationLine: "underline" },
    body: { ...TYPE.bodyLarge, color: COLORS.text, lineHeight: emojiSafeLineHeight(TYPE.bodyLarge.fontSize), marginTop: 2 },
    focalBody: { ...TYPE.titleLarge, fontWeight: "400", lineHeight: emojiSafeLineHeight(TYPE.titleLarge.fontSize), marginTop: 4 },
    focalTimestamp: {
      color: COLORS.muted,
      fontSize: 12.5,
      fontWeight: "500",
      marginTop: 10,
      paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: COLORS.border,
    },
    quoteCard: {
      marginTop: 10,
      padding: 12,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: COLORS.border,
      backgroundColor: FILLS[1],
    },
    /* The quoted card's own plate: the same translucent fill the card itself
       uses, so it reads as a nested surface rather than a hole. */
    quotePlate: {
      borderRadius: 16,
      backgroundColor: COLORS.background,
    },
    quoteHead: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
    quoteAuthor: { color: COLORS.info, fontSize: 12, fontWeight: "800", flexShrink: 1 },
    quoteTime: { color: COLORS.subtle, fontSize: 11, marginLeft: "auto" },
    quoteBody: { ...TYPE.bodySmall, color: COLORS.textSoft, fontSize: 13.5, lineHeight: emojiSafeLineHeight(13.5) },
    actions: {
      flexDirection: "row",
      flexWrap: "wrap",
      alignItems: "center",
      justifyContent: "space-between",
      minHeight: 36,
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
      overflow: "visible",
    },
    heartWrap: { width: 18, height: 18, alignItems: "center", justifyContent: "center", overflow: "visible" },
    actionLabel: { ...TYPE.labelMedium, color: COLORS.muted, fontSize: 12, lineHeight: 16, fontVariant: ["tabular-nums"], includeFontPadding: false },
    topicChipLarge: { paddingHorizontal: 12, height: 32, borderRadius: RADIUS.pill, overflow: "hidden", alignItems: "center", justifyContent: "center" },
    topicChipText: { color: COLORS.muted, fontSize: 12, fontWeight: "700" },
  });



