import { createEngagementStore, type EngagementSlice } from "./engagementStoreCore";
import { createReplyCountLedger } from "./replyCountsCore";
import { subscribeOwnPosts } from "./ownPosts";
import { useScreenActive } from "./useScreenActive";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  claimFeedPhoto,
  fetchRepostStates,
  fetchSavedIds,
  areRepostsAvailable,
  areSavesAvailable,
  toggleRepost as toggleRepostRow,
  toggleSave,
} from "@/lib/feed";
import { safeErrorMessage } from "@/lib/errors";
import { confirmServerRepost, flipLocalRepost, localReposted } from "@/lib/feedLocal";
import { optimisticLike, optimisticVote } from "@/lib/feedState";
import { FEED_LIKE_KIND, onFeedLikeReconciled } from "@/lib/feedIntents";
import { getIntents, hasPendingIntent, onIntentRollback, recordIntent, subscribeIntents } from "@/lib/intentQueue";
import { pendingFeedLikes } from "./feedPendingCore";
import { createPendingActions, type PendingActions } from "@/lib/pendingActions";
import { isOnline } from "@/lib/net";
import { haptic } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import type { FeedPost } from "@/lib/types";

/**
 * The engagement behind a feed card, in one place.
 * Now includes real reposts (server-validated) with optimistic mirror.
 */

export function useFeedEngagement(viewerId: string | null) {
  const isActive = useScreenActive();
  const trackedIds = useRef(new Set<string>());
  const { session } = useSession();
  const { showToast } = useToast();

  /* Per-id store (phase 4): a like patches one slice and re-renders one
     card. Cells subscribe via EngagementCell; the screen never holds
     engagement records, so its renderItem stays stable across taps. */
  const storeRef = useRef<ReturnType<typeof createEngagementStore> | null>(null);
  if (!storeRef.current) storeRef.current = createEngagementStore();
  const store = storeRef.current;
  const replyLedger = useRef<ReturnType<typeof createReplyCountLedger> | null>(null);
  if (!replyLedger.current) replyLedger.current = createReplyCountLedger();
  const photoRequests = useRef(new Set<string>());
  const photoScope = useRef(viewerId); photoScope.current = viewerId;
  const [savesAvailable, setSavesAvailable] = useState(false);

  /* ONE WRITE PER POST AT A TIME — see lib/pendingActions.ts for why a second
     tap during an in-flight toggle must be ignored rather than queued.
     Created lazily: `useRef(createPendingActions())` would allocate a throwaway
     Set on every render. */
  const saveWritesRef = useRef<PendingActions | null>(null);
  if (!saveWritesRef.current) saveWritesRef.current = createPendingActions();
  const saveWrites = saveWritesRef.current;
  const voteWritesRef = useRef<PendingActions | null>(null);
  if (!voteWritesRef.current) voteWritesRef.current = createPendingActions();
  const voteWrites = voteWritesRef.current;

  /* The saved state the NEXT tap should read. `setSavedIds` does not update the
     closure, so two taps in one frame would otherwise both see the old value and
     both send "save" — the exact duplicate this ref prevents. */
  /** Posts with a repost write in flight; hydration must not overwrite them. */
  const repostsInFlight = useRef<Set<string>>(new Set());

  /* The like state the NEXT tap should read. Written synchronously on every tap,
     so two taps before a re-render still toggle from the state the first one
     produced. Reading the `liked` closure instead would let a fast double tap
     send two requests that disagree. */
  /* Tap handlers read the store synchronously: two taps in one frame
     toggle from the state the first tap produced, and handler identity
     never changes with engagement anywhere in the feed. */
  /* What the server said before this burst of taps, so a refusal restores it exactly. */
  const likeBaselineRef = useRef<Record<string, { liked: boolean; count: number }>>({});
  const likeSeedRows = useRef(new Map<string, Pick<FeedPost, "id" | "like_count" | "viewer_liked">>());
  const restorePendingLikes = useCallback(() => {
    const pending = pendingFeedLikes([...likeSeedRows.current.values()], getIntents(), viewerId);
    if (!pending.length) return;
    for (const value of pending) {
      likeBaselineRef.current[value.postId] = value.baseline;
      store.patch(value.postId, { liked: value.liked, likeCount: value.count });
    }
  }, [store, viewerId]);
  useEffect(() => subscribeIntents(restorePendingLikes), [restorePendingLikes]);

  const seed = useCallback((rows: FeedPost[], viewer: string) => {
    if (rows.length === 0) return;
    for (const row of rows) {
      likeSeedRows.current.delete(row.id);
      likeSeedRows.current.set(row.id, { id: row.id, like_count: row.like_count, viewer_liked: row.viewer_liked });
    }
    while (likeSeedRows.current.size > 2000) likeSeedRows.current.delete(likeSeedRows.current.keys().next().value!);
    for (const row of rows) { trackedIds.current.delete(row.id); trackedIds.current.add(row.id); }
    while (trackedIds.current.size > 2000) trackedIds.current.delete(trackedIds.current.values().next().value!);
    for (const id of Object.keys(likeBaselineRef.current)) {
      if (!trackedIds.current.has(id) && !hasPendingIntent(FEED_LIKE_KIND, id, viewer)) delete likeBaselineRef.current[id];
    }
    const pendingIds = new Set(getIntents().filter(intent => intent.kind === FEED_LIKE_KIND && intent.ownerId === viewer).map(intent => intent.targetId));
    store.retain(id => trackedIds.current.has(id) || pendingIds.has(id));
    const replySeed = replyLedger.current!.seed(rows);
    for (const row of rows) {
      const partial: Partial<EngagementSlice> = {};
      if (!pendingIds.has(row.id)) {
        if (typeof row.viewer_liked === "boolean") partial.liked = row.viewer_liked;
        if (typeof row.like_count === "number") partial.likeCount = row.like_count;
      }
      if (replySeed[row.id] !== undefined) partial.replyCount = replySeed[row.id];
      if (row.has_image && !store.get(row.id).imageState) {
        partial.imageState = row.author_id !== viewer && row.viewer_image_viewed ? "spent" : "locked";
      }
      if (typeof row.viewer_vote === "number") partial.pollChoice = row.viewer_vote;
      if (row.poll_counts) partial.pollCounts = row.poll_counts;
      if (Object.keys(partial).length) store.patch(row.id, partial);
    }
    restorePendingLikes();
  }, [restorePendingLikes, store]);

  const markSaved = useCallback(async (rows: FeedPost[]) => {
    if (rows.length === 0) return;

    const ids = await fetchSavedIds(rows.map((row) => row.id));
    const known = areSavesAvailable();

    setSavesAvailable(known !== false);
    if (known !== true && ids.size === 0) return;

    store.patchMany(rows.map((row) => [row.id, { saved: ids.has(row.id) }] as const));
  }, [store]);

  const markReposts = useCallback(
    async (rows: FeedPost[]) => {
      if (rows.length === 0 || !viewerId) return;
      const states = await fetchRepostStates(
        rows.map((r) => r.id),
        viewerId
      );
      /* Only persisted server rows confirm a repost. The local mirror responds
         immediately during a write, but an older database must not claim a
         successful repost when it has no table to retain one. */
      const serverTruth = areRepostsAvailable() === true && Boolean(viewerId);
      for (const row of rows) {
        if (repostsInFlight.current.has(row.id)) continue;
        const partial: Partial<EngagementSlice> = {};
        // Missing server state is unknown, never a locally persisted repost.
        if (states.counts[row.id] !== undefined) partial.repostCount = states.counts[row.id];
        else if (areRepostsAvailable() === false) partial.repostCount = 0;
        if (!(serverTruth && states.counts[row.id] === undefined)) {
          const mine = serverTruth ? states.mine.has(row.id) : false;
          partial.reposted = mine;
          if (serverTruth) confirmServerRepost(row.id, mine);
        }
        if (Object.keys(partial).length) store.patch(row.id, partial);
      }
    },
    [store, viewerId]
  );

  useEffect(() => subscribeOwnPosts(event => {
    const update = replyLedger.current!.event(event);
    if (update) store.patch(update.id, { replyCount: update.count });
  }), [store]);
  const noteReply = useCallback((parentPostId: string) => {
    const update = replyLedger.current!.event({kind:"created",post:{id:`local-${Date.now()}-${Math.random()}`,parent_post_id:parentPostId}});
    if (update) store.patch(update.id, { replyCount: update.count });
  }, [store]);

  /*
   * LIKE — optimistic, and durable.
   *
   * The heart flips on the tap. The desired state goes to the global intent
   * queue (lib/intentQueue.ts), which persists it and sends it in the background.
   * Offline, the tap is kept and sent on reconnect, instead of being rolled
   * back. Only a server refusal rolls the heart back, to the baseline captured
   * before this burst of taps.
   */
  const toggleLike = useCallback(
    (post: FeedPost) => {
      if (!viewerId) return;

      const slice = store.get(post.id);
      const wasLiked = Boolean(slice.liked);
      const currentCount = slice.likeCount ?? post.like_count ?? 0;
      const optimistic = optimisticLike(currentCount, wasLiked);

      if (!hasPendingIntent(FEED_LIKE_KIND, post.id, viewerId)) {
        likeBaselineRef.current[post.id] = { liked: wasLiked, count: currentCount };
      }

      store.patch(post.id, { liked: optimistic.liked, likeCount: optimistic.count });
      haptic("selection");

      recordIntent(FEED_LIKE_KIND, post.id, optimistic.liked, viewerId);

    },
    [store, viewerId]
  );

  /* A refused like restores the server's state for that post. Registered once
     per mounted hook; a rollback for a post this screen does not show is harmless. */
  useEffect(
    () =>
      onIntentRollback(FEED_LIKE_KIND, (postId, restored) => {
        const baseline = likeBaselineRef.current[postId];
        const liked = baseline ? baseline.liked : restored;
        const count = baseline ? baseline.count : undefined;
        delete likeBaselineRef.current[postId];
        store.patch(postId, count !== undefined ? { liked, likeCount: count } : { liked });
        showToast("Couldn't save that like.", { variant: "error" });
      }),
    [showToast, store]
  );

  /* A replayed/offline like can already exist on the server. The intent queue
     reports no-op writes here, including the real count, without rolling back
     the successful desired state. Never let an older result replace a newer tap
     or a result for a different signed-in account. */
  useEffect(() => onFeedLikeReconciled(({ postId, ownerId, desired, liked: serverLiked, count }) => {
    if (ownerId !== viewerId || store.get(postId).liked !== desired) return;
    const fallbackCount = likeBaselineRef.current[postId]?.count;
    store.patch(postId, {
      liked: serverLiked,
      likeCount: count ?? fallbackCount ?? store.get(postId).likeCount ?? 0,
    });
    delete likeBaselineRef.current[postId];
  }), [store, viewerId]);

  /**
   * REPOST — optimistic, with the local mirror as the source of the flip.
   *
   * Same rule as a like: the state flips on the frame the finger lands, not one
   * round trip later. `flipLocalRepost` (lib/feedLocal) is what makes that safe
   * — it records the intent locally first, so a list that re-renders or a post
   * that scrolls out of the window still agrees with the button, and a failure
   * below can hand the row back to exactly where it was.
   *
   * What is NOT optimistic is believing we know the server's count: the row's
   * own delta is applied immediately (that is the button's feedback) and the
   * exactly-right number is what `confirmServerRepost` writes when the answer
   * comes back.
   */
  const toggleRepost = useCallback(
    async (post: FeedPost) => {
      if (!viewerId) return;
      if (!isOnline()) { showToast("Connect to repost this whisper.", { variant: "subtle" }); return; }
      /* The realtime sync already refuses to race a write in flight; the button
         must refuse too, or a double-tap sends two inserts for one repost. */
      if (repostsInFlight.current.has(post.id)) return;
      const was = Boolean(store.get(post.id).reposted);

      /* 1. Flip now — local mirror, screen, count, haptic. The ref is updated
         synchronously so a second tap on the next frame reads the new state
         rather than the pre-first-tap one. */
      const next = flipLocalRepost(post.id);
      store.patch(post.id, {
        reposted: next,
        repostCount: Math.max(0, (store.get(post.id).repostCount ?? 0) + (next ? 1 : -1)),
      });
      haptic("selection");

      /* 2. Then tell the server. */
      repostsInFlight.current.add(post.id);
      try {
        const serverState = await toggleRepostRow(post.id, viewerId, was);
        if (serverState === null) {
          throw new Error("Reposts are temporarily unavailable. Try again later.");
        }
        confirmServerRepost(post.id, serverState);
        store.patch(post.id, { reposted: serverState });
        /* The click already moved the count by the flip's own delta. If the
           server landed somewhere else — another device got there first, or the
           RPC was a no-op — take that delta back before trusting the answer. */
        if (serverState !== next) {
          store.patch(post.id, {
            repostCount: Math.max(0, (store.get(post.id).repostCount ?? 0) + (was ? 1 : -1)),
          });
        }
        if (serverState !== was) {
          showToast(serverState ? "Reposted." : "Repost removed.", { variant: "subtle" });
        }
      } catch (err) {
        /* Roll the click back — the row must not keep a state the server never
           accepted, and the local mirror is repaired with it. */
        confirmServerRepost(post.id, was);
        store.patch(post.id, {
          reposted: was,
          repostCount: Math.max(0, (store.get(post.id).repostCount ?? 0) + (was ? 1 : -1)),
        });
        const msg = err instanceof Error ? err.message : "Couldn't repost that.";
        showToast(msg, { variant: "error" });
      } finally {
        repostsInFlight.current.delete(post.id);
      }
    },
    [showToast, store, viewerId]
  );

  const vote = useCallback(
    async (post: FeedPost, optionIndex: number) => {
      if (!viewerId || store.get(post.id).pollPending) return;
      if (!isOnline()) { showToast("Connect to vote in this poll.", { variant: "subtle" }); return; }
      /* The RPC is an upsert, so a second tap cannot double a vote — but its
         response would overwrite the option the first tap just chose. */
      if (!voteWrites.begin(post.id)) return;

      const slice = store.get(post.id);
      const previous = slice.pollChoice ?? null;
      const previousCounts = [...(slice.pollCounts ?? post.poll_counts ?? [])];
      store.patch(post.id, {
        pollPending: true,
        pollChoice: optionIndex,
        pollCounts: optimisticVote(slice.pollCounts ?? post.poll_counts ?? [], previous, optionIndex),
      });
      haptic("selection");

      try {
        const { error } = await supabase.rpc("vote_public_feed_poll", {
          p_post_id: post.id,
          p_option_index: optionIndex,
        });

        if (error) {
          store.patch(post.id, {
            pollChoice: previous === null ? undefined : previous,
            pollCounts: previousCounts,
          });
          showToast("Couldn't record that vote.", { variant: "error" });
        } else {
          showToast("Vote recorded", { variant: "subtle" });
        }
      } finally {
        /* The latch is released even when the write threw, so a dropped socket
           cannot leave a poll permanently untappable. */
        voteWrites.end(post.id);
        store.patch(post.id, { pollPending: false });
      }
    },
    [showToast, store, viewerId, voteWrites]
  );

  const openPhoto = useCallback(
    async (post: FeedPost) => {
      if (!session?.access_token) return;
      if (!isOnline()) { showToast("Connect to open a view-once photo.", { variant: "subtle" }); return; }
      // The existing authenticated route exempts authors from consuming a view.
      if (post.send_state || photoRequests.current.has(post.id)) return;
      const owner = viewerId;
      photoRequests.current.add(post.id);

      store.patch(post.id, { imageState: "loading" });
      const result = await claimFeedPhoto(post.id, session.access_token).finally(() => photoRequests.current.delete(post.id));
      if (photoScope.current !== owner || !isActive()) return;

      if ("error" in result) {
        store.patch(post.id, { imageState: "unavailable" });
        showToast(safeErrorMessage(result.error), { variant: "error" });
        return;
      }

      store.patch(post.id, { imageUri: result.uri, imageState: "spent" });
    },
    [session?.access_token, showToast, store, viewerId, isActive]
  );

  const toggleSaved = useCallback(
    async (post: FeedPost): Promise<boolean | null> => {
      if (!isOnline()) { showToast("Connect to change saved posts.", { variant: "subtle" }); return null; }
      /* A save is a toggle on the server, so two taps that both read the same
         pre-tap state do not undo each other — they repeat it. Ignore the second
         tap while the first is still writing. */
      if (!saveWrites.begin(post.id)) return null;

      const wasSaved = Boolean(store.get(post.id).saved);
      store.patch(post.id, { saved: !wasSaved });
      haptic("selection");

      try {
        const nowSaved = await toggleSave(post.id);

        if (nowSaved === null) {
          setSavesAvailable(false);
          store.patch(post.id, { saved: wasSaved });
          return null;
        }

        store.patch(post.id, { saved: nowSaved });
        showToast(nowSaved ? "Saved — it's in your saved posts." : "Removed from saved.", {
          variant: "subtle",
        });
        return nowSaved;
      } catch {
        store.patch(post.id, { saved: wasSaved });
        showToast("Couldn't save that whisper.", { variant: "error" });
        return wasSaved;
      } finally {
        saveWrites.end(post.id);
      }
    },
    [saveWrites, showToast, store]
  );

  /* Live social counters — deliberately NOT realtime (2026-12-30).
     This hook used to hold unfiltered postgres_changes subscriptions on
     public_feed_posts / public_feed_likes / public_feed_reposts: every
     like, repost and reply anywhere in the product was delivered to every
     phone with the feed open, waking its JS thread to check trackedIds and
     discard almost all of them — and each surviving event spread a
     ~600-entry counter record and re-rendered the screen mid-scroll.
     That is O(viewers x writes) fan-out, the main reason the feed could
     not stay smooth as usage grows. Counters now arrive with each
     page/refresh (the X behaviour); the reader's own like/repost/reply
     remains optimistic and instant. */

  /* One identity for the life of the screen: engagement lives in the
     store, so nothing here changes when a card is liked. */
  return useMemo(() => ({
    store,
    savesAvailable,
    seed,
    markSaved,
    markReposts,
    noteReply,
    toggleLike,
    toggleRepost,
    vote,
    openPhoto,
    toggleSaved,
  }), [
    store, savesAvailable, seed, markSaved, markReposts, noteReply,
    toggleLike, toggleRepost, vote, openPhoto, toggleSaved,
  ]);
}
