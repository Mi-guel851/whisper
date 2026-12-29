import { retainRecord, reuseRecord } from "./stableCollections";
import { useFocusEffect } from "expo-router";
import { createReplyCountLedger } from "./replyCountsCore";
import { subscribeOwnPosts } from "./ownPosts";
import { useScreenActive } from "./useScreenActive";
import { useCallback, useEffect, useRef, useState } from "react";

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
import type { FeedImageState } from "@/lib/feedState";
import { optimisticLike, optimisticVote } from "@/lib/feedState";
import { FEED_LIKE_KIND, onFeedLikeReconciled } from "@/lib/feedIntents";
import { getIntents, hasPendingIntent, onIntentRollback, recordIntent, subscribeIntents } from "@/lib/intentQueue";
import { pendingFeedLikes } from "./feedPendingCore";
import { createPendingActions, type PendingActions } from "@/lib/pendingActions";
import { isOnline } from "@/lib/net";
import { vibrate } from "@/lib/haptics";
import { useSession } from "@/lib/session";
import { subscriptionTopic } from "@/lib/realtime";
import { supabase } from "@/lib/supabase";
import { useToast } from "@/lib/toast";
import type { FeedPost } from "@/lib/types";
import {
  areReactionsAvailable,
  fetchMyReactions,
  fetchReactionSummaries,
  writeFeedReaction,
} from "@/lib/feedReactions";
import { nextReaction, type FeedReaction, type ReactionTally } from "../../shared/feedReactions";

/**
 * The engagement behind a feed card, in one place.
 * Now includes real reposts (server-validated) with optimistic mirror.
 */

export function useFeedEngagement(viewerId: string | null) {
  const isActive = useScreenActive();
  const trackedIds = useRef(new Set<string>());
  const repostReads = useRef(new Set<string>());
  const { session } = useSession();
  const { showToast } = useToast();

  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [likeCounts, setLikeCounts] = useState<Record<string, number>>({});
  const [replyCounts, setReplyCounts] = useState<Record<string, number>>({});
  const replyLedger = useRef<ReturnType<typeof createReplyCountLedger> | null>(null);
  if (!replyLedger.current) replyLedger.current = createReplyCountLedger();
  const [reposted, setReposted] = useState<Record<string, boolean>>({});
  const [repostCounts, setRepostCounts] = useState<Record<string, number>>({});
  const [imageStates, setImageStates] = useState<Record<string, FeedImageState>>({});
  const photoRequests = useRef(new Set<string>());
  const photoScope = useRef(viewerId); photoScope.current = viewerId;
  const [imageUris, setImageUris] = useState<Record<string, string>>({});
  const [pollCounts, setPollCounts] = useState<Record<string, number[]>>({});
  const [pollChoices, setPollChoices] = useState<Record<string, number>>({});
  const [pollPending, setPollPending] = useState<Record<string, boolean>>({});
  const [savedIds, setSavedIds] = useState<Record<string, boolean>>({});
  /* REACTIONS — the same row as the like, one column wider. Kept out of the
     offline intent queue on purpose: a reaction is a public social signal, and
     replaying one hours later from a queue would be a surprise, not a nicety.
     Offline the row says so and the press is refused. */
  const [reaction, setReaction] = useState<Record<string, FeedReaction | null>>({});
  const [reactionCounts, setReactionCounts] = useState<Record<string, ReactionTally[]>>({});
  const reactionRef = useRef<Record<string, FeedReaction | null>>({});
  reactionRef.current = reaction;
  const reactionsInFlight = useRef(new Set<string>());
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
  const savedIdsRef = useRef<Record<string, boolean>>({});
  savedIdsRef.current = savedIds;

  const repostedRef = useRef<Record<string, boolean>>({});
  /** Posts with a repost write in flight; hydration must not overwrite them. */
  const repostsInFlight = useRef<Set<string>>(new Set());
  repostedRef.current = reposted;

  /* The like state the NEXT tap should read. Written synchronously on every tap,
     so two taps before a re-render still toggle from the state the first one
     produced. Reading the `liked` closure instead would let a fast double tap
     send two requests that disagree. */
  const likedRef = useRef<Record<string, boolean>>({});
  likedRef.current = liked;
  /* What the server said before this burst of taps, so a refusal restores it exactly. */
  const likeBaselineRef = useRef<Record<string, { liked: boolean; count: number }>>({});
  const likeSeedRows = useRef(new Map<string, Pick<FeedPost, "id" | "like_count" | "viewer_liked">>());
  const restorePendingLikes = useCallback(() => {
    const pending = pendingFeedLikes([...likeSeedRows.current.values()], getIntents(), viewerId);
    if (!pending.length) return;
    const likes: Record<string, boolean> = {}, counts: Record<string, number> = {};
    for (const value of pending) {
      likeBaselineRef.current[value.postId] = value.baseline;
      likedRef.current[value.postId] = value.liked;
      likes[value.postId] = value.liked; counts[value.postId] = value.count;
    }
    setLiked(current => Object.keys(likes).every(id => current[id] === likes[id]) ? current : { ...current, ...likes });
    setLikeCounts(current => Object.keys(counts).every(id => current[id] === counts[id]) ? current : { ...current, ...counts });
  }, [viewerId]);
  useEffect(() => subscribeIntents(restorePendingLikes), [restorePendingLikes]);

  /**
   * Load the public tally and the viewer's own kind for a page of rows.
   *
   * One RPC for the counts, one narrow read for "mine", both skipped once the
   * database is known to lack the migration. A post with a write in flight is
   * left alone so the optimistic value is not overwritten by a read that
   * started before the write.
   */
  const seedReactionTallies = useCallback(async (ids: readonly string[], viewer: string | null) => {
    const clean = ids.filter((id) => id && !id.startsWith("pending-"));
    if (!clean.length || areReactionsAvailable() === false) return;

    /* Social proof is never worth a broken timeline: a failing read leaves the
       plain heart, and the feed keeps rendering. */
    let counts: Record<string, ReactionTally[]> = {};
    let mine: Record<string, FeedReaction> = {};
    try {
      [counts, mine] = await Promise.all([
        fetchReactionSummaries(clean),
        fetchMyReactions(clean, viewer),
      ]);
    } catch (error) {
      console.warn("[feed] Reaction seeding skipped:", error instanceof Error ? error.message : String(error));
      return;
    }
    if (areReactionsAvailable() === false) return;

    if (Object.keys(counts).length) {
      setReactionCounts((current) => {
        const next = { ...current };
        for (const id of clean) {
          if (reactionsInFlight.current.has(id)) continue;
          if (counts[id]) next[id] = counts[id];
        }
        return next;
      });
    }
    if (Object.keys(mine).length) {
      setReaction((current) => {
        const next = { ...current };
        for (const [id, kind] of Object.entries(mine)) {
          if (reactionsInFlight.current.has(id)) continue;
          next[id] = kind;
        }
        return next;
      });
    }
  }, []);

  /**
   * Change the viewer's reaction. Everything the row shows moves in one frame:
   * the kind, its tally bucket and the total, or the card would briefly claim a
   * reaction the database does not have. A refusal restores all three.
   */
  const react = useCallback(
    async (postId: string, pressed: FeedReaction | null) => {
      if (!viewerId) { showToast("Sign in to react to a whisper"); return; }
      if (reactionsInFlight.current.has(postId)) return;
      if (!isOnline()) { showToast("You're offline — reactions need a connection"); return; }

      const beforeKind = reactionRef.current[postId] ?? (likedRef.current[postId] ? "like" : null);
      const desired = pressed === null ? null : nextReaction(beforeKind, pressed);
      if (desired === beforeKind) return;

      reactionsInFlight.current.add(postId);
      const beforeLiked = Boolean(likedRef.current[postId]);
      const beforeCount = likeCounts[postId] ?? 0;
      const beforeTallies = reactionCounts[postId] ?? [];
      const total = Math.max(0, beforeCount + (desired ? (beforeKind ? 0 : 1) : -1));
      const buckets = new Map<FeedReaction, number>();
      for (const tally of beforeTallies) buckets.set(tally.kind, tally.count);
      if (beforeKind) buckets.set(beforeKind, Math.max(0, (buckets.get(beforeKind) ?? 0) - 1));
      if (desired) buckets.set(desired, (buckets.get(desired) ?? 0) + 1);
      const nextTallies = [...buckets.entries()]
        .filter(([, count]) => count > 0)
        .map(([kind, count]) => ({ kind, count }))
        .sort((a, b) => b.count - a.count);

      reactionRef.current = { ...reactionRef.current, [postId]: desired };
      setReaction(reactionRef.current);
      setReactionCounts((current) => ({ ...current, [postId]: nextTallies }));
      likedRef.current = { ...likedRef.current, [postId]: Boolean(desired) };
      setLiked(likedRef.current);
      setLikeCounts((current) => ({ ...current, [postId]: total }));
      vibrate();

      try {
        await writeFeedReaction(postId, viewerId, desired);
      } catch (error) {
        reactionRef.current = { ...reactionRef.current, [postId]: beforeKind };
        setReaction(reactionRef.current);
        setReactionCounts((current) => ({ ...current, [postId]: beforeTallies }));
        likedRef.current = { ...likedRef.current, [postId]: beforeLiked };
        setLiked(likedRef.current);
        setLikeCounts((current) => ({ ...current, [postId]: beforeCount }));
        showToast(safeErrorMessage(error));
      } finally {
        reactionsInFlight.current.delete(postId);
      }
    },
    [likeCounts, reactionCounts, showToast, viewerId]
  );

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
    void seedReactionTallies(rows.map((row) => row.id), viewer);
    const pendingIds = new Set(getIntents().filter(intent => intent.kind === FEED_LIKE_KIND && intent.ownerId === viewer).map(intent => intent.targetId));
    const retain = <T,>(value: Record<string, T>) => retainRecord(value, id => trackedIds.current.has(id) || pendingIds.has(id));
    setLiked(retain); setLikeCounts(retain); setReplyCounts(retain); setReposted(retain);
    setRepostCounts(retain); setImageStates(retain); setImageUris(retain);
    setPollChoices(retain); setPollCounts(retain); setSavedIds(retain);
    setReaction(retain); setReactionCounts(retain);

    setLiked((value) => {
      const merged = { ...value };
      for (const row of rows) {
        if (pendingIds.has(row.id)) continue;
        if (typeof row.viewer_liked === "boolean") merged[row.id] = row.viewer_liked;
      }
      return reuseRecord(value, merged);
    });
    setLikeCounts((value) => {
      const merged = { ...value };
      for (const row of rows) {
        if (pendingIds.has(row.id)) continue;
        if (typeof row.like_count === "number") merged[row.id] = row.like_count;
      }
      return reuseRecord(value, merged);
    });
    setReplyCounts((value) => {
      const merged = { ...value };
      Object.assign(merged, replyLedger.current!.seed(rows));
      return reuseRecord(value, merged);
    });
    setImageStates((value) => {
      const merged = { ...value };
      for (const row of rows) {
        if (row.has_image && !merged[row.id]) {
          merged[row.id] = row.author_id !== viewer && row.viewer_image_viewed ? "spent" : "locked";
        }
      }
      return reuseRecord(value, merged);
    });
    setPollChoices((value) => {
      const merged = { ...value };
      for (const row of rows) if (typeof row.viewer_vote === "number") merged[row.id] = row.viewer_vote;
      return reuseRecord(value, merged);
    });
    setPollCounts((value) => {
      const merged = { ...value };
      for (const row of rows) if (row.poll_counts) merged[row.id] = row.poll_counts;
      return reuseRecord(value, merged);
    });
    restorePendingLikes();
  }, [restorePendingLikes]);

  const markSaved = useCallback(async (rows: FeedPost[]) => {
    if (rows.length === 0) return;

    const ids = await fetchSavedIds(rows.map((row) => row.id));
    const known = areSavesAvailable();

    setSavesAvailable(known !== false);
    if (known !== true && ids.size === 0) return;

    setSavedIds((value) => {
      const merged = { ...value };
      for (const row of rows) merged[row.id] = ids.has(row.id);
      return merged;
    });
  }, []);

  const markReposts = useCallback(
    async (rows: FeedPost[]) => {
      if (rows.length === 0 || !viewerId) return;
      const states = await fetchRepostStates(
        rows.map((r) => r.id),
        viewerId
      );
      setRepostCounts((current) => {
        const next = { ...current };
        for (const row of rows) {
          if(repostsInFlight.current.has(row.id))continue;
          // Missing server state is unknown, never a locally persisted repost.
          if (states.counts[row.id] !== undefined) next[row.id] = states.counts[row.id];
          else if (areRepostsAvailable() === false) next[row.id] = 0;
        }
        return next;
      });
      /* Only persisted server rows confirm a repost. The local mirror responds
         immediately during a write, but an older database must not claim a
         successful repost when it has no table to retain one. */
      const serverTruth = areRepostsAvailable() === true && Boolean(viewerId);
      setReposted((current) => {
        const next = { ...current };
        for (const row of rows) {
          if (repostsInFlight.current.has(row.id)) continue;
          if(serverTruth && states.counts[row.id]===undefined)continue;
          const mine = serverTruth ? states.mine.has(row.id) : false;
          next[row.id] = mine;
          if (serverTruth) confirmServerRepost(row.id, mine);
        }
        return next;
      });
    },
    [viewerId]
  );

  useEffect(() => subscribeOwnPosts(event => {
    const update = replyLedger.current!.event(event);
    if (update) setReplyCounts(value => ({ ...value, [update.id]: update.count }));
  }), []);
  const noteReply = useCallback((parentPostId: string) => {
    const update = replyLedger.current!.event({kind:"created",post:{id:`local-${Date.now()}-${Math.random()}`,parent_post_id:parentPostId}});
    if (update) setReplyCounts(value => ({ ...value, [update.id]: update.count }));
  }, []);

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

      const wasLiked = Boolean(likedRef.current[post.id]);
      const currentCount = likeCounts[post.id] ?? 0;
      const optimistic = optimisticLike(currentCount, wasLiked);

      if (!hasPendingIntent(FEED_LIKE_KIND, post.id, viewerId)) {
        likeBaselineRef.current[post.id] = { liked: wasLiked, count: currentCount };
      }

      likedRef.current = { ...likedRef.current, [post.id]: optimistic.liked };
      setLiked((value) => ({ ...value, [post.id]: optimistic.liked }));
      setLikeCounts((value) => ({ ...value, [post.id]: optimistic.count }));
      vibrate("select");

      recordIntent(FEED_LIKE_KIND, post.id, optimistic.liked, viewerId);

    },
    [likeCounts, viewerId]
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
        likedRef.current = { ...likedRef.current, [postId]: liked };
        setLiked((value) => ({ ...value, [postId]: liked }));
        if (count !== undefined) setLikeCounts((value) => ({ ...value, [postId]: count }));
        showToast("Couldn't save that like.", { variant: "error" });
      }),
    [showToast]
  );

  /* A replayed/offline like can already exist on the server. The intent queue
     reports no-op writes here, including the real count, without rolling back
     the successful desired state. Never let an older result replace a newer tap
     or a result for a different signed-in account. */
  useEffect(() => onFeedLikeReconciled(({ postId, ownerId, desired, liked: serverLiked, count }) => {
    if (ownerId !== viewerId || likedRef.current[postId] !== desired) return;
    const fallbackCount = likeBaselineRef.current[postId]?.count;
    likedRef.current = { ...likedRef.current, [postId]: serverLiked };
    setLiked((current) => ({ ...current, [postId]: serverLiked }));
    setLikeCounts((current) => ({
      ...current, [postId]: count ?? fallbackCount ?? current[postId] ?? 0,
    }));
    delete likeBaselineRef.current[postId];
  }), [viewerId]);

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
      const was = Boolean(repostedRef.current[post.id]);

      /* 1. Flip now — local mirror, screen, count, haptic. The ref is updated
         synchronously so a second tap on the next frame reads the new state
         rather than the pre-first-tap one. */
      const next = flipLocalRepost(post.id);
      repostedRef.current = { ...repostedRef.current, [post.id]: next };
      setReposted((v) => ({ ...v, [post.id]: next }));
      setRepostCounts((v) => ({ ...v, [post.id]: Math.max(0, (v[post.id] ?? 0) + (next ? 1 : -1)) }));
      vibrate("select");

      /* 2. Then tell the server. */
      repostsInFlight.current.add(post.id);
      try {
        const serverState = await toggleRepostRow(post.id, viewerId, was);
        if (serverState === null) {
          throw new Error("Reposts are temporarily unavailable. Try again later.");
        }
        confirmServerRepost(post.id, serverState);
        setReposted((v) => ({ ...v, [post.id]: serverState }));
        /* The click already moved the count by the flip's own delta. If the
           server landed somewhere else — another device got there first, or the
           RPC was a no-op — take that delta back before trusting the answer. */
        if (serverState !== next) {
          setRepostCounts((v) => ({
            ...v,
            [post.id]: Math.max(0, (v[post.id] ?? 0) + (was ? 1 : -1)),
          }));
        }
        if (serverState !== was) {
          showToast(serverState ? "Reposted." : "Repost removed.", { variant: "subtle" });
        }
      } catch (err) {
        /* Roll the click back — the row must not keep a state the server never
           accepted, and the local mirror is repaired with it. */
        confirmServerRepost(post.id, was);
        setReposted((v) => ({ ...v, [post.id]: was }));
        setRepostCounts((v) => ({ ...v, [post.id]: Math.max(0, (v[post.id] ?? 0) + (was ? 1 : -1)) }));
        const msg = err instanceof Error ? err.message : "Couldn't repost that.";
        showToast(msg, { variant: "error" });
      } finally {
        repostsInFlight.current.delete(post.id);
      }
    },
    [showToast, viewerId]
  );

  const vote = useCallback(
    async (post: FeedPost, optionIndex: number) => {
      if (!viewerId || pollPending[post.id]) return;
      if (!isOnline()) { showToast("Connect to vote in this poll.", { variant: "subtle" }); return; }
      /* The RPC is an upsert, so a second tap cannot double a vote — but its
         response would overwrite the option the first tap just chose. */
      if (!voteWrites.begin(post.id)) return;

      const previous = pollChoices[post.id] ?? null;
      const previousCounts = [...(pollCounts[post.id] ?? post.poll_counts ?? [])];
      setPollPending((value) => ({ ...value, [post.id]: true }));
      setPollChoices((value) => ({ ...value, [post.id]: optionIndex }));
      setPollCounts((value) => ({
        ...value,
        [post.id]: optimisticVote(value[post.id] ?? post.poll_counts ?? [], previous, optionIndex),
      }));
      vibrate("select");

      try {
        const { error } = await supabase.rpc("vote_public_feed_poll", {
          p_post_id: post.id,
          p_option_index: optionIndex,
        });

        if (error) {
          setPollChoices((value) => {
            const next = { ...value };
            if (previous === null) delete next[post.id];
            else next[post.id] = previous;
            return next;
          });
          setPollCounts((value) => ({ ...value, [post.id]: previousCounts }));
          showToast("Couldn't record that vote.", { variant: "error" });
        } else {
          showToast("Vote recorded", { variant: "subtle" });
        }
      } finally {
        /* The latch is released even when the write threw, so a dropped socket
           cannot leave a poll permanently untappable. */
        voteWrites.end(post.id);
        setPollPending((value) => ({ ...value, [post.id]: false }));
      }
    },
    [pollChoices, pollCounts, pollPending, showToast, viewerId]
  );

  const openPhoto = useCallback(
    async (post: FeedPost) => {
      if (!session?.access_token) return;
      if (!isOnline()) { showToast("Connect to open a view-once photo.", { variant: "subtle" }); return; }
      // The existing authenticated route exempts authors from consuming a view.
      if (post.send_state || photoRequests.current.has(post.id)) return;
      const owner = viewerId;
      photoRequests.current.add(post.id);

      setImageStates((value) => ({ ...value, [post.id]: "loading" }));
      const result = await claimFeedPhoto(post.id, session.access_token).finally(() => photoRequests.current.delete(post.id));
      if (photoScope.current !== owner || !isActive()) return;

      if ("error" in result) {
        setImageStates((value) => ({ ...value, [post.id]: "unavailable" }));
        showToast(safeErrorMessage(result.error), { variant: "error" });
        return;
      }

      setImageUris((value) => ({ ...value, [post.id]: result.uri }));
      setImageStates((value) => ({ ...value, [post.id]: "spent" }));
    },
    [session?.access_token, showToast, viewerId, isActive]
  );

  const toggleSaved = useCallback(
    async (post: FeedPost): Promise<boolean | null> => {
      if (!isOnline()) { showToast("Connect to change saved posts.", { variant: "subtle" }); return null; }
      /* A save is a toggle on the server, so two taps that both read the same
         pre-tap state do not undo each other — they repeat it. Ignore the second
         tap while the first is still writing. */
      if (!saveWrites.begin(post.id)) return null;

      const wasSaved = Boolean(savedIdsRef.current[post.id]);
      savedIdsRef.current = { ...savedIdsRef.current, [post.id]: !wasSaved };
      setSavedIds((value) => ({ ...value, [post.id]: !wasSaved }));
      vibrate("select");

      try {
        const nowSaved = await toggleSave(post.id);

        if (nowSaved === null) {
          setSavesAvailable(false);
          savedIdsRef.current = { ...savedIdsRef.current, [post.id]: wasSaved };
          setSavedIds((value) => ({ ...value, [post.id]: wasSaved }));
          return null;
        }

        savedIdsRef.current = { ...savedIdsRef.current, [post.id]: nowSaved };
        setSavedIds((value) => ({ ...value, [post.id]: nowSaved }));
        showToast(nowSaved ? "Saved — it's in your saved posts." : "Removed from saved.", {
          variant: "subtle",
        });
        return nowSaved;
      } catch {
        savedIdsRef.current = { ...savedIdsRef.current, [post.id]: wasSaved };
        setSavedIds((value) => ({ ...value, [post.id]: wasSaved }));
        showToast("Couldn't save that whisper.", { variant: "error" });
        return wasSaved;
      } finally {
        saveWrites.end(post.id);
      }
    },
    [saveWrites, showToast]
  );

  /* ---------------------------------------------------------------------
     Live social counters.

     The phone had no realtime path at all: every number in the analytics
     sheet was whatever the last fetch returned, so a like or a repost made
     anywhere else — or by this reader on another device — only appeared
     after a manual refresh. X's sheet moves while you are looking at it, and
     the web feed already subscribes to the same two tables; this is the same
     rule on the same events.

     Likes are applied as a delta (the row's own count is seeded from the
     post, and a like is always one row). Reposts are re-read from the table
     instead, because two out-of-order events would drift a +/- tally and a
     count nobody can trust is worse than one that lags by a round trip.
     ------------------------------------------------------------------ */
  const syncRepost = useCallback(
    async (postId: string) => {
      if (!viewerId || !isActive() || !trackedIds.current.has(postId) || repostsInFlight.current.has(postId) || repostReads.current.has(postId)) return;
      repostReads.current.add(postId);
      const states = await fetchRepostStates([postId], viewerId).finally(() => repostReads.current.delete(postId));
      if (areRepostsAvailable() !== true || states.counts[postId]===undefined) return;
      setRepostCounts((value) => ({ ...value, [postId]: states.counts[postId] ?? 0 }));
      const mine = states.mine.has(postId);
      repostedRef.current = { ...repostedRef.current, [postId]: mine };
      setReposted((value) => ({ ...value, [postId]: mine }));
      confirmServerRepost(postId, mine);
    },
    [viewerId]
  );

  useFocusEffect(useCallback(() => {
    if (!viewerId) return;

    const channel = supabase
      .channel(subscriptionTopic("feed-social"))
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "public_feed_posts" }, payload => {
        const row = payload.new as { id: string; parent_post_id?: string; author_id?: string };
        if (!row.parent_post_id || row.author_id === viewerId || !trackedIds.current.has(row.parent_post_id) || !isActive()) return;
        const update = replyLedger.current!.event({kind:"created",post:row});
        if (update) setReplyCounts(value => ({ ...value, [update.id]: update.count }));
      })
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "public_feed_likes" },
        (payload) => {
          const row = payload.new as { post_id?: string; user_id?: string };
          /* My own like is already counted by the optimistic tap. */
          if (!row?.post_id || row.user_id === viewerId || !isActive() || !trackedIds.current.has(row.post_id)) return;
          const id = row.post_id;
          setLikeCounts((value) => ({ ...value, [id]: (value[id] ?? 0) + 1 }));
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "public_feed_likes" },
        (payload) => {
          const row = payload.old as { post_id?: string; user_id?: string };
          if (!row?.post_id || row.user_id === viewerId || !isActive() || !trackedIds.current.has(row.post_id)) return;
          const id = row.post_id;
          setLikeCounts((value) => ({ ...value, [id]: Math.max(0, (value[id] ?? 0) - 1) }));
        }
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "public_feed_reposts" },
        (payload) => {
          const row = payload.new as { post_id?: string };
          if (row?.post_id) void syncRepost(row.post_id);
        }
      )
      .on(
        "postgres_changes",
        { event: "DELETE", schema: "public", table: "public_feed_reposts" },
        (payload) => {
          /* (post_id, user_id) is the primary key, so `old` identifies the post
             without FULL replica identity. */
          const row = payload.old as { post_id?: string };
          if (row?.post_id) void syncRepost(row.post_id);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [viewerId, syncRepost]));

  return {
    liked,
    likeCounts,
    reaction,
    reactionCounts,
    react,
    seedReactionTallies,
    replyCounts,
    reposted,
    repostCounts,
    imageStates,
    imageUris,
    pollCounts,
    pollChoices,
    pollPending,
    savedIds,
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
  };
}


