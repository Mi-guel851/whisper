import { openAiForPost } from "../../../shared/aiContext";
import { PostActionIcon } from "@/components/feed/PostActionIcon";
import LinkifiedText from "@/components/LinkifiedText";
import WebsitePreview from "@/components/WebsitePreview";
import { showFeedTimestamp } from "../../../shared/feedPresentation";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { useRef } from "react";
import { Share, StyleSheet, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";

import { Avatar } from "@/components/Avatar";
import { SearchHighlight } from "@/components/SearchHighlight";
import { PlainPanel } from "@/components/PlainPanel";
import { OfficialBadge } from "@/components/OfficialBadge";
import { VerifiedBadge } from "@/components/VerifiedBadge";
import { apiBase, isCreatorPost, publicFeedPhotoUrl, topicMeta } from "@/lib/feed";
import { isOrdinaryFeedPhoto } from "@/lib/feedCapabilities";
import type { FeedImageState } from "@/lib/feedState";
import { LikeBurst, LikeBurstLayer, LikeBurstProvider } from "@/components/feed/LikeBurst";
import { PhotoWhisper } from "@/components/feed/PhotoWhisper";
import { Poll } from "@/components/feed/Poll";
import { compactCount, timeAgo } from "@/lib/format";
import { vibrate } from "@/lib/haptics";
import { useAnonName } from "@/lib/identity";
import { COLORS, useStyles } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";

/**
 * ONE PUBLIC WHISPER, as the redesigned home draws it.
 *
 *   head     40px avatar inside a purple-tinted ring, bold name with the
 *            verified / official seal when the row carries one, and under it
 *            "2h ago · 🌐" — the timestamp plus the globe that says public
 *   body     the whisper, then its live media — the photo plate (view-once
 *            receipts included) and the votable poll, exactly as the web
 *            dashboard preview renders them — falling back to the one-line
 *            media note when the row is used without media handlers
 *   footer   like (pink when it is yours) · comments · reposts, and the share
 *            icon pushed to the right edge
 *
 * The surface is the shared opaque panel (PlainPanel: the theme plate and one
 * hairline, no live blur — 2026-11-19) so a scrolling stack of previews costs
 * no backdrop sampling. Tapping the card still opens the thread; every icon in
 * the footer is its own ≥44px target so the row tap never swallows a like.
 */
export function AppHomePostCard({
  post,
  liked,
  likeCount,
  replyCount,
  reposted = false,
  repostCount = 0,
  highlight = false,
  searchTerms,
  onToggleLike,
  onToggleRepost,
  onOpen,
  onShare,
  myId,
  imageState,
  openImageUri,
  onOpenPhoto,
  pollCounts,
  pollChoice,
  pollPending,
  onVote,
}: {
  post: FeedPost;
  liked: boolean;
  likeCount: number;
  replyCount: number;
  reposted?: boolean;
  repostCount?: number;
  highlight?: boolean;
  searchTerms?: readonly string[];
  onToggleLike: () => void;
  onToggleRepost?: () => void;
  onOpen: () => void;
  onShare?: () => void;
  /* The dashboard preview's live media: with these wired, a photo plate and a
     poll render right here (the web preview's card is the full feed card);
     without them the row falls back to its one-line media note. */
  myId?: string | null;
  imageState?: FeedImageState;
  openImageUri?: string | null;
  onOpenPhoto?: () => void;
  pollCounts?: number[];
  pollChoice?: number | null;
  pollPending?: boolean;
  onVote?: (index: number) => void;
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

  const burstHost = useRef<View>(null);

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
    <LikeBurstProvider hostRef={burstHost}>
    <View ref={burstHost} collapsable={false} style={styles.burstHost}>
    <PlainPanel variant="subtle" style={[styles.glassCard, highlight && styles.highlighted]}>
      {/* ONE TAP TARGET FOR THE WHOLE CARD. The press handler used to close
          after the poll — the footer row of icons (and the padding around it)
          was dead surface, so tapping the lower half of a whisper did nothing
          at all. The card now opens its thread from anywhere; the controls in
          the footer are their own Pressables, and the responder system (plus
          the explicit stopPropagation in each handler) keeps a like from also
          opening the post. */}
      <Pressable
        onPress={onOpen}
        accessibilityRole="button"
        accessibilityLabel={`Open whisper by ${name}`}
        style={({ pressed }) => [styles.card, pressed && styles.pressed]}
      >
        <View style={styles.head}>
          <Avatar
            timeline
            authorId={post.author_id}
            size={44}
            ring
            imageUrl={post.is_anonymous === false ? post.author_avatar_url : null}
          />
          <View style={styles.who}>
            <View style={styles.nameRow}>
              <Text style={styles.user} numberOfLines={1}>
                {name}
              </Text>
              {official ? <OfficialBadge /> : <VerifiedBadge size={14} userId={post.author_id} />}
            </View>
            <View style={styles.metaRow}>
              <Text style={styles.meta} numberOfLines={1}>
                {showFeedTimestamp(post.created_at) ? timeAgo(post.created_at) : ""}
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

        <Text style={styles.body}><LinkifiedText text={post.body} terms={searchTerms} /></Text>
        <WebsitePreview text={post.body} />

        {post.has_image ? (
          onOpenPhoto || isOrdinaryFeedPhoto(post) ? (
            <PhotoWhisper
              postId={post.id}
              timelineUri={isOrdinaryFeedPhoto(post) ? publicFeedPhotoUrl(post.id, 0, "feed") : null}
              preview={post.image_preview ?? null}
              state={imageState ?? (post.viewer_image_viewed ? "spent" : "locked")}
              isAuthor={Boolean(myId) && post.author_id === myId}
              openUri={openImageUri ?? null}
              /* An ordinary photo's address is derived, never carried — a row
                 that says "normal" always has somewhere to point. */
              ordinaryUri={isOrdinaryFeedPhoto(post) ? publicFeedPhotoUrl(post.id) : null}
              ordinaryUris={
                isOrdinaryFeedPhoto(post)
                  ? [
                      publicFeedPhotoUrl(post.id),
                      ...(post.additional_image_previews ?? []).map((_, index) =>
                        publicFeedPhotoUrl(post.id, index + 1)
                      ),
                    ]
                  : undefined
              }
              timelineUris={
                isOrdinaryFeedPhoto(post)
                  ? [
                      publicFeedPhotoUrl(post.id, 0, "feed"),
                      ...(post.additional_image_previews ?? []).map((_, index) =>
                        publicFeedPhotoUrl(post.id, index + 1, "feed")
                      ),
                    ]
                  : undefined
              }
              onOpen={onOpenPhoto}
            />
          ) : (
            <View style={styles.mediaNote}>
              <Ionicons name="image-outline" size={14} color={COLORS.muted} />
              <Text style={styles.mediaNoteText}>Anonymous photo</Text>
            </View>
          )
        ) : null}

        {hasPoll ? (
          onVote && Array.isArray(post.poll_options) && post.poll_options.length >= 2 ? (
            <Poll
              options={post.poll_options}
              counts={pollCounts ?? post.poll_counts ?? []}
              choice={pollChoice ?? post.viewer_vote ?? null}
              pending={Boolean(pollPending)}
              onVote={onVote}
            />
          ) : (
            <View style={styles.mediaNote}>
              <Ionicons name="stats-chart-outline" size={14} color={COLORS.muted} />
              <Text style={styles.mediaNoteText}>Community poll</Text>
            </View>
          )
        ) : null}

        {/* The footer is INSIDE the tap surface: the row of icons is a set of
            its own targets, and every pixel that is not one of them opens the
            post like the rest of the card. */}
        <View style={styles.actions}>
          {!post.send_state && <Pressable onPress={(event) => { event.stopPropagation(); openAiForPost(post.id, post.body); }} hitSlop={10} accessibilityRole="button" accessibilityLabel="Ask Whisper AI about this post" style={styles.action}><Ionicons name="sparkles-outline" size={17} color={COLORS.muted} /></Pressable>}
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
            <View style={styles.heartWrap}>
              <LikeBurst active={liked} />
              <PostActionIcon name={liked ? "heart" : "heart-outline"} size={16} color={liked ? COLORS.info : COLORS.muted} />
            </View>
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
            <PostActionIcon name="chatbubble-outline" size={16} color={COLORS.muted} />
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
            <PostActionIcon name="repeat" size={16} color={reposted ? COLORS.success : COLORS.muted} />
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
            <PostActionIcon name="share-social-outline" size={17} color={COLORS.muted} />
          </Pressable>
        </View>
      </Pressable>
    </PlainPanel>
    <LikeBurstLayer />
    </View>
    </LikeBurstProvider>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    /* The reference dashboard's thick post card: a 24dp radius slab with
       18dp breathing room, so the preview stack reads as cards, not rows. */
    /* A SOLID PLATE, NOT A TINTED FILM (2026-11-19). The dark face used to be
       a 62%-opaque blue-black veil that let the page through, so the card read
       as coloured glass on the pure-black dashboard. The fill now comes from
       the panel itself (`PlainPanel` paints `COLORS.surfaceSolid` last), so this
       style only carries the radius; a second `backgroundColor` here would be
       dead code pretending to be the source of truth. */
    burstHost: { overflow: "visible" },
    glassCard: {
      borderRadius: 24,
    },
    card: { padding: 18 },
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
    body: { marginTop: 12, fontSize: 14, fontWeight: "400", lineHeight: 21, color: COLORS.text },
    mediaNote: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 8 },
    mediaNoteText: { color: COLORS.muted, fontSize: 11.5, fontWeight: "600" },
    actions: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 18, marginTop: 14, minHeight: 28 },
    action: { flexDirection: "row", alignItems: "center", gap: 5, height: 28 },
    actionInert: { opacity: 0.9 },
    actionText: { fontSize: 13, lineHeight: 16, fontWeight: "600", color: COLORS.muted, fontVariant: ["tabular-nums"], includeFontPadding: false },
    heartWrap: { width: 18, height: 18, alignItems: "center", justifyContent: "center", overflow: "visible" },
    actionTextLiked: { color: COLORS.info },
    actionTextReposted: { color: COLORS.success },
    share: { marginLeft: "auto", alignItems: "center", justifyContent: "center", width: 44, height: 28 },
  });

