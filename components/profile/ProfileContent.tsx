"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Pin } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { getCachedSession } from "@/lib/supabase/session";
import { Skeleton } from "@/components/Skeleton";
import { useToast } from "@/components/ToastProvider";
import { useRouter } from "next/navigation";
import FeedPostCard from "@/components/feed/FeedPostCard";
import FeedPostMenu from "@/components/feed/FeedPostMenu";
import FeedShareSheet, { feedPostUrl } from "@/components/feed/FeedShareSheet";
import FeedReportSheet from "@/components/feed/FeedReportSheet";
import ConfirmDialog from "@/components/ConfirmDialog";
import type { FeedController, FeedImageState } from "@/components/feed/types";
import type { FeedPost, FeedPostNode } from "@/lib/feed";
import {
  fetchRepostStates,
  fetchSavedIds,
  toggleRepost as writeRepost,
  toggleSave,
} from "@/lib/feedApi";
import { readPostLikeSnapshot, writeFeedLike } from "@/lib/feedLikes";
import { copyText } from "@/lib/clipboard";
import { blockUser } from "@/lib/blocks";
import { submitUserReport, type UserReportReason } from "@/lib/userReports";
import { safeErrorMessage } from "@/lib/safeErrorMessage";
import { ordinaryPhotoUrl } from "@/lib/feedPhotoMode";
import { useVerifiedUsers } from "@/lib/useVerifiedUsers";
import {
  MAX_PROFILE_PINS,
  PIN_MARKER,
  loadProfilePins,
  pinPost,
  unpinPost,
} from "@/lib/profilePins";
import CoinChestIllustration from "@/components/profile/CoinChestIllustration";
import {
  peekProfileCache,
  profileCacheFresh,
  revalidateProfileCache,
  writeProfileCache,
} from "@/lib/profilePageCache";

/* --------------------------------------------------------------------------
 * Profile content: the tab bar plus the X-style single-column timeline.
 *
 * Tabs: Whispers | Replies | Saved | Media
 *   whispers — root posts, pinned first (oldest pin leads), then newest first
 *   replies  — threaded replies, same timeline silhouette
 *   saved    — private to the owner; other users see an honest locked panel
 *   media    — photo posts in a three-column media grid (media wants density;
 *              the reading timeline deliberately does not)
 *
 * WHY THE FEED'S OWN CARD RENDERS HERE
 *
 * The two-column card grid made a profile read as a gallery of disconnected
 * slabs: clipped bodies, no author header, no actions, uneven heights. A
 * profile timeline is the feed's own presentation problem — one post per row,
 * header / body / media / action bar — and `FeedPostCard` already solves it
 * with real like, repost, reply, view, bookmark and share behaviour behind a
 * `FeedController`. Building a second card for the profile would mean a
 * second set of state that could disagree with the feed's, so this page
 * builds a controller (the saved-posts page proves the pattern) and lets the
 * timeline be the same card the feed renders, in one column.
 *
 * Data still comes from the `profile_posts_for` definer RPC (whispers /
 * replies / media) and `public_feed_saves` for the owner's Saved tab — the
 * table's RLS keeps it invisible to everyone else. Counts and viewer states
 * arrive in one chunked side-effect per page, exactly as the feed hydrates
 * them, so nothing on screen is a fabricated metric.
 * ------------------------------------------------------------------------ */

type TabKey = "whispers" | "replies" | "saved" | "media";

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: "whispers", label: "Whispers" },
  { key: "replies", label: "Replies" },
  { key: "saved", label: "Saved" },
  { key: "media", label: "Media" },
];

const PAGE_SIZE = 24;

type PostRow = {
  author_id?: string;
  expires_at?: string;
  profile_reposted?: boolean;
  quote_post_id?: string|null;
  quoted_post?: Pick<FeedPost,"id"|"author_id"|"body"|"created_at"|"expires_at">|null;
  id: string;
  body: string;
  created_at: string;
  view_count: number | null;
  parent_post_id: string | null;
  has_image: boolean | null;
};

type Identity = {
  id: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
};

/* Session snapshot per profile+tab (lib/profilePageCache.ts): revisiting
   the profile — or switching back to a tab — paints the last rows and
   counts instantly instead of replaying skeleton + RPC + engagement
   queries. Fresh snapshots skip the network; stale ones revalidate
   silently behind the painted rows. */
type ContentSnapshot = {
  rows: (PostRow & { author_id?: string })[];
  hasMore: boolean;
  likeCount: Record<string, number>;
  liked: Record<string, boolean>;
  replyCounts: Record<string, number>;
  repostCount: Record<string, number>;
  reposted: Record<string, boolean>;
  savedIds: string[] | null;
};
const contentKey = (profileId: string, tab: TabKey) =>
  `profile-content:${profileId}:${tab}`;

type ProfileContentProps = {
  profileId: string;
  /** The signed-in viewer, or null for anonymous visitors. */
  myId: string | null;
  /** Own profile — unlocks the real Saved tab and the owner's menu actions. */
  isOwn: boolean;
};

export default function ProfileContent(props: ProfileContentProps) {
  if (!props.myId || props.myId !== props.profileId) {
    return <p className="py-8 text-center text-sm text-[var(--theme-text-muted)]">Profile posts are visible only to their author.</p>;
  }
  return <OwnerProfileContent {...props} />;
}

function OwnerProfileContent({ profileId, myId, isOwn }: ProfileContentProps) {
  const { showToast } = useToast();
  const router = useRouter();
  /* Last tab + its rows seed synchronously on revisit. */
  const [seed] = useState(() => {
    const lastTab =
      peekProfileCache<TabKey>(`profile-content-tab:${profileId}`)?.value ??
      "whispers";
    return {
      tab: lastTab,
      snapshot: peekProfileCache<ContentSnapshot>(contentKey(profileId, lastTab))
        ?.value,
    };
  });
  const [tab, setTab] = useState<TabKey>(seed.tab);
  const [rows, setRows] = useState<(PostRow & { author_id?: string })[]>(
    seed.snapshot?.rows ?? []
  );
  const [loaded, setLoaded] = useState(Boolean(seed.snapshot));
  const [loadingMore, setLoadingMore] = useState(false);
  const loadingMoreRef = useRef(false);
  const [hasMore, setHasMore] = useState(seed.snapshot?.hasMore ?? false);
  const [error, setError] = useState(false);

  /* Hydrated per page: real counts and this viewer's own states. */
  const [likeCount, setLikeCount] = useState<Record<string, number>>(seed.snapshot?.likeCount ?? {});
  const [liked, setLiked] = useState<Record<string, boolean>>(seed.snapshot?.liked ?? {});
  const [replyCounts, setReplyCounts] = useState<Record<string, number>>(seed.snapshot?.replyCounts ?? {});
  const [repostCount, setRepostCount] = useState<Record<string, number>>(seed.snapshot?.repostCount ?? {});
  const [reposted, setReposted] = useState<Record<string, boolean>>(seed.snapshot?.reposted ?? {});
  const [savedIds, setSavedIds] = useState<ReadonlySet<string> | null>(seed.snapshot?.savedIds ? new Set(seed.snapshot.savedIds) : null);
  const [imageState, setImageState] = useState<Record<string, FeedImageState>>({});

  /* Author identity per post: the subject for their own tabs, mixed authors
     on the Saved tab. One chunked profiles read per page. */
  const [identities] = useState<Record<string, Identity>>({});

  /* Pins: oldest pin first, rendered above the rest of the timeline. */
  const [pinSeed] = useState(
    () =>
      peekProfileCache<{ postIds: string[]; available: boolean }>(
        `profile-pins:${profileId}`
      )?.value
  );
  const [pinIds, setPinIds] = useState<string[]>(pinSeed?.postIds ?? []);
  const [pinsAvailable, setPinsAvailable] = useState(pinSeed?.available ?? true);

  /* Page-level sheets — one menu / share / report / confirm for the whole
     timeline, never one portal per row. */
  const [menuPost, setMenuPost] = useState<FeedPost | null>(null);
  const [sharePost, setSharePost] = useState<FeedPost | null>(null);
  const [reportPost, setReportPost] = useState<FeedPost | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<FeedPost | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoViewOnce, setPhotoViewOnce] = useState(true);

  const isVerified = useVerifiedUsers(useMemo(
    () => [profileId, myId, ...Object.keys(identities)],
    [profileId, myId, identities]
  ));
  const objectUrl = useRef<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  const savedLocked = tab === "saved" && !isOwn;

  /* ── page loads ─────────────────────────────────────────────────────── */
  useEffect(() => {
    if (savedLocked) return;
    const key = contentKey(profileId, tab);
    const cached = peekProfileCache<ContentSnapshot>(key);
    if (profileCacheFresh(cached)) return;
    let alive = true;

    /* Silent, deduped revalidation: seeded rows stay painted; only a
       cold load (nothing cached) ever shows the skeleton, and a failed
       revalidate never blanks rows already on screen. */
    void revalidateProfileCache(key, async () => {
      const result =
        tab === "saved" ? await loadSavedPage(profileId, 0) : await loadRpcPage(tab, profileId, 0);
      if (result.error) throw new Error("profile content load failed");
      const previous = peekProfileCache<ContentSnapshot>(key)?.value;
      /* Paginated deeper than page one last visit: keep the deeper rows
         (and the scroll they support) unless the head changed. */
      const keepDeeper =
        previous &&
        previous.rows.length > result.rows.length &&
        previous.rows[0]?.id === result.rows[0]?.id;
      return {
        rows: keepDeeper ? previous.rows : result.rows,
        hasMore: keepDeeper ? previous.hasMore : result.hasMore,
        likeCount: previous?.likeCount ?? {},
        liked: previous?.liked ?? {},
        replyCounts: previous?.replyCounts ?? {},
        repostCount: previous?.repostCount ?? {},
        reposted: previous?.reposted ?? {},
        savedIds: previous?.savedIds ?? null,
      } satisfies ContentSnapshot;
    })
      .then((snapshot) => {
        if (!alive) return;
        setRows(snapshot.rows);
        setHasMore(snapshot.hasMore);
        setError(false);
        setLoaded(true);
      })
      .catch(() => {
        if (!alive) return;
        if (!cached?.value) {
          setRows([]);
          setError(true);
          setHasMore(false);
        }
        setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, [tab, profileId, savedLocked]);

  /* Pins for the profile's subject — the timeline opens with them. */
  useEffect(() => {
    const key = `profile-pins:${profileId}`;
    if (profileCacheFresh(peekProfileCache(key))) return;
    let alive = true;
    void revalidateProfileCache(key, () => loadProfilePins(profileId)).then((pins) => {
      if (!alive) return;
      setPinIds(pins.postIds);
      setPinsAvailable(pins.available);
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [profileId]);

  /* Counts + viewer states for whatever is on screen. Chunked head-style
     reads, aggregated client-side, so a large page never exceeds PostgREST's
     `.in()` cap and no count on screen is invented. */
  useEffect(() => {
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return;
    const cached = peekProfileCache<ContentSnapshot>(contentKey(profileId, tab));
    if (
      profileCacheFresh(cached) &&
      cached?.value.rows.length === ids.length &&
      cached.value.rows.every((row, index) => row.id === ids[index]) &&
      Object.keys(cached.value.likeCount).length > 0
    ) {
      return;
    }
    let alive = true;

    async function run() {
      const nextLikes: Record<string, number> = {};
      const nextReplies: Record<string, number> = {};
      const nextLiked: Record<string, boolean> = {};

      for (let start = 0; start < ids.length; start += 200) {
        const chunk = ids.slice(start, start + 200);
        const [likeResult, replyResult, myLikeResult] = await Promise.all([
          supabase.from("public_feed_likes").select("post_id,user_id").in("post_id", chunk),
          supabase.from("public_feed_posts").select("id,parent_post_id").in("parent_post_id", chunk),
          myId
            ? supabase.from("public_feed_likes").select("post_id").in("post_id", chunk).eq("user_id", myId)
            : Promise.resolve({ data: [] as Array<{ post_id: string }> }),
        ]);
        for (const row of (likeResult.data ?? []) as Array<{ post_id: string }>) {
          nextLikes[row.post_id] = (nextLikes[row.post_id] ?? 0) + 1;
        }
        for (const row of (myLikeResult.data ?? []) as Array<{ post_id: string }>) {
          nextLiked[row.post_id] = true;
        }
        for (const row of (replyResult.data ?? []) as Array<{ id: string; parent_post_id: string | null }>) {
          if (row.parent_post_id) nextReplies[row.parent_post_id] = (nextReplies[row.parent_post_id] ?? 0) + 1;
        }
      }

      const reposts = await fetchRepostStates(ids, myId ?? "");
      const saved = myId ? await fetchSavedIds(ids).catch(() => null) : null;

      if (!alive) return;
      setLikeCount(nextLikes);
      setLiked(nextLiked);
      setReplyCounts(nextReplies);
      setRepostCount(reposts.counts);
      const mine: Record<string, boolean> = {};
      reposts.mine.forEach((id) => {
        mine[id] = true;
      });
      setReposted(mine);
      setSavedIds(myId ? saved : null);
    }

    void run();
    return () => {
      alive = false;
    };
  }, [rows, myId, profileId, tab]);

  // Public profile cards resolve anonymous names in FeedPostCard. Never fetch
  // registered names/handles/avatar data for profile rows, including Saved.


  /* ── actions (optimistic, rollback on refusal) ──────────────────────── */
  const toggleLike = useCallback(
    async (postId: string) => {
      if (!myId) {
        router.push(`/public-feed?post=${encodeURIComponent(postId)}`);
        return;
      }
      const before = Boolean(liked[postId]);
      const beforeCount = likeCount[postId] ?? 0;
      setLiked((current) => ({ ...current, [postId]: !before }));
      setLikeCount((current) => ({ ...current, [postId]: Math.max(0, (current[postId] ?? 0) + (before ? -1 : 1)) }));
      try {
        const { changed } = await writeFeedLike(postId, myId, !before);
        if (!changed) {
          /* A no-op write (duplicate like, absent delete): re-read the truth
             instead of keeping a count the server did not move. */
          const snapshot = await readPostLikeSnapshot(postId, myId);
          if (snapshot) {
            setLikeCount((current) => ({ ...current, [postId]: snapshot.count }));
            setLiked((current) => ({ ...current, [postId]: snapshot.liked }));
          }
        }
      } catch (err) {
        setLiked((current) => ({ ...current, [postId]: before }));
        setLikeCount((current) => ({ ...current, [postId]: beforeCount }));
        showToast(safeErrorMessage(err, "Couldn't update that reaction."));
      }
    },
    [myId, liked, likeCount, router, showToast]
  );

  const toggleRepost = useCallback(
    async (postId: string) => {
      if (!myId) {
        router.push(`/public-feed?post=${encodeURIComponent(postId)}`);
        return;
      }
      const before = Boolean(reposted[postId]);
      setReposted((current) => ({ ...current, [postId]: !before }));
      setRepostCount((current) => ({ ...current, [postId]: Math.max(0, (current[postId] ?? 0) + (before ? -1 : 1)) }));
      try {
        await writeRepost(postId, myId, before);
      } catch (err) {
        setReposted((current) => ({ ...current, [postId]: before }));
        setRepostCount((current) => ({ ...current, [postId]: Math.max(0, (current[postId] ?? 0) + (before ? 1 : -1)) }));
        showToast(safeErrorMessage(err, "Couldn't update that repost."));
      }
    },
    [myId, reposted, router, showToast]
  );

  const toggleSavePost = useCallback(
    async (post: FeedPost) => {
      if (!myId) return;
      const before = savedIds?.has(post.id) ?? false;
      setSavedIds((current) => {
        const next = new Set(current ?? []);
        if (before) next.delete(post.id);
        else next.add(post.id);
        return next;
      });
      try {
        const nowSaved = await toggleSave(post.id);
        if (nowSaved === null) {
          setSavedIds((current) => current);
          return;
        }
        setSavedIds((current) => {
          const next = new Set(current ?? []);
          if (nowSaved) next.add(post.id);
          else next.delete(post.id);
          return next;
        });
      } catch {
        setSavedIds((current) => {
          const next = new Set(current ?? []);
          if (before) next.add(post.id);
          else next.delete(post.id);
          return next;
        });
        showToast("Couldn't update your saves.");
      }
    },
    [myId, savedIds, showToast]
  );

  const openThread = useCallback(
    (postId: string) => {
      router.push(`/public-feed?post=${encodeURIComponent(postId)}`);
    },
    [router]
  );

  const openImage = useCallback(
    async (postId: string) => {
      try {
        const session = await getCachedSession();
        if (!session) return;
        setImageState((current) => ({ ...current, [postId]: "loading" }));
        const res = await fetch("/api/feed/photo", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ postId }),
        });
        if (!res.ok) {
          setImageState((current) => ({
            ...current,
            [postId]: res.status === 404 ? "unavailable" : "spent",
          }));
          return;
        }
        const blob = await res.blob();
        setPhotoViewOnce(true);
        setPhotoUrl(URL.createObjectURL(blob));
        setImageState((current) => ({ ...current, [postId]: "spent" }));
      } catch {
        setImageState((current) => ({ ...current, [postId]: "locked" }));
        showToast("Network error");
      }
    },
    [showToast]
  );

  const closePhoto = useCallback(() => {
    setPhotoUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return null;
    });
  }, []);

  useEffect(() => () => {
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
  }, []);

  const copyLink = useCallback(
    async (post: FeedPost) => {
      const ok = await copyText(feedPostUrl(post.id));
      showToast(ok ? "Link copied" : "Couldn't copy that link.", { variant: ok ? "subtle" : undefined });
    },
    [showToast]
  );

  const togglePin = useCallback(
    async (post: FeedPost) => {
      if (!myId) return;
      if (!isVerified(myId)) {
        showToast("Pinning is available to Whisper Verified accounts.");
        return;
      }
      const isPinned = pinIds.includes(post.id);
      if (!isPinned && pinIds.length >= MAX_PROFILE_PINS) {
        showToast(`You can pin up to ${MAX_PROFILE_PINS} whispers.`);
        return;
      }
      /* Optimistic: the constraint trigger is the authority, and a refusal
         puts the list back exactly as it was. */
      setPinIds((current) => (isPinned ? current.filter((id) => id !== post.id) : [...current, post.id]));
      const result = isPinned ? { ok: await unpinPost(myId, post.id) } : await pinPost(myId, post.id);
      if (!result.ok) {
        setPinIds((current) => (isPinned ? [...current, post.id] : current.filter((id) => id !== post.id)));
        showToast(result.message?.includes("three") ? result.message : "Couldn't update your pins.");
        return;
      }
      showToast(isPinned ? "Unpinned." : "Pinned to your profile.", { variant: "subtle" });
    },
    [myId, pinIds, isVerified, showToast]
  );

  const confirmDelete = useCallback(async () => {
    if (!deleteTarget) return;
    setDeleteBusy(true);
    try {
      const { error: deleteError } = await supabase.rpc("delete_own_feed_post", {
        p_post_id: deleteTarget.id,
      });
      if (deleteError) throw deleteError;
      /* No stale row: the timeline drops it the same commit the server did. */
      setRows((current) => current.filter((row) => row.id !== deleteTarget.id));
      setPinIds((current) => current.filter((id) => id !== deleteTarget.id));
      showToast("Whisper deleted.", { variant: "subtle" });
    } catch (err) {
      showToast(safeErrorMessage(err, "Couldn't delete that whisper."));
    } finally {
      setDeleteBusy(false);
      setDeleteTarget(null);
    }
  }, [deleteTarget, showToast]);

  const reportSubmit = useCallback(
    async (post: FeedPost, reason: UserReportReason, details: string) => {
      if (!myId) return;
      setReportBusy(true);
      try {
        /* Reports name the AUTHOR, matching the moderation queue's shape; the
           post id rides in the details so moderators open the right row. */
        const result = await submitUserReport(
          myId,
          post.author_id,
          reason,
          details ? `${details}\nPost: ${post.id}` : `Post: ${post.id}`
        );
        if (!result.ok) throw new Error(result.error);
        setReportPost(null);
        showToast("Report sent. Moderators will review it.", { variant: "subtle" });
      } catch (err) {
        showToast(safeErrorMessage(err, "Couldn't send that report."));
      } finally {
        setReportBusy(false);
      }
    },
    [myId, showToast]
  );

  const blockAuthor = useCallback(
    async (post: FeedPost) => {
      if (!myId || post.author_id === myId) return;
      try {
        await blockUser(post.author_id);
        /* Their posts leave the timeline on the next load; the block itself
           is server-side and immediate for every other surface. */
        setRows((current) => current.filter((row) => (row.author_id ?? profileId) !== post.author_id));
        showToast("Blocked. They can't see you either.", { variant: "subtle" });
      } catch {
        showToast("Couldn't block that account.");
      }
    },
    [myId, profileId, showToast]
  );

  /* ── pagination: button + sentinel, no scroll reset, no flash ───────── */
  const loadMore = useCallback(async () => {
    if (loadingMoreRef.current || !hasMore) return;
    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const result =
        tab === "saved" ? await loadSavedPage(profileId, rows.length) : await loadRpcPage(tab, profileId, rows.length);
      if (!result.error) {
        /* Id-dedupe: a realtime insert or a retried page can otherwise hand the
           timeline a row it already has. */
        setRows((current) => {
          const seen = new Set(current.map((row) => row.id));
          return [...current, ...result.rows.filter((row) => !seen.has(row.id))];
        });
        setHasMore(result.hasMore);
      } else {
        showToast("Couldn't load more whispers.");
      }
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [hasMore, tab, profileId, rows.length, showToast]);

  useEffect(() => {
    const node = sentinelRef.current;
    if (!node || !hasMore || savedLocked) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) void loadMore();
      },
      { rootMargin: "600px 0px" }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [hasMore, loadMore, savedLocked]);

  /* ── rows → nodes ───────────────────────────────────────────────────── */
  const nodes = useMemo<FeedPostNode[]>(() => {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const toNode = (row: PostRow): FeedPostNode => {
      const authorId = authorIdFor(row, profileId);
      return {
        id: row.id,
        author_id: authorId,
        body: row.body || "",
        quote_post_id: row.quote_post_id ?? null,
        whisper_link: "",
        created_at: row.created_at,
        expires_at: row.expires_at ?? "",
        is_anonymous: true,
        author_display_name: null,
        author_username: null,
        author_avatar_url: null,
        parent_post_id: row.parent_post_id,
        view_count: row.view_count,
        has_image: row.has_image,
        like_count: likeCount[row.id] ?? 0,
        reply_count: replyCounts[row.id] ?? 0,
        repost_count: repostCount[row.id] ?? 0,
        viewer_liked: liked[row.id] ?? false,
        viewer_reposted: reposted[row.id] ?? false,
        author_verified: isVerified(authorId) || null,
        children: [],
      };
    };
    /* Pinned first, oldest pin leading, each exactly once; the rest newest
       first with the pinned ids removed so a pin never appears twice. */
    const pinnedNodes = pinIds
      .map((id) => byId.get(id))
      .filter((row): row is PostRow => Boolean(row))
      .map(toNode);
    const restNodes = rows.filter((row) => !pinIds.includes(row.id)).map(toNode);
    return [...pinnedNodes, ...restNodes];
  }, [rows, pinIds, identities, profileId, likeCount, replyCounts, repostCount, liked, reposted, isVerified]);

  const pinnedSet = useMemo(() => new Set(pinIds), [pinIds]);
  const profileReposts=useMemo(()=>new Set(rows.filter(row=>row.profile_reposted).map(row=>row.id)),[rows]);

  const controller: FeedController = useMemo(
    () => ({
      myId: myId ?? "",
      replyCost: 0,
      reducedMotion: true,
      likeCount,
      liked,
      repostCount,
      reposted,
      savedIds,
      quotes: Object.fromEntries(rows.filter(row=>row.quote_post_id && row.quoted_post).map(row=>[row.id,{
        ...row.quoted_post!,whisper_link:"",is_anonymous:true,author_username:null,author_display_name:null,author_avatar_url:null,
      }])),
      translateNonce: {},
      replyOpen: {},
      replyText: {},
      replyAnonymous: {},
      replySending: {},
      expanded: {},
      threadLoading: {},
      pollCounts: {},
      pollChoice: {},
      pollPending: {},
      imageState,
      onToggleLike: (postId) => void toggleLike(postId),
      onToggleRepost: (postId) => void toggleRepost(postId),
      onOpenRepost: (post) => void toggleRepost(post.id),
      onOpenAnalytics: (post) => openThread(post.id),
      onQuote: (post) => openThread(post.id),
      onToggleSave: (post) => void toggleSavePost(post),
      onToggleReplyBox: openThread,
      onReplyTextChange: () => {},
      onToggleReplyIdentity: () => {},
      onRequestSend: () => {},
      onToggleThread: openThread,
      onRequestDelete: (postId) => {
        const row = rows.find((entry) => entry.id === postId);
        if (row) setDeleteTarget(nodeToPost(row, authorIdFor(row, profileId), identities));
      },
      onShare: setSharePost,
      onVote: (postId) => openThread(postId),
      onOpenImage: (postId) => void openImage(postId),
      onOpenOrdinaryPhoto: (postId) => {
        setPhotoViewOnce(false);
        setPhotoUrl(ordinaryPhotoUrl(postId));
      },
      onOpenMenu: (post) => setMenuPost(post),
      /* Replies and threads live on the post's own page; the timeline never
         grows a second reply composer that could disagree with the feed's. */
      onOpenPost: openThread,
    }),
    [
      myId, likeCount, liked, repostCount, reposted, savedIds, imageState,
      toggleLike, toggleRepost, toggleSavePost, openThread, openImage, rows, identities, profileId,
    ]
  );

  /* Keep the session snapshot current with every paint (including local
     mutations: likes, deletes, pagination), so leaving and returning
     never resurrects stale rows. */
  useEffect(() => {
    if (!loaded || savedLocked) return;
    writeProfileCache<ContentSnapshot>(contentKey(profileId, tab), {
      rows,
      hasMore,
      likeCount,
      liked,
      replyCounts,
      repostCount,
      reposted,
      savedIds: savedIds ? [...savedIds] : null,
    });
  }, [loaded, savedLocked, profileId, tab, rows, hasMore, likeCount, liked, replyCounts, repostCount, reposted, savedIds]);

  function handleTabChange(next: TabKey) {
    if (next === tab) return;
    writeProfileCache(`profile-content-tab:${profileId}`, next);
    /* Seed the incoming tab from its snapshot synchronously — switching
       back to a visited tab paints instantly, no skeleton. */
    const snapshot = peekProfileCache<ContentSnapshot>(
      contentKey(profileId, next)
    )?.value;
    setRows(snapshot?.rows ?? []);
    setHasMore(snapshot?.hasMore ?? false);
    setLikeCount(snapshot?.likeCount ?? {});
    setLiked(snapshot?.liked ?? {});
    setReplyCounts(snapshot?.replyCounts ?? {});
    setRepostCount(snapshot?.repostCount ?? {});
    setReposted(snapshot?.reposted ?? {});
    setSavedIds(snapshot?.savedIds ? new Set(snapshot.savedIds) : null);
    setLoaded(Boolean(snapshot));
    setError(false);
    setLoadingMore(false);
    setTab(next);
  }

  const menuIsMine = Boolean(menuPost && myId && menuPost.author_id === myId);
  /* Pinning is a verified-badge privilege: the menu hides the row for anyone
     the server's trigger would refuse (202610270002). */
  const menuPinnable =
    menuIsMine &&
    pinsAvailable &&
    menuPost !== null &&
    (myId ? isVerified(myId) : false);

  return (
    <div className={`mt-5 pb-4${isOwn ? " own-profile-content" : ""}`}>
      {/* ── TAB BAR ─────────────────────────────────────────────────────── */}
      <div
        className={`flex w-full${isOwn ? " own-profile-tabs" : ""}`}
        role="tablist"
        aria-label="Profile content"
        style={{
          background: isOwn ? "var(--theme-glass)" : "var(--fill-1)",
          border: isOwn ? "1px solid var(--theme-glass-border)" : "1px solid var(--theme-border)",
          borderRadius: isOwn ? 18 : 14,
          padding: isOwn ? 4 : 3,
          boxShadow: isOwn
            ? "var(--elev-1), inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 52%, transparent)"
            : undefined,
        }}
      >
        {TABS.map((entry) => {
          const active = tab === entry.key;
          return (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => handleTabChange(entry.key)}
              className="flex-1 transition-colors"
              style={{
                height: isOwn ? 38 : 34,
                borderRadius: isOwn ? 14 : 11,
                fontSize: 13,
                fontWeight: isOwn ? 650 : 600,
                color: isOwn
                  ? active
                    ? "var(--profile-brand-ink)"
                    : "var(--theme-text-secondary)"
                  : active
                    ? "var(--profile-brand-blue-ink)"
                    : "var(--theme-text-muted)",
                background: isOwn
                  ? active
                    ? "var(--own-profile-brand-gradient)"
                    : "transparent"
                  : active
                    ? "linear-gradient(135deg, color-mix(in srgb, var(--brand-cyan) 12%, var(--theme-card)), color-mix(in srgb, var(--brand-purple) 15%, var(--theme-card)))"
                    : "transparent",
                border: isOwn
                  ? active
                    ? "1px solid color-mix(in srgb, var(--brand-blue) 55%, transparent)"
                    : "1px solid transparent"
                  : active
                    ? "1px solid color-mix(in srgb, var(--brand-blue) 34%, transparent)"
                    : "1px solid transparent",
                boxShadow: "none",
              }}
            >
              {entry.label}
            </button>
          );
        })}
      </div>

      {/* ── CONTENT ─────────────────────────────────────────────────────── */}
      {savedLocked ? (
        <LockedSavedPanel />
      ) : !loaded ? (
        <TimelineSkeleton />
      ) : error ? (
        <EmptyState
          title="Nothing to show yet"
          detail="These whispers may have expired, or they are not available on this server yet."
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={tab === "whispers" ? "No whispers yet" : `No ${tab} yet`}
          detail={isOwn ? "Whispers posted to the public feed will appear here." : "Nothing here yet."}
          illustration={isOwn && tab === "whispers"}
        />
      ) : tab === "media" ? (
        /* Media keeps a dense grid — three columns of photos is the right
           shape for media; the reading timeline is deliberately not it. */
        <>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {rows.map((row) => (
              <MediaCell
                key={row.id}
                postId={row.id}
                title={row.body}
                signedIn={myId !== null}
                onPress={() => openThread(row.id)}
              />
            ))}
          </div>
          {hasMore && (
            <div className="mt-4 flex justify-center">
              <LoadMoreButton loading={loadingMore} onClick={() => void loadMore()} />
            </div>
          )}
        </>
      ) : (
        <>
          {/* ONE COLUMN, hairline separators — the feed's own card, stacked. */}
          <div
            className="profile-timeline mt-2 flex flex-col"
            style={{ borderTop: "1px solid var(--theme-border)" }}
          >
            {nodes.map((node) => (
              <div
                key={node.id}
                className="profile-timeline-row"
                style={{ borderBottom: "1px solid var(--theme-border)" }}
              >
                {pinnedSet.has(node.id) ? (
                  <div
                    className="flex items-center gap-1.5 px-4 pt-2.5 text-[11px] font-semibold"
                    style={{ color: "var(--theme-text-muted)" }}
                  >
                    <Pin size={12} style={{ color: "var(--brand-purple)" }} fill="currentColor" />
                    {PIN_MARKER}
                  </div>
                ) : null}
                {profileReposts.has(node.id) && !reposted[node.id] ? <p className="px-4 pt-3 text-xs" style={{color:"var(--theme-text-muted)"}}>Reposted</p> : null}
                <FeedPostCard node={node} controller={controller} depth={0} />
              </div>
            ))}
          </div>

          {hasMore ? (
            <div ref={sentinelRef} className="mt-4 flex justify-center">
              <LoadMoreButton loading={loadingMore} onClick={() => void loadMore()} />
            </div>
          ) : (
            <p
              className="mt-5 pb-2 text-center text-[11.5px] font-medium"
              style={{ color: "var(--theme-text-muted)" }}
            >
              You&apos;ve reached the end of this timeline.
            </p>
          )}
        </>
      )}

      {/* ── page-level sheets ───────────────────────────────────────────── */}
      <FeedPostMenu
        post={menuPost}
        isMine={menuIsMine}
        saved={savedIds === null ? null : Boolean(menuPost && savedIds.has(menuPost.id))}
        pinned={menuPost ? pinnedSet.has(menuPost.id) : false}
        onTogglePin={menuPinnable ? (post) => void togglePin(post) : undefined}
        onClose={() => setMenuPost(null)}
        onCopyLink={(post) => void copyLink(post)}
        onCopyText={(post) => {
          void copyText(post.body).then((ok) =>
            showToast(ok ? "Copied." : "Couldn't copy that.", { variant: ok ? "subtle" : undefined })
          );
        }}
        onShare={setSharePost}
        onToggleSave={(post) => void toggleSavePost(post)}
        onQuote={(post) => openThread(post.id)}
        onTranslate={() => {}}
        onOpenAnalytics={(post) => openThread(post.id)}
        onHide={() => setMenuPost(null)}
        onReport={myId ? setReportPost : () => showToast("Sign in to report a whisper.")}
        onBlock={(post) => void blockAuthor(post)}
        onDelete={(post) => setDeleteTarget(post)}
      />

      <FeedShareSheet
        post={sharePost}
        onClose={() => setSharePost(null)}
        onCopy={(post) => void copyLink(post)}
        onCopyText={(post) => {
          void copyText(post.body).then((ok) => showToast(ok ? "Copied." : "Couldn't copy that."));
        }}
        onQuote={(post) => openThread(post.id)}
      />

      <FeedReportSheet
        post={reportPost}
        submitting={reportBusy}
        onClose={() => setReportPost(null)}
        onSubmit={(post, reason, details) => void reportSubmit(post, reason, details)}
      />

      {deleteTarget && (
        <ConfirmDialog
          title="Delete this whisper?"
          description="It disappears from the feed, your profile and every reply thread. This cannot be undone."
          confirmLabel="Delete"
          loading={deleteBusy}
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleteTarget(null)}
        />
      )}

      {photoUrl ? (
        <PhotoLightbox
          url={photoUrl}
          viewOnce={photoViewOnce}
          onClose={closePhoto}
        />
      ) : null}
    </div>
  );
}

/* --------------------------------------------------------------------------
 * Helpers
 * ------------------------------------------------------------------------ */

/**
 * The Saved tab's rows carry their own author; every other tab is the
 * subject's own writing by definition of the RPC's `author_id` filter.
 */
function authorIdFor(row: PostRow & { author_id?: string }, profileId: string): string {
  return row.author_id ?? profileId;
}

function nodeToPost(row: PostRow, authorId: string, identities: Record<string, Identity>): FeedPost {
  return {
    id: row.id,
    author_id: authorId,
    body: row.body || "",
    whisper_link: "",
    created_at: row.created_at,
    expires_at: row.expires_at ?? "",
    is_anonymous: true,
    author_display_name: null,
    author_username: null,
    author_avatar_url: null,
    parent_post_id: row.parent_post_id,
    view_count: row.view_count,
    has_image: row.has_image,
  };
}

type PageResult = { rows: (PostRow & { author_id?: string })[]; hasMore: boolean; error: boolean };

/** whispers / replies / media — one definer RPC, clamped server-side. */
async function loadRpcPage(tab: TabKey, profileId: string, offset: number): Promise<PageResult> {
  try {
    const current=await supabase.rpc("profile_feed_page",{p_author:profileId,p_tab:tab,p_limit:PAGE_SIZE,p_offset:offset});
    if(!current.error){const rows=(current.data??[]) as PostRow[];return{rows,hasMore:rows.length===PAGE_SIZE,error:false};}
    if(current.error.code!=="PGRST202" && current.error.code!=="42883")return{rows:[],hasMore:false,error:true};
    const { data, error } = await supabase.rpc("profile_posts_for", {
      p_author: profileId,
      p_tab: tab,
      p_limit: PAGE_SIZE,
      p_offset: offset,
    });
    if (error) return { rows: [], hasMore: false, error: true };
    const rows = (data ?? []) as unknown as PostRow[];
    return { rows, hasMore: rows.length === PAGE_SIZE, error: false };
  } catch {
    return { rows: [], hasMore: false, error: true };
  }
}

/**
 * Saved (owner only) — a save is a pointer, newest first, and the post row
 * (plus its author, so the timeline header can name them) is joined back in.
 */
async function loadSavedPage(profileId: string, offset: number): Promise<PageResult> {
  try {
    const { data: saves, error: saveError } = await supabase
      .from("public_feed_saves")
      .select("post_id,created_at")
      .eq("user_id", profileId)
      .order("created_at", { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);
    if (saveError || !saves) return { rows: [], hasMore: false, error: true };

    const ids = saves.map((row) => row.post_id as string);
    if (ids.length === 0) return { rows: [], hasMore: false, error: false };

    const postsById = new Map<string, PostRow & { author_id?: string }>();
    for (let start = 0; start < ids.length; start += 200) {
      const chunk = ids.slice(start, start + 200);
      const { data } = await supabase
        .from("public_feed_posts")
        .select("id,body,created_at,view_count,parent_post_id,expires_at,author_id,has_image,image_path")
        .in("id", chunk);
      for (const row of (data ?? []) as Array<Partial<PostRow> & { expires_at: string; author_id: string; image_path?: string | null }>) {
        if (!row.id || !row.body) continue;
        if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) continue;
        postsById.set(row.id, {
          id: row.id,
          body: row.body,
          created_at: row.created_at as string,
          view_count: (row.view_count as number | null) ?? null,
          parent_post_id: (row.parent_post_id as string | null) ?? null,
          has_image: row.image_path ? true : (row.has_image ?? null),
          author_id: row.author_id,
        });
      }
    }

    const rows = saves
      .map((save) => postsById.get(save.post_id as string))
      .filter((row): row is PostRow & { author_id?: string } => row !== undefined);

    return { rows, hasMore: saves.length === PAGE_SIZE, error: false };
  } catch {
    return { rows: [], hasMore: false, error: true };
  }
}

function LoadMoreButton({ loading, onClick }: { loading: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={loading}
      className="flex items-center gap-2 font-semibold disabled:opacity-60"
      style={{
        fontSize: 13,
        color: "var(--theme-text-secondary)",
        border: "1px solid var(--theme-border)",
        borderRadius: 20,
        padding: "8px 20px",
        background: "var(--theme-card)",
      }}
    >
      {loading && <Loader2 size={14} className="animate-spin" />}
      {loading ? "Loading" : "See more"}
    </button>
  );
}

function TimelineSkeleton() {
  return (
    <div className="mt-2 flex flex-col" style={{ borderTop: "1px solid var(--theme-border)" }}>
      {[0, 1, 2].map((index) => (
        <div
          key={index}
          className="flex gap-3 px-4 py-3.5"
          style={{ borderBottom: "1px solid var(--theme-border)" }}
        >
          <Skeleton width={40} height={40} rounded="full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton width="42%" height={12} />
            <Skeleton width="92%" height={12} />
            <Skeleton width="70%" height={12} />
            <Skeleton width="46%" height={10} />
          </div>
        </div>
      ))}
    </div>
  );
}

function EmptyState({
  title,
  detail,
  illustration = false,
}: {
  title: string;
  detail: string;
  illustration?: boolean;
}) {
  return (
    <div className="mt-6 flex flex-col items-center px-6 py-10 text-center">
      {illustration ? (
        <CoinChestIllustration className="w-28" />
      ) : (
        <div
          className="grid h-14 w-14 place-items-center rounded-2xl"
          style={{ background: "var(--fill-1)", color: "var(--theme-text-muted)" }}
        >
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden>
            <path
              d="M4 6h16M4 12h16M4 18h10"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </div>
      )}
      <p className="mt-3 text-[14px] font-bold" style={{ color: "var(--theme-text)" }}>
        {title}
      </p>
      <p className="mt-1 max-w-[280px] text-[12.5px] leading-relaxed" style={{ color: "var(--theme-text-muted)" }}>
        {detail}
      </p>
    </div>
  );
}

function LockedSavedPanel() {
  return (
    <div className="mt-4 flex flex-col items-center rounded-2xl px-6 py-8 text-center" style={{ background: "var(--fill-1)" }}>
      <div
        className="grid h-12 w-12 place-items-center rounded-full"
        style={{ background: "var(--fill-2)", color: "var(--theme-text-muted)" }}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
          <rect x="5" y="10" width="14" height="9" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
          <path d="M8.5 10V8a3.5 3.5 0 0 1 7 0v2" stroke="currentColor" strokeWidth="1.8" />
        </svg>
      </div>
      <p className="mt-3 text-[13.5px] font-bold" style={{ color: "var(--theme-text)" }}>
        Saves are private
      </p>
      <p className="mt-1 max-w-[280px] text-[12.5px] leading-relaxed" style={{ color: "var(--theme-text-muted)" }}>
        Only the account itself can see what it has saved. Nobody else&apos;s bookmarks are ever
        part of a public profile.
      </p>
    </div>
  );
}

/**
 * One photo cell for the Media tab.
 *
 * Signed-in viewers get a real look through /api/feed/photo — the same route
 * the feed uses, with the same once-per-viewer receipt. Anonymous visitors
 * get the locked state rather than the pixel data: the route requires auth
 * by design.
 */
function MediaCell({ postId, title, signedIn, onPress }: { postId: string; title: string; signedIn: boolean; onPress: () => void }) {
  const [state, setState] = useState<"loading" | "loaded" | "spent" | "locked">(signedIn ? "loading" : "locked");
  const [url, setUrl] = useState<string | null>(null);
  const objectUrl = useRef<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;

    async function run() {
      try {
        const session = await getCachedSession();
        if (!session || !alive) return;

        const response = await fetch("/api/feed/photo", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ postId }),
        });
        if (!response.ok) {
          if (alive) setState("spent");
          return;
        }
        const blob = await response.blob();
        if (!alive) return;
        const next = URL.createObjectURL(blob);
        if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
        objectUrl.current = next;
        setUrl(next);
        setState("loaded");
      } catch {
        if (alive) setState("spent");
      }
    }

    void run();
    return () => {
      alive = false;
      if (objectUrl.current) URL.revokeObjectURL(objectUrl.current);
    };
  }, [postId, signedIn]);

  return (
    <button
      type="button"
      className="relative aspect-square w-full overflow-hidden"
      style={{ background: "var(--fill-1)", borderRadius: 10 }}
      aria-label={title || "Photo whisper"}
      tabIndex={0}
      onClick={onPress}
    >
      {state === "loaded" && url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="" className="h-full w-full object-cover" />
      ) : (
        <div className="absolute inset-0 grid place-items-center" style={{ color: "var(--theme-text-muted)" }}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden>
            {state === "locked" ? (
              <>
                <rect x="5" y="10" width="14" height="9" rx="2.5" stroke="currentColor" strokeWidth="1.8" />
                <path d="M8.5 10V8a3.5 3.5 0 0 1 7 0v2" stroke="currentColor" strokeWidth="1.8" />
              </>
            ) : (
              <path
                d="M4 8l5 5 4-4 7 7M4 16l4-4"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            )}
          </svg>
        </div>
      )}
    </button>
  );
}

function PhotoLightbox({ url, viewOnce, onClose }: { url: string; viewOnce: boolean; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-[998] grid place-items-center p-4"
      style={{ background: "rgba(4,4,10,0.86)" }}
      role="dialog"
      aria-modal="true"
      aria-label={viewOnce ? "One-look whisper" : "Photo"}
    >
      <button type="button" className="absolute inset-0" aria-label="Close photo" onClick={onClose} />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt=""
        className="relative max-h-[86dvh] max-w-full object-contain"
        style={{ borderRadius: 16 }}
      />
    </div>
  );
}
