"use client";
import { openAiForPost } from "@/shared/aiContext";
import LinkifiedText from "@/components/LinkifiedText";
import WebsitePreview from "@/components/WebsitePreview";
import { useRouter } from "next/navigation";
import { showFeedTimestamp } from "@/shared/feedPresentation";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import { ArrowRight, Globe, Heart, MessageCircle, Repeat2, Share2, Sparkles } from "lucide-react";
import { LikeBurstHearts } from "@/components/feed/LikeBurstHearts";

import FeedAvatar from "@/components/feed/FeedAvatar";
import FeedImageWhisper from "@/components/feed/FeedImageWhisper";
import FeedOrdinaryPhoto from "@/components/feed/FeedOrdinaryPhoto";
import FeedPhotoViewer from "@/components/feed/FeedPhotoViewer";
import FeedPoll from "@/components/feed/FeedPoll";
import OfficialBadge from "@/components/feed/OfficialBadge";
import type { FeedImageState } from "@/components/feed/types";
import { useToast } from "@/components/ToastProvider";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { useAnonNames } from "@/lib/anonNames";
import { isCreatorPost, OFFICIAL_IDENTITY } from "@/lib/creator";
import { compactCount, timeAgo, topicMeta, type FeedPostNode } from "@/lib/feed";
import { recordImpressions } from "@/lib/feedApi";
import { ordinaryPhotoUrl } from "@/lib/feedPhotoMode";
import { HAPTIC, vibrate } from "@/lib/haptics";
import { supabase } from "@/lib/supabase/client";
import { DEFAULT_SEEN_STORE } from "@/shared/feedImpressions";

function PreviewLikeButton({
  liked,
  count,
  reduced,
  onPress,
}: {
  liked: boolean;
  count: number;
  reduced: boolean;
  onPress: () => void;
}) {
  const wasLiked = useRef(liked);
  const [burstKey, setBurstKey] = useState(0);
  useEffect(() => {
    if (liked && !wasLiked.current && !reduced) setBurstKey((key) => key + 1);
    wasLiked.current = liked;
  }, [liked, reduced]);

  return (
    <button
      type="button"
      onClick={onPress}
      className={`feed-action-like${liked ? " is-liked" : ""}`}
      aria-label={`${liked ? "Unlike" : "Like"} this whisper`}
      aria-pressed={liked}
    >
      <span className="feed-action-icon">
        <Heart size={17} fill={liked ? "currentColor" : "none"} />
        {burstKey > 0 ? <LikeBurstHearts key={burstKey} /> : null}
      </span>
      <span>{compactCount(count)}</span>
    </button>
  );
}
import type { DashboardFeedController } from "./useDashboardFeed";

/* Home is a preview, not a second full feed. The controller may hold a live
   page for realtime updates, but only these six roots are ever rendered —
   six is the product floor for the dashboard preview on web and native. */
const DASHBOARD_POST_COUNT = 6;

function Metric({ icon, value, label }: { icon: ReactNode; value: number; label: string }) {
  return (
    <span className="dashboard-feed-metric" aria-label={`${value} ${label}`}>
      {icon}
      <span>{compactCount(value)}</span>
    </span>
  );
}

export default function PublicFeedPreview({ feed }: { feed: DashboardFeedController }) {
  const router = useRouter();
  const visible = feed.posts.slice(0, DASHBOARD_POST_COUNT);
  const nameOf = useAnonNames(visible.map((post) => post.author_id));
  const reducedMotion = Boolean(useReducedMotion());
  const { showToast } = useToast();

  /* ONE CARD, ONE TAP TARGET. The card's own controls — like, poll options,
     the photo plate, share, the reply link, an inline web preview — keep their
     behaviour; anything else on the card opens the thread. The guards (an
     interactive descendant, a nested post, a live text selection) are the same
     ones components/feed/FeedPostCard.tsx has used since the full feed, so the
     dashboard cannot drift into "the card looks clickable but isn't". */
  const openThreadFromCard = useCallback(
    (event: ReactMouseEvent<HTMLElement>, postId: string) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest("button, a, input, textarea, select, [role='dialog']")) return;
      if (target.closest("[data-post-id]") !== event.currentTarget) return;
      if (window.getSelection()?.toString()) return;
      router.push(`/post/${encodeURIComponent(postId)}`);
    },
    [router]
  );

  /* VIEWS — the home feed is a reading surface, so a card the reader stops on
     is a view. The shared ledger dedupes repeats exactly as it does on the full
     feed; reducing the preview to three cards does not change that rule. */
  const observer = useRef<IntersectionObserver | null>(null);
  const observedNodes = useRef<Set<HTMLElement>>(new Set());
  const viewState = useRef<Map<HTMLElement, { viewed: boolean }>>(new Map());
  const pending = useRef<string[]>([]);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const myIdRef = useRef<string | null>(feed.myId);
  useEffect(() => { myIdRef.current = feed.myId; }, [feed.myId]);

  const flushImpressions = useCallback(async () => {
    const scope = myIdRef.current || "guest";
    const batch = [...new Set(pending.current)].filter((id) => !DEFAULT_SEEN_STORE.has(scope, id));
    pending.current = [];
    if (!batch.length) return;
    await recordImpressions(batch);
    for (const id of batch) DEFAULT_SEEN_STORE.add(scope, id);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const instance = new IntersectionObserver(
      (entries) => {
        const myId = myIdRef.current;
        const scope = myId || "guest";
        for (const entry of entries) {
          const node = entry.target as HTMLElement;
          const state = viewState.current.get(node) ?? { viewed: false };
          const enoughOnScreen = entry.intersectionRect.height >= 40;
          if (entry.isIntersecting && enoughOnScreen && !state.viewed) {
            const postId = node.dataset.postId;
            const authorId = node.dataset.authorId;
            if (postId && !(myId && authorId && authorId === myId) && !DEFAULT_SEEN_STORE.has(scope, postId)) {
              state.viewed = true;
              pending.current.push(postId);
              if (flushTimer.current) clearTimeout(flushTimer.current);
              flushTimer.current = setTimeout(() => void flushImpressions(), 900);
            }
          }
          viewState.current.set(node, state);
        }
      },
      { threshold: [0, 0.2, 0.5, 0.75] }
    );
    observer.current = instance;
    observedNodes.current.forEach((node) => instance.observe(node));
    return () => {
      instance.disconnect();
      observer.current = null;
      if (flushTimer.current) clearTimeout(flushTimer.current);
      void flushImpressions();
    };
  }, [flushImpressions]);

  const cardRef = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    observedNodes.current.add(node);
    observer.current?.observe(node);
  }, []);

  /* Media uses the same viewers and receipt route as the complete feed. Ordinary
     photos never spend a view; view-once photos are marked spent only after the
     server has served them. */
  const [imageState, setImageState] = useState<Record<string, FeedImageState>>({});
  const imageStateRef = useRef<Record<string, FeedImageState>>({});
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoViewOnce, setPhotoViewOnce] = useState(true);
  const [photoGallery, setPhotoGallery] = useState<{
    postId: string;
    index: number;
    count: number;
  } | null>(null);

  const setImageStateFor = useCallback((postId: string, state: FeedImageState) => {
    imageStateRef.current = { ...imageStateRef.current, [postId]: state };
    setImageState(imageStateRef.current);
  }, []);

  const openImage = useCallback(
    async (post: FeedPostNode) => {
      const isAuthor = post.author_id === feed.myId;
      const current =
        imageStateRef.current[post.id] ?? (post.viewer_image_viewed ? "spent" : "locked");
      if (current === "loading") return;
      if (!isAuthor && (current === "spent" || current === "unavailable")) return;

      setImageStateFor(post.id, "loading");
      try {
        const {
          data: { session },
        } = await supabase.auth.getSession();
        if (!session) {
          showToast("Login required");
          setImageStateFor(post.id, "locked");
          return;
        }

        const response = await fetch("/api/feed/photo", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${session.access_token}`,
          },
          body: JSON.stringify({ postId: post.id }),
        });

        if (!response.ok) {
          const json = (await response.json().catch(() => ({}))) as { error?: string };
          showToast(json.error || "Couldn't open that photo.");
          setImageStateFor(
            post.id,
            response.status === 410 ? "spent" : response.status === 404 ? "unavailable" : "locked"
          );
          return;
        }

        const blob = await response.blob();
        setPhotoGallery(null);
        setPhotoViewOnce(true);
        setPhotoUrl(URL.createObjectURL(blob));
        setImageStateFor(post.id, isAuthor ? "locked" : "spent");
        vibrate(HAPTIC.tap);
      } catch {
        showToast("Network error");
        setImageStateFor(post.id, "locked");
      }
    },
    [feed.myId, setImageStateFor, showToast]
  );

  const openOrdinaryPhoto = useCallback((post: FeedPostNode, requestedIndex = 0) => {
    if (post.photo_view_once !== false) return;
    const count = Math.max(1, Math.min(4, 1 + (post.additional_image_previews?.length ?? 0)));
    const index = Math.max(0, Math.min(count - 1, requestedIndex));
    vibrate(HAPTIC.tap);
    setPhotoGallery({ postId: post.id, index, count });
    setPhotoViewOnce(false);
    setPhotoUrl(ordinaryPhotoUrl(post.id, index));
  }, []);

  const navigatePhotoGallery = useCallback(
    (direction: -1 | 1) => {
      if (!photoGallery || photoGallery.count < 2) return;
      const index = (photoGallery.index + direction + photoGallery.count) % photoGallery.count;
      setPhotoGallery({ ...photoGallery, index });
      setPhotoUrl(ordinaryPhotoUrl(photoGallery.postId, index));
    },
    [photoGallery]
  );

  const closePhoto = useCallback(() => {
    setPhotoUrl(null);
    setPhotoGallery(null);
  }, []);

  useEffect(() => {
    return () => {
      if (photoUrl?.startsWith("blob:")) URL.revokeObjectURL(photoUrl);
    };
  }, [photoUrl]);

  /* No section head (2026-12-27): the three cards say "public feed" better
     than a label over them did, and the label cost a row of height above the
     fold. The section keeps its accessible name, and the feed's exit — the
     retired heading's "View all" — now trails the cards, below them and above
     the stat ticker, as one low-contrast line. */
  return (
    <section aria-label="Public feed" className="dashboard-feed-section dashboard-feed-preview">
      <div className="dashboard-feed-list" aria-live="polite" aria-busy={feed.loading}>
        {feed.loading ? (
          Array.from({ length: DASHBOARD_POST_COUNT }).map((_, index) => (
            <div className="dashboard-feed-card dashboard-feed-skeleton" key={index}>
              <i />
              <div>
                <span />
                <span />
                <span />
              </div>
            </div>
          ))
        ) : visible.length === 0 ? (
          <div className="dashboard-feed-empty">
            <span>◌</span>
            <strong>No public whispers here yet</strong>
            <p>New anonymous conversations will appear here.</p>
            <Link href="/public-feed">Open Public Feed</Link>
          </div>
        ) : (
          visible.map((post) => {
            const official = isCreatorPost(post);
            const topic = topicMeta(post.topic);
            const replies = post.reply_count ?? post.children.length;
            const authorName =
              post.is_anonymous === false
                ? post.author_username || nameOf(post.author_id)
                : nameOf(post.author_id);
            const isAuthor = post.author_id === feed.myId;
            const currentImageState =
              imageState[post.id] ?? (post.viewer_image_viewed ? "spent" : "locked");

            return (
              <article
                key={post.id}
                ref={cardRef}
                data-post-id={post.id}
                data-author-id={post.author_id ?? undefined}
                /* THE WHOLE CARD IS THE LINK (2026-12-27). The click handler
                   used to sit on the body paragraph alone, so a tap on the
                   header gap, the media padding or the footer row of icons did
                   nothing — the card looked tappable and half of it was not.
                   This is components/feed/FeedPostCard.tsx's own guard, so a
                   like, a poll vote, a photo, a share or a text selection
                   never counts as "open the post". */
                data-spring-press
                onClick={(event) => openThreadFromCard(event, post.id)}
                className="dashboard-feed-card home-feed-card dashboard-feed-card-tappable"
              >
                <header className="dashboard-feed-author">
                  <span className="home-feed-avatar-ring">
                    <FeedAvatar
                      authorId={post.author_id}
                      official={official}
                      imageUrl={post.is_anonymous === false ? post.author_avatar_url : null}
                      size={42}
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="dashboard-feed-name">
                      <strong className="truncate">
                        {official ? OFFICIAL_IDENTITY.name : authorName}
                      </strong>
                      {official ? (
                        <OfficialBadge />
                      ) : (
                        <VerifiedBadge size="compact" userId={post.author_id} />
                      )}
                    </div>
                    <span className="home-feed-meta">
                      {showFeedTimestamp(post.created_at) ? <time dateTime={post.created_at}>{timeAgo(post.created_at)}</time> : null}
                      <Globe size={12} aria-label="Public" />
                    </span>
                  </div>
                  {topic ? (
                    <Link href={`/public-feed?topic=${topic.key}`} className="dashboard-topic-pill">
                      {topic.emoji} {topic.label}
                    </Link>
                  ) : null}
                </header>

                <div className="dashboard-feed-body">
                  {/* The keyboard path stays here and only here: the card's
                      pointer surface is the article, and this row remains the
                      one focusable "open thread" affordance for Tab users. */}
                  <div role="link" tabIndex={0} onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); router.push(`/post/${encodeURIComponent(post.id)}`); } }} aria-label="Open this whisper" className="block cursor-pointer">
                    <p><LinkifiedText text={post.body} /></p>
                  </div>
                  <WebsitePreview text={post.body} />

                  {post.has_image ? (
                    post.photo_view_once === false ? (
                      <FeedOrdinaryPhoto
                        postId={post.id}
                        alt="Photo attached to this whisper"
                        photoCount={1 + (post.additional_image_previews?.length ?? 0)}
                        localUrls={post.local_photo_urls}
                        onOpen={(index) => openOrdinaryPhoto(post, index)}
                      />
                    ) : (
                      <FeedImageWhisper
                        preview={post.image_preview ?? null}
                        state={currentImageState}
                        isAuthor={isAuthor}
                        onOpen={() => void openImage(post)}
                      />
                    )
                  ) : null}

                  {post.poll_options && post.poll_options.length >= 2 ? (
                    <FeedPoll
                      options={post.poll_options}
                      counts={feed.pollCounts[post.id] ?? post.poll_counts ?? []}
                      choice={feed.pollChoice[post.id] ?? post.viewer_vote ?? null}
                      pending={Boolean(feed.pollPending[post.id])}
                      expiresAt={post.expires_at ?? null}
                      onVote={(optionIndex) => void feed.vote(post.id, optionIndex)}
                      reducedMotion={reducedMotion}
                    />
                  ) : null}
                </div>

                <footer className="dashboard-feed-actions">
                  <button type="button" onClick={(event) => { event.stopPropagation(); openAiForPost(post.id, post.body); }} className="feed-action" aria-label="Ask Whisper AI about this post" title="Ask Whisper AI"><Sparkles size={16} /></button>
                  <PreviewLikeButton
                    liked={Boolean(feed.liked[post.id])}
                    count={feed.likeCount[post.id] ?? post.like_count ?? 0}
                    reduced={Boolean(reducedMotion)}
                    onPress={() => feed.toggleLike(post.id)}
                  />
                  <Link
                    href={`/post/${encodeURIComponent(post.id)}`}
                    aria-label={`${replies} replies; open thread`}
                  >
                    <MessageCircle size={17} />
                    <span>{compactCount(replies)}</span>
                  </Link>
                  <Metric
                    icon={<Repeat2 size={17} />}
                    value={post.repost_count ?? 0}
                    label="reposts"
                  />
                  <button
                    type="button"
                    onClick={() => feed.sharePost(post)}
                    aria-label="Share this whisper"
                    className="dashboard-feed-share"
                  >
                    <Share2 size={18} />
                  </button>
                </footer>
              </article>
            );
          })
        )}
      </div>

      {!feed.loading && visible.length > 0 ? (
        <div className="dashboard-feed-more">
          <Link href="/public-feed" className="dashboard-feed-more-link">
            View all whispers <ArrowRight size={13} aria-hidden />
          </Link>
        </div>
      ) : null}

      <FeedPhotoViewer
        src={photoUrl}
        viewOnce={photoViewOnce}
        onClose={closePhoto}
        photoIndex={photoGallery?.index ?? 0}
        photoCount={photoGallery?.count ?? 1}
        onNavigate={navigatePhotoGallery}
      />
    </section>
  );
}
