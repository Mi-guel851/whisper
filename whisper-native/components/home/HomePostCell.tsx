/**
 * THE FEED CELL — one post card, memoized against the global-feed-rerender trap.
 *
 * Why this file exists (2026-10-28 performance audit): a FlashList re-renders
 * every mounted cell whenever `renderItem` changes identity, and the home
 * screen re-renders for reasons that have nothing to do with any one post —
 * the drawer opening, the highlight timer, the refresh spinner, a like on a
 * DIFFERENT post. The screen used to build a fresh closure per item inside an
 * inline `renderItem`, so every one of those events repainted every card.
 *
 * The fix has two halves, and both must hold:
 *
 *  1. STABLE, ITEM-BOUND HANDLERS. `useHomePostCellActions` keeps the current
 *     engagement/gate/openPost functions in a ref (the repo's latest-ref idiom
 *     — see app/(tabs)/notifications.tsx) and hands out callbacks whose
 *     identity never changes. They take the post as an argument, so one
 *     function serves every cell. This matters because the engagement hook's
 *     own functions are NOT stable: `toggleLike` closes over `likeCounts` and
 *     changes identity on every like anywhere in the feed.
 *
 *  2. A NAMED COMPARATOR. `areHomePostCellPropsEqual` re-renders a card only
 *     when THAT post's own facts changed — its engagement numbers, its media
 *     state, its poll, its highlight — or when the post object itself is new
 *     (a refetch). Field-by-field, not "trust me": a comparator that forgets
 *     a field is a card that serves stale UI, which is worse than a slow one.
 *
 * The optimistic like/repost state lives in the engagement hook, and the
 * card's heart scale is a Reanimated UI-thread animation (AppHomePostCard),
 * so the press feedback is drawn before any network round-trip resolves.
 */
import { memo, useCallback, useMemo, useRef } from "react";

import { AppHomePostCard } from "@/components/home/AppHomePostCard";
import type { FeedImageState } from "@/lib/feedState";
import type { FeedPost } from "@/lib/types";

export type HomePostCellProps = {
  post: FeedPost;
  liked: boolean;
  likeCount: number;
  replyCount: number;
  reposted?: boolean;
  repostCount?: number;
  highlight?: boolean;
  searchTerms?: readonly string[];
  myId?: string | null;
  imageState?: FeedImageState;
  openImageUri?: string | null;
  pollCounts?: number[];
  pollChoice?: number | null;
  pollPending?: boolean;
  /* Item-bound: the CELL supplies its own post when it calls these. */
  onToggleLike: (post: FeedPost) => void;
  onToggleRepost?: (post: FeedPost) => void;
  onOpen: (post: FeedPost) => void;
  onOpenPhoto?: (post: FeedPost) => void;
  onVote?: (post: FeedPost, index: number) => void;
};

/** Stable key extraction, module scope: a fresh function per render makes
 *  FlashList diff every row again. */
export const postKeyId = (post: { id: string }): string => post.id;

function areHomePostCellPropsEqual(
  prev: HomePostCellProps,
  next: HomePostCellProps
): boolean {
  return (
    prev.post === next.post &&
    prev.liked === next.liked &&
    prev.likeCount === next.likeCount &&
    prev.replyCount === next.replyCount &&
    prev.reposted === next.reposted &&
    prev.repostCount === next.repostCount &&
    prev.highlight === next.highlight &&
    prev.searchTerms === next.searchTerms &&
    prev.myId === next.myId &&
    prev.imageState === next.imageState &&
    prev.openImageUri === next.openImageUri &&
    prev.pollCounts === next.pollCounts &&
    prev.pollChoice === next.pollChoice &&
    prev.pollPending === next.pollPending &&
    prev.onToggleLike === next.onToggleLike &&
    prev.onToggleRepost === next.onToggleRepost &&
    prev.onOpen === next.onOpen &&
    prev.onOpenPhoto === next.onOpenPhoto &&
    prev.onVote === next.onVote
  );
}

export const HomePostCell = memo(function HomePostCell({
  post,
  liked,
  likeCount,
  replyCount,
  reposted,
  repostCount,
  highlight,
  searchTerms,
  myId,
  imageState,
  openImageUri,
  pollCounts,
  pollChoice,
  pollPending,
  onToggleLike,
  onToggleRepost,
  onOpen,
  onOpenPhoto,
  onVote,
}: HomePostCellProps) {
  return (
    <AppHomePostCard
      post={post}
      liked={liked}
      likeCount={likeCount}
      replyCount={replyCount}
      reposted={reposted}
      repostCount={repostCount}
      highlight={highlight}
      searchTerms={searchTerms}
      myId={myId}
      imageState={imageState}
      openImageUri={openImageUri}
      pollCounts={pollCounts}
      pollChoice={pollChoice}
      pollPending={pollPending}
      /* The card's own API is zero-argument closures; binding the post here
         keeps that API while the cell's props stay item-bound and stable. */
      onToggleLike={() => onToggleLike(post)}
      onToggleRepost={onToggleRepost ? () => onToggleRepost(post) : undefined}
      onOpen={() => onOpen(post)}
      onOpenPhoto={onOpenPhoto ? () => onOpenPhoto(post) : undefined}
      onVote={onVote ? (index: number) => onVote(post, index) : undefined}
    />
  );
}, areHomePostCellPropsEqual);

/**
 * The five stable callbacks a screen hands to HomePostCell. The ref is
 * reassigned every render, so the closures always call the CURRENT engagement
 * functions while their own identity never changes — memo stays intact across
 * every engagement storm.
 */
export function useHomePostCellActions(actions: {
  gate: (detail: string, action: () => void) => void;
  openPost: (post: FeedPost) => void;
  engagement: {
    toggleLike: (post: FeedPost) => void;
    toggleRepost: (post: FeedPost) => void;
    openPhoto: (post: FeedPost) => unknown;
    vote: (post: FeedPost, index: number) => unknown;
  };
}) {
  const ref = useRef(actions);
  ref.current = actions;

  const onToggleLike = useCallback((post: FeedPost) => {
    ref.current.gate("To like this whisper", () => void ref.current.engagement.toggleLike(post));
  }, []);
  const onToggleRepost = useCallback((post: FeedPost) => {
    ref.current.gate("To repost this whisper", () => void ref.current.engagement.toggleRepost(post));
  }, []);
  const onOpen = useCallback((post: FeedPost) => {
    ref.current.openPost(post);
  }, []);
  const onOpenPhoto = useCallback((post: FeedPost) => {
    ref.current.gate("To open this photo whisper", () => void ref.current.engagement.openPhoto(post));
  }, []);
  const onVote = useCallback((post: FeedPost, index: number) => {
    ref.current.gate("To vote in this poll", () => void ref.current.engagement.vote(post, index));
  }, []);

  /* The object itself must be stable too: a screen that puts it in a
     useCallback dependency array gets a fresh object every render otherwise. */
  return useMemo(
    () => ({ onToggleLike, onToggleRepost, onOpen, onOpenPhoto, onVote }),
    [onToggleLike, onToggleRepost, onOpen, onOpenPhoto, onVote]
  );
}

