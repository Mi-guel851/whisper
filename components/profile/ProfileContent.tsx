"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Heart, Loader2, Lock, MessageCircle, LockKeyhole } from "lucide-react";
import { supabase } from "@/lib/supabase/client";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import { fadeUp, respectMotion } from "@/lib/motion";
import { Skeleton } from "@/components/Skeleton";
import { timeAgo } from "@/lib/feed";
import CoinChestIllustration from "@/components/profile/CoinChestIllustration";

/* --------------------------------------------------------------------------
 * Profile content grid: the tab bar plus the post grid beneath it.
 *
 * Tabs: Whispers | Replies | Saved | Media
 *   whispers — root posts (the default)
 *   replies  — threaded replies
 *   saved    — private to the owner; other users see an honest empty state
 *   media    — posts carrying a photo, fetched through /api/feed/photo with
 *              the same once-per-viewer receipt the feed uses
 *
 * Data comes from the `profile_posts_for` definer RPC (whispers/replies/media)
 * and a direct read of `public_feed_saves` for the owner's own tab — the
 * table's RLS already makes it invisible to everyone else, which is exactly
 * the privacy the Saved tab needs.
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
  id: string;
  body: string;
  created_at: string;
  view_count: number | null;
  parent_post_id: string | null;
  has_image: boolean | null;
};

type ProfileContentProps = {
  profileId: string;
  /** The signed-in viewer, or null for anonymous visitors. */
  myId: string | null;
  /** Own profile — unlocks the real Saved tab. */
  isOwn: boolean;
};

export default function ProfileContent({ profileId, myId, isOwn }: ProfileContentProps) {
  const [tab, setTab] = useState<TabKey>("whispers");
  const [rows, setRows] = useState<PostRow[]>([]);
  const [likes, setLikes] = useState<Record<string, number>>({});
  const [replyCounts, setReplyCounts] = useState<Record<string, number>>({});
  const [loaded, setLoaded] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState(false);
  const reduced = useSafeReducedMotion();
  const itemVariants = useMemo(() => respectMotion(fadeUp, reduced), [reduced]);

  const loadPage = useCallback(
    async (nextTab: TabKey, offset: number, append: boolean) => {
      if (nextTab === "saved" && !isOwn) {
        /* The tab is visible (the design keeps four tabs) but the data is
           private by construction — answer it honestly instead of pretending. */
        setRows([]);
        setHasMore(false);
        setLoaded(true);
        return;
      }

      const result =
        nextTab === "saved" ? await loadSavedPage(profileId, offset) : await loadRpcPage(nextTab, profileId, offset);

      if (result.error) {
        if (!append) {
          setRows([]);
          setError(true);
          setHasMore(false);
        }
      } else {
        setError(false);
        setRows((current) => (append ? [...current, ...result.rows] : result.rows));
        setHasMore(result.hasMore);
        setLoaded(true);
      }
    },
    [profileId, isOwn]
  );

  /* The locked Saved tab (viewing someone else) needs no fetch at all — it is
     a derived render state, so the effect skips it rather than resetting. */
  const savedLocked = tab === "saved" && !isOwn;

  function handleTabChange(next: TabKey) {
    if (next === tab) return;
    /* Reset happens in the handler, not the effect: the next fetch resolves
       asynchronously, and an effect that clears state synchronously just to
       re-set it later is a render the compiler refuses to pay for. */
    setLoaded(false);
    setError(false);
    setLoadingMore(false);
    setRows([]);
    setTab(next);
  }

  useEffect(() => {
    if (savedLocked) return;
    let alive = true;

    async function run() {
      const result =
        tab === "saved" ? await loadSavedPage(profileId, 0) : await loadRpcPage(tab, profileId, 0);

      if (!alive) return;
      if (result.error) {
        setRows([]);
        setError(true);
        setHasMore(false);
        setLoaded(true);
        return;
      }
      setRows(result.rows);
      setHasMore(result.hasMore);
      setLoaded(true);
    }

    void run();
    return () => {
      alive = false;
    };
  }, [tab, profileId, isOwn, savedLocked]);

  /* Like + reply counts for whatever is on screen. Two id-chunked head-style
     reads (full rows — counts are computed client-side from the rows) so a
     large page never exceeds PostgREST's `.in()` list cap. */
  useEffect(() => {
    const ids = rows.map((row) => row.id);
    if (ids.length === 0) return;
    let alive = true;

    async function run() {
      const nextLikes: Record<string, number> = {};
      const nextReplies: Record<string, number> = {};

      for (let start = 0; start < ids.length; start += 200) {
        const chunk = ids.slice(start, start + 200);

        const [likeResult, replyResult] = await Promise.all([
          supabase.from("public_feed_likes").select("post_id").in("post_id", chunk),
          supabase.from("public_feed_posts").select("id,parent_post_id").in("parent_post_id", chunk),
        ]);

        for (const row of (likeResult.data ?? []) as Array<{ post_id: string }>) {
          nextLikes[row.post_id] = (nextLikes[row.post_id] ?? 0) + 1;
        }
        for (const row of (replyResult.data ?? []) as Array<{ id: string; parent_post_id: string | null }>) {
          if (row.parent_post_id) {
            nextReplies[row.parent_post_id] = (nextReplies[row.parent_post_id] ?? 0) + 1;
          }
        }
      }

      if (!alive) return;
      setLikes(nextLikes);
      setReplyCounts(nextReplies);
    }

    void run();
    return () => {
      alive = false;
    };
  }, [rows]);

  async function handleLoadMore() {
    if (loadingMore || !hasMore) return;
    setLoadingMore(true);
    await loadPage(tab, rows.length, true);
    setLoadingMore(false);
  }

  return (
    <div className={`mt-5 pb-4${isOwn ? " own-profile-content" : ""}`}>
      {/* ── TAB BAR ─────────────────────────────────────────────────────── */}
      <div
        className={`flex w-full${isOwn ? " own-profile-tabs" : ""}`}
        role="tablist"
        aria-label="Profile content"
        style={{
          background: isOwn ? "var(--theme-glass)" : "var(--fill-1)",
          border: isOwn
            ? "1px solid var(--theme-glass-border)"
            : "1px solid var(--theme-border)",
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
                /* The selected tab is the page's accent in its packed form:
                   own profile fills it with the brand ramp and white type;
                   a public profile uses the same ramp as a wash so the tab
                   reads as chosen without shouting over the owner's name. */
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
                boxShadow:
                  isOwn && active
                    ? "0 3px 12px color-mix(in srgb, var(--brand-blue) 30%, transparent), inset 0 1px 0 rgba(255,255,255,0.22)"
                    : undefined,
              }}
            >
              {entry.label}
            </button>
          );
        })}
      </div>

      {/* ── GRID ────────────────────────────────────────────────────────── */}
      {savedLocked ? (
        <LockedSavedPanel />
      ) : !loaded ? (
        <GridSkeleton />
      ) : error ? (
        <EmptyState
          title="Nothing to show yet"
          detail="These whispers may have expired, or they are not available on this server yet."
        />
      ) : rows.length === 0 ? (
        <EmptyState
          title={tab === "whispers" ? "No whispers yet" : `No ${tab} yet`}
          detail={
            isOwn
              ? "Whispers posted to the public feed will appear here."
              : "Nothing here yet."
          }
          illustration={isOwn && tab === "whispers"}
        />
      ) : (
        <>
          <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-3">
            <AnimatePresence initial={false}>
              {rows.map((row) => (
                <motion.div
                  key={row.id}
                  variants={itemVariants}
                  initial={reduced ? false : "hidden"}
                  animate="visible"
                >
                  {tab === "media" ? (
                    <MediaCell postId={row.id} title={row.body} signedIn={myId !== null} />
                  ) : (
                    <TextCard
                      body={row.body}
                      time={row.created_at}
                      likes={likes[row.id] ?? 0}
                      replies={replyCounts[row.id] ?? 0}
                    />
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
          </div>

          {hasMore && (
            <div className="mt-4 flex justify-center">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={loadingMore}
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
                {loadingMore && <Loader2 size={14} className="animate-spin" />}
                {loadingMore ? "Loading" : "See more"}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------------
 * Data loading
 * ------------------------------------------------------------------------ */

type PageResult = { rows: PostRow[]; hasMore: boolean; error: boolean };

/** whispers / replies / media — one definer RPC, clamped server-side. */
async function loadRpcPage(tab: TabKey, profileId: string, offset: number): Promise<PageResult> {
  try {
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
 * must be joined back in to render. Two cheap reads instead of a new RPC:
 * the table already has a user index and cascades with its post.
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

    const ids = saves.map((row) => (row as { post_id: string }).post_id);
    if (ids.length === 0) return { rows: [], hasMore: false, error: false };

    const postsById = new Map<string, PostRow>();
    for (let start = 0; start < ids.length; start += 200) {
      const chunk = ids.slice(start, start + 200);
      const { data } = await supabase
        .from("public_feed_posts")
        .select("id,body,created_at,view_count,parent_post_id,expires_at")
        .in("id", chunk);
      for (const row of (data ?? []) as Array<Partial<PostRow> & { expires_at: string }>) {
        if (!row.id || !row.body) continue;
        if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) continue;
        postsById.set(row.id, {
          id: row.id,
          body: row.body,
          created_at: row.created_at as string,
          view_count: (row.view_count as number | null) ?? null,
          parent_post_id: (row.parent_post_id as string | null) ?? null,
          has_image: null,
        });
      }
    }

    /* Keep the save order (newest save first) and drop posts that expired
       out from under the pointer. */
    const rows = saves
      .map((save) => postsById.get((save as { post_id: string }).post_id))
      .filter((row): row is PostRow => row !== undefined);

    return { rows, hasMore: saves.length === PAGE_SIZE, error: false };
  } catch {
    return { rows: [], hasMore: false, error: true };
  }
}

/* --------------------------------------------------------------------------
 * Cells
 * ------------------------------------------------------------------------ */

function TextCard({
  body,
  time,
  likes,
  replies,
}: {
  body: string;
  time: string;
  likes: number;
  replies: number;
}) {
  return (
    <div
      className="flex h-full flex-col"
      style={{
        background: "var(--theme-card)",
        border: "1px solid var(--theme-border)",
        borderRadius: 14,
        padding: 12,
      }}
    >
      <p
        className="min-h-0 flex-1"
        style={{
          fontSize: 12.5,
          lineHeight: 1.45,
          color: "var(--theme-text)",
          display: "-webkit-box",
          WebkitLineClamp: 5,
          WebkitBoxOrient: "vertical" as const,
          overflow: "hidden",
        }}
        title={body}
      >
        &ldquo;{body}&rdquo;
      </p>
      <div
        className="mt-2.5 flex items-center gap-3"
        style={{ fontSize: 11, color: "var(--theme-text-muted)" }}
      >
        <span className="flex items-center gap-1" title={`${likes} reactions`}>
          <Heart
            size={12}
            style={{ color: "var(--theme-accent-pink)" }}
            fill="color-mix(in srgb, var(--theme-accent-pink) 28%, transparent)"
          />
          {likes}
        </span>
        <span className="flex items-center gap-1" title={`${replies} replies`}>
          <MessageCircle size={12} />
          {replies}
        </span>
        <span className="ml-auto" title={new Date(time).toLocaleString()}>
          {timeAgo(time)}
        </span>
      </div>
    </div>
  );
}

/**
 * One photo cell.
 *
 * Signed-in viewers get a real look through /api/feed/photo — the same
 * route the feed uses, with the same once-per-viewer receipt, so opening a
 * profile cannot spend (or dodge) a view any differently than scrolling the
 * feed can. Anonymous visitors get the locked state rather than the pixel
 * data: the route requires auth by design.
 */
function MediaCell({ postId, title, signedIn }: { postId: string; title: string; signedIn: boolean }) {
  const [state, setState] = useState<"loading" | "loaded" | "spent" | "locked">(
    signedIn ? "loading" : "locked"
  );
  const [url, setUrl] = useState<string | null>(null);
  const objectUrl = useRef<string | null>(null);

  useEffect(() => {
    if (!signedIn) return;
    let alive = true;

    async function run() {
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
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
          /* A 403/404 means the one look is already spent or the post is
             gone — a spent state, not an error. */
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
    <div
      className="relative h-full overflow-hidden"
      style={{
        minHeight: 150,
        background: "var(--theme-card)",
        border: "1px solid var(--theme-border)",
        borderRadius: 14,
      }}
    >
      {state === "loaded" && url ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={title} className="absolute inset-0 h-full w-full object-cover" />
          <div
            className="absolute inset-x-0 bottom-0 px-3 py-2"
            style={{ background: "linear-gradient(transparent, rgba(5,5,12,0.85))" }}
          >
            <p
              style={{
                fontSize: 11.5,
                color: "rgba(255,255,255,0.85)",
                display: "-webkit-box",
                WebkitLineClamp: 2,
                WebkitBoxOrient: "vertical" as const,
                overflow: "hidden",
              }}
            >
              {title}
            </p>
          </div>
        </>
      ) : (
        <div className="absolute inset-0 grid place-items-center p-3">
          {state === "loading" ? (
            <Skeleton className="w-full" height="100%" rounded="xl" />
          ) : (
            <div className="flex flex-col items-center gap-2 text-center">
              {state === "locked" ? (
                <LockKeyhole size={20} style={{ color: "var(--theme-text-muted)" }} />
              ) : (
                <Lock size={20} style={{ color: "var(--theme-text-muted)" }} />
              )}
              <span style={{ fontSize: 11, color: "var(--theme-text-muted)" }}>
                {state === "locked" ? "Sign in to view" : "Viewed"}
              </span>
              <span
                style={{
                  fontSize: 11,
                  color: "var(--theme-text-secondary)",
                  display: "-webkit-box",
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: "vertical" as const,
                  overflow: "hidden",
                  maxWidth: 120,
                }}
              >
                {title}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function LockedSavedPanel() {
  return (
    <div
      className="mt-3 flex flex-col items-center gap-2 px-6 py-10 text-center"
      style={{
        background: "var(--theme-card)",
        border: "1px solid var(--theme-border)",
        borderRadius: 14,
      }}
    >
      <Lock size={20} style={{ color: "var(--theme-text-muted)" }} />
      <p style={{ fontSize: 13, fontWeight: 600, color: "var(--theme-text)" }}>
        Saved whispers are private
      </p>
      <p style={{ fontSize: 12, color: "var(--theme-text-muted)", lineHeight: 1.5 }}>
        Only the author can see what they saved.
      </p>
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
    <div
      className={`mt-3 flex flex-col items-center gap-1.5 px-6 py-12 text-center${
        illustration ? " own-profile-empty-state" : ""
      }`}
      style={{
        background: illustration ? "var(--theme-glass)" : "var(--theme-card)",
        border: illustration
          ? "1px solid var(--theme-glass-border)"
          : "1px solid var(--theme-border)",
        borderRadius: illustration ? 20 : 14,
        boxShadow: illustration
          ? "var(--elev-1), inset 0 1px 0 color-mix(in srgb, var(--theme-glass-sheen) 52%, transparent)"
          : undefined,
      }}
    >
      {illustration ? (
        <CoinChestIllustration className="own-profile-empty-art" />
      ) : (
        <span className="text-xl" aria-hidden>
          👻
        </span>
      )}
      <p style={{ fontSize: 13, fontWeight: 600, color: "var(--theme-text)" }}>{title}</p>
      <p style={{ fontSize: 12, color: "var(--theme-text-muted)" }}>{detail}</p>
    </div>
  );
}

function GridSkeleton() {
  return (
    <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-3">
      {Array.from({ length: 4 }, (_, index) => (
        <div
          key={index}
          className="flex flex-col gap-2"
          style={{
            background: "var(--theme-card)",
            border: "1px solid var(--theme-border)",
            borderRadius: 14,
            padding: 12,
          }}
        >
          <Skeleton height="0.8rem" width="92%" rounded="sm" />
          <Skeleton height="0.8rem" width="78%" rounded="sm" />
          <Skeleton height="0.8rem" width="55%" rounded="sm" />
          <Skeleton className="mt-2" height="0.7rem" width="40%" rounded="sm" />
        </div>
      ))}
    </div>
  );
}
