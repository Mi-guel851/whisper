"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { useToast } from "@/components/ToastProvider";
import { copyText } from "@/lib/clipboard";
import {
  buildPostTree,
  FEED_TOPICS,
  rankFeedPosts,
  topicMeta,
  type FeedLike,
  type FeedPost,
  type FeedPostNode,
  type FeedSort,
} from "@/lib/feed";
import { fetchFeedPage, fetchLikes, votePoll } from "@/lib/feedApi";
import { optimisticVote } from "@/lib/feedState";
import { HAPTIC, vibrate } from "@/lib/haptics";
import { requireOnline } from "@/lib/offline";
import { publicPostUrl } from "@/lib/postUrl";
import { supabase } from "@/lib/supabase/client";
import { peekSwr, writeSwr, swrFresh, swrKey } from "@/lib/swrCache";
import type { DashboardTopic } from "./types";

/* The redesigned home shows a real first page of the feed, not a teaser:
   twenty roots, newest first, kept live by the realtime channel below. */
const DASHBOARD_FEED_SIZE = 20;

function likeMaps(rows: FeedPost[], likes: FeedLike[], myId: string) {
  const counts: Record<string, number> = {};
  const mine: Record<string, boolean> = {};
  const authoritative = new Set<string>();

  for (const row of rows) {
    if (typeof row.like_count === "number") {
      counts[row.id] = row.like_count;
      authoritative.add(row.id);
    }
    if (row.viewer_liked) mine[row.id] = true;
  }
  for (const like of likes) {
    if (!authoritative.has(like.post_id)) {
      counts[like.post_id] = (counts[like.post_id] ?? 0) + 1;
    }
    if (like.user_id === myId) mine[like.post_id] = true;
  }
  return { counts, mine };
}

export function useDashboardFeed(myId: string) {
  const { showToast } = useToast();
  /* "Public feed" on the home reads newest-first (created_at desc); the
     scope dropdown that will replace this default is still a placeholder. */
  const [sort, setSort] = useState<FeedSort>("new");
  /* SWR seed: home feed paints instantly on revisit; fresh (<30s) skips
     the feed page + likes queries, realtime prepends keep it live. */
  const [seed] = useState(() =>
    peekSwr<{ posts: FeedPostNode[]; likeCount: Record<string, number>; liked: Record<string, boolean> }>(
      swrKey(myId, "dashboard-feed")
    )
  );
  const [posts, setPosts] = useState<FeedPostNode[]>(seed?.value.posts ?? []);
  const [likeCount, setLikeCount] = useState<Record<string, number>>(seed?.value.likeCount ?? {});
  const [liked, setLiked] = useState<Record<string, boolean>>(seed?.value.liked ?? {});
  const [loading, setLoading] = useState(!seed);
  const [refreshing, setRefreshing] = useState(false);
  const [pollCounts, setPollCounts] = useState<Record<string, number[]>>({});
  const [pollChoice, setPollChoice] = useState<Record<string, number>>({});
  const [pollPending, setPollPending] = useState<Record<string, boolean>>({});
  const requestVersion = useRef(0);
  const likedRef = useRef(liked);
  const pollPendingRef = useRef<Record<string, boolean>>({});
  /* The choice and tallies the next tap reads, written synchronously on every
     tap so the optimistic step and its rollback start from the state the
     previous tap produced. */
  const pollChoiceRef = useRef<Record<string, number>>({});
  const pollCountsRef = useRef<Record<string, number[]>>({});
  const postsRef = useRef(posts);

  useEffect(() => {
    likedRef.current = liked;
  }, [liked]);

  useEffect(() => {
    pollChoiceRef.current = pollChoice;
  }, [pollChoice]);

  useEffect(() => {
    pollCountsRef.current = pollCounts;
  }, [pollCounts]);

  useEffect(() => {
    postsRef.current = posts;
  }, [posts]);

  const load = useCallback(async (quiet = false) => {
    if (!quiet) {
      const cached = peekSwr<{ posts: FeedPostNode[]; likeCount: Record<string, number>; liked: Record<string, boolean> }>(swrKey(myId, "dashboard-feed"));
      if (cached && swrFresh(cached, "page")) {
        setPosts(cached.value.posts);
        setLikeCount(cached.value.likeCount);
        setLiked(cached.value.liked);
        setLoading(false);
        return;
      }
    }
    const version = ++requestVersion.current;
    if (!quiet) setLoading(true);
    else setRefreshing(true);

    try {
      const response = await fetchFeedPage({ sort, topic: null, search: "" }, 0, DASHBOARD_FEED_SIZE);
      if (version !== requestVersion.current) return;

      let roots: FeedPostNode[];
      let maps: { counts: Record<string, number>; mine: Record<string, boolean> };
      if (response.mode === "rpc") {
        roots = response.rows
          .filter((post) => !post.parent_post_id)
          .map((post) => ({ ...post, children: [] }));
        maps = likeMaps(response.rows, [], myId);
        setLikeCount(maps.counts);
        setLiked(maps.mine);
      } else {
        const likes = await fetchLikes(response.rows.map((post) => post.id));
        if (version !== requestVersion.current) return;
        const likesByPost = likes.reduce<Record<string, FeedLike[]>>((all, like) => {
          (all[like.post_id] ||= []).push(like);
          return all;
        }, {});
        roots = rankFeedPosts(buildPostTree(response.rows), sort, { likesByPost, myId });
        maps = likeMaps(response.rows, likes, myId);
        setLikeCount(maps.counts);
        setLiked(maps.mine);
      }
      const nextPosts = roots.slice(0, DASHBOARD_FEED_SIZE);
      setPosts(nextPosts);
      writeSwr(swrKey(myId, "dashboard-feed"), { posts: nextPosts, likeCount: maps.counts, liked: maps.mine });
    } catch (error) {
      console.warn("Dashboard community feed failed:", error);
      if (!quiet) showToast("The community feed couldn't load. Please try again.");
    } finally {
      if (version === requestVersion.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [myId, showToast, sort]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const toggleLike = useCallback(async (postId: string) => {
    if (!myId || !requireOnline(showToast, "Liking a whisper")) return;

    const wasLiked = Boolean(likedRef.current[postId]);
    const nextLiked = { ...likedRef.current, [postId]: !wasLiked };
    likedRef.current = nextLiked;
    setLiked(nextLiked);
    setLikeCount((current) => ({
      ...current,
      [postId]: Math.max(0, (current[postId] ?? 0) + (wasLiked ? -1 : 1)),
    }));
    vibrate(HAPTIC.tap);

    const result = wasLiked
      ? await supabase.from("public_feed_likes").delete().eq("post_id", postId).eq("user_id", myId)
      : await supabase.from("public_feed_likes").insert({ post_id: postId, user_id: myId });

    if (!result.error) return;

    likedRef.current = { ...likedRef.current, [postId]: wasLiked };
    setLiked(likedRef.current);
    setLikeCount((current) => ({
      ...current,
      [postId]: Math.max(0, (current[postId] ?? 0) + (wasLiked ? 1 : -1)),
    }));
    showToast("That like didn't go through. Please try again.");
  }, [myId, showToast]);

  /* Poll voting moves on the tap: the viewer's own step (old option −1, new
     option +1) is knowable locally, exactly as the full feed and the native
     app do it. The shared RPC's authoritative totals replace the estimate
     when they land, and a refusal restores the captured choice and counts.
     The pending spinner on the card stays — it marks the write in flight. */
  const vote = useCallback(async (postId: string, optionIndex: number) => {
    if (!myId || !requireOnline(showToast, "Voting in a poll")) return;
    if (pollPendingRef.current[postId]) return;

    /* The maps are seeded lazily (the card falls back to the post's own
       `poll_counts`/`viewer_vote`), so the optimistic step starts from
       whichever the tap actually found — map entry first, post row second.
       Rollback restores the MAP entries, handing the card back to that same
       fallback. */
    const post = postsRef.current.find((row) => row.id === postId);
    const previousChoice = pollChoiceRef.current[postId] ?? null;
    const previousCounts = pollCountsRef.current[postId] ?? null;
    const baseChoice = previousChoice ?? post?.viewer_vote ?? null;
    const baseCounts = previousCounts ?? post?.poll_counts ?? null;
    const optimisticCounts = optimisticVote(baseCounts, baseChoice, optionIndex);

    pollPendingRef.current = { ...pollPendingRef.current, [postId]: true };
    setPollPending({ ...pollPendingRef.current });
    pollChoiceRef.current = { ...pollChoiceRef.current, [postId]: optionIndex };
    pollCountsRef.current = { ...pollCountsRef.current, [postId]: optimisticCounts };
    setPollChoice({ ...pollChoiceRef.current });
    setPollCounts({ ...pollCountsRef.current });
    vibrate(HAPTIC.tap);

    try {
      const result = await votePoll(postId, optionIndex);
      if ("error" in result) {
        const restoredChoice = { ...pollChoiceRef.current };
        if (previousChoice === null) delete restoredChoice[postId];
        else restoredChoice[postId] = previousChoice;
        const restoredCounts = { ...pollCountsRef.current };
        if (previousCounts === null) delete restoredCounts[postId];
        else restoredCounts[postId] = previousCounts;
        pollChoiceRef.current = restoredChoice;
        pollCountsRef.current = restoredCounts;
        setPollChoice(restoredChoice);
        setPollCounts(restoredCounts);
        showToast(result.error);
      } else {
        pollChoiceRef.current = { ...pollChoiceRef.current, [postId]: optionIndex };
        pollCountsRef.current = { ...pollCountsRef.current, [postId]: result.counts };
        setPollChoice({ ...pollChoiceRef.current });
        setPollCounts({ ...pollCountsRef.current });
      }
    } finally {
      pollPendingRef.current = { ...pollPendingRef.current, [postId]: false };
      setPollPending({ ...pollPendingRef.current });
    }
  }, [myId, showToast]);

  const sharePost = useCallback(async (post: FeedPost) => {
    const url = publicPostUrl(post.id);
    if (typeof navigator.share === "function") {
      try {
        await navigator.share({ title: "Whisper", text: post.body, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
      }
    }
    const copied = await copyText(url);
    showToast(copied ? "Whisper link copied" : "Couldn't copy that Whisper link.", copied ? { variant: "subtle" } : undefined);
  }, [showToast]);

  /* One row per publish, anywhere: a new root whisper prepends itself the
     moment the database commits it. `load` stays the authority on shape — the
     payload row is merged over a minimal skeleton and the list dedupes by id
     on the way in. */
  const prependPost = useCallback((post: FeedPost) => {
    if (post.parent_post_id) return;
    setPosts((current) => {
      if (current.some((row) => row.id === post.id)) return current;
      return [{ ...post, children: [] }, ...current].slice(0, DASHBOARD_FEED_SIZE);
    });
  }, []);

  useEffect(() => {
    const channel = supabase
      .channel("dashboard-feed-live")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "public_feed_posts" },
        (payload) => {
          const row = payload.new as FeedPost | null;
          if (!row?.id || !row.body || !row.created_at) return;
          prependPost(row);
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [prependPost]);

  const topics = useMemo<DashboardTopic[]>(() => {
    const activity = new Map<string, number>();
    for (const post of posts) {
      if (!post.topic) continue;
      const engagement = 1 + (likeCount[post.id] ?? post.like_count ?? 0) + (post.reply_count ?? 0);
      activity.set(post.topic, (activity.get(post.topic) ?? 0) + engagement);
    }
    return [...activity.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([key, value]) => {
        const meta = topicMeta(key) ?? FEED_TOPICS.find((entry) => entry.key === key);
        return { key, label: meta?.label ?? key, emoji: meta?.emoji ?? "✦", activity: value };
      });
  }, [posts, likeCount]);

  return {
    myId,
    sort,
    setSort,
    posts,
    likeCount,
    liked,
    pollCounts,
    pollChoice,
    pollPending,
    loading,
    refreshing,
    refresh: () => load(true),
    toggleLike,
    vote,
    sharePost,
    prependPost,
    topics,
  };
}

export type DashboardFeedController = ReturnType<typeof useDashboardFeed>;
