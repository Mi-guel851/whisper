"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef } from "react";
import {
  ArrowRight,
  BarChart3,
  Globe,
  Heart,
  Image as ImageIcon,
  MessageCircle,
  Repeat2,
  Share2,
} from "lucide-react";

import FeedAvatar from "@/components/feed/FeedAvatar";
import OfficialBadge from "@/components/feed/OfficialBadge";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { useAnonNames } from "@/lib/anonNames";
import { isCreatorPost, OFFICIAL_IDENTITY } from "@/lib/creator";
import { compactCount, timeAgo, topicMeta } from "@/lib/feed";
import { recordImpressions } from "@/lib/feedApi";
import PublicFeedComposeBar from "./PublicFeedComposeBar";
import type { DashboardFeedController } from "./useDashboardFeed";

/**
 * SECTIONS 3 + 4 — THE PUBLIC FEED ON HOME.
 *
 * The head row and the compose bar are `PublicFeedComposeBar`; below them the
 * feed's first page renders as cards in the redesign's anatomy:
 *
 *   head     avatar in a purple-tinted ring · bold name with the official or
 *            verified seal · "2h ago" plus the globe that says public
 *   body     the whisper, with the media note when it carries a photo or poll
 *   footer   like · comments · reposts, share pushed to the right edge
 *
 * Behaviour is untouched: the card links to the thread, the heart is the
 * optimistic like, the share icon is the controller's share sheet/clipboard
 * path. Only the surface moves — same `--theme-card`, same hairline, same
 * 16px radius the dashboard's cards have always used.
 */

function Metric({ icon, value, label }: { icon: React.ReactNode; value: number; label: string }) {
  return (
    <span
      className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-[var(--theme-text-muted)]"
      aria-label={`${value} ${label}`}
    >
      {icon}
      <span>{compactCount(value)}</span>
    </span>
  );
}

export default function PublicFeedPreview({ feed }: { feed: DashboardFeedController }) {
  const visible = feed.posts;
  const nameOf = useAnonNames(visible.map((post) => post.author_id));

  /* VIEWS — the home feed is a reading surface, so a card the reader stops on
     is a view, signed-in or not: `/api/feed/view` attributes it to the
     session's user or to the guest cookie, and the ledger's key dedupes
     repeats. Same rule as the full feed — a 40px slice on screen counts, and
     a card re-arms only once it has clearly left the viewport. */
  const observer = useRef<IntersectionObserver | null>(null);
  const observedNodes = useRef<Set<HTMLElement>>(new Set());
  const viewState = useRef<Map<HTMLElement, { viewed: boolean }>>(new Map());
  const pending = useRef<string[]>([]);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const flushImpressions = useCallback(async () => {
    const batch = [...new Set(pending.current)];
    pending.current = [];
    if (!batch.length) return;
    await recordImpressions(batch);
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const instance = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const node = entry.target as HTMLElement;
          const state = viewState.current.get(node) ?? { viewed: false };
          const enoughOnScreen = entry.intersectionRect.height >= 40;
          if (entry.isIntersecting && enoughOnScreen && !state.viewed) {
            const postId = node.dataset.postId;
            if (postId) {
              state.viewed = true;
              pending.current.push(postId);
              if (flushTimer.current) clearTimeout(flushTimer.current);
              flushTimer.current = setTimeout(() => void flushImpressions(), 900);
            }
          }
          if (entry.intersectionRatio <= 0.2) state.viewed = false;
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
      /* A reader who leaves mid-glance still read those cards. */
      void flushImpressions();
    };
  }, [flushImpressions]);

  const cardRef = useCallback((node: HTMLElement | null) => {
    if (!node) return;
    observedNodes.current.add(node);
    observer.current?.observe(node);
  }, []);

  return (
    <section aria-labelledby="community-title" className="min-w-0">
      <span id="community-title" className="sr-only">
        Public feed
      </span>

      <PublicFeedComposeBar onPosted={feed.prependPost} />

      <div className="mt-3 grid gap-2.5" aria-live="polite" aria-busy={feed.loading}>
        {feed.loading ? (
          Array.from({ length: 2 }).map((_, index) => (
            <div
              key={index}
              className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card)] p-4 opacity-60"
            >
              <div className="flex items-center gap-3">
                <span className="h-10 w-10 rounded-full bg-[var(--theme-border)]" />
                <span className="grid flex-1 gap-2">
                  <span className="block h-2.5 w-1/3 rounded bg-[var(--theme-border)]" />
                  <span className="block h-2 w-1/4 rounded bg-[var(--theme-border)]" />
                </span>
              </div>
              <span className="mt-3 block h-2.5 w-full rounded bg-[var(--theme-border)]" />
              <span className="mt-2 block h-2.5 w-4/5 rounded bg-[var(--theme-border)]" />
            </div>
          ))
        ) : visible.length === 0 ? (
          <div className="grid min-h-52 place-items-center gap-1.5 rounded-2xl border border-dashed border-[var(--theme-border)] bg-[var(--theme-card)] p-6 text-center">
            <span className="text-[28px] text-[var(--theme-accent-purple)]">◌</span>
            <strong className="text-[13px] font-extrabold text-[var(--theme-text)]">
              No public whispers here yet
            </strong>
            <p className="text-[11px] text-[var(--theme-text-muted)]">
              Start an anonymous conversation in the full community feed.
            </p>
            <Link
              href="/public-feed"
              className="mt-1 inline-flex items-center gap-1 text-[12px] font-extrabold text-[var(--theme-accent-purple)]"
            >
              Open Public Feed <ArrowRight size={13} />
            </Link>
          </div>
        ) : (
          visible.map((post) => {
            const official = isCreatorPost(post);
            const topic = topicMeta(post.topic);
            const replies = post.reply_count ?? post.children.length;
            return (
              <article
                key={post.id}
                ref={cardRef}
                data-post-id={post.id}
                className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card)] p-4 transition-colors hover:border-[color-mix(in_srgb,var(--theme-accent-purple)_30%,var(--theme-border))]"
              >
                <header className="flex items-center gap-3">
                  <span className="shrink-0 rounded-full p-[2px] ring-2 ring-[color-mix(in_srgb,var(--theme-accent-purple)_45%,transparent)]">
                    <FeedAvatar authorId={post.author_id} official={official} size={40} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex min-w-0 items-center gap-1.5">
                      <strong className="truncate text-[14px] font-extrabold text-[var(--theme-text)]">
                        {official ? OFFICIAL_IDENTITY.name : nameOf(post.author_id)}
                      </strong>
                      {official ? <OfficialBadge /> : post.author_verified ? <VerifiedBadge /> : null}
                    </div>
                    <span className="mt-0.5 flex items-center gap-1.5 text-[11px] font-medium text-[var(--theme-text-muted)]">
                      {timeAgo(post.created_at)}
                      <Globe size={12} className="text-[var(--theme-accent-purple)]" aria-label="Public" />
                    </span>
                  </div>
                  {topic ? (
                    <Link
                      href={`/public-feed?topic=${topic.key}`}
                      className="shrink-0 rounded-full border border-[color-mix(in_srgb,var(--theme-accent-purple)_26%,transparent)] bg-[color-mix(in_srgb,var(--theme-accent-purple)_8%,transparent)] px-2.5 py-1 text-[10px] font-extrabold text-[var(--theme-accent-purple)]"
                    >
                      {topic.emoji} {topic.label}
                    </Link>
                  ) : null}
                </header>

                <Link href={`/post/${encodeURIComponent(post.id)}`} className="mt-2.5 block">
                  <p className="whitespace-pre-wrap break-words text-[13.5px] leading-[1.55] text-[var(--theme-text)]">
                    {post.body}
                  </p>
                  {(post.has_image || post.poll_options?.length) && (
                    <span className="mt-2 inline-flex items-center gap-1.5 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-card)] px-2 py-1 text-[10.5px] font-bold text-[var(--theme-text-muted)]">
                      {post.has_image ? (
                        <>
                          <ImageIcon size={13} /> Anonymous photo
                        </>
                      ) : (
                        <>
                          <BarChart3 size={13} /> Community poll
                        </>
                      )}
                    </span>
                  )}
                </Link>

                <footer className="mt-3 flex items-center gap-4">
                  <button
                    type="button"
                    onClick={() => feed.toggleLike(post.id)}
                    className={`inline-flex min-h-11 items-center gap-1.5 pr-2 text-[12.5px] font-semibold ${
                      feed.liked[post.id] ? "text-[var(--theme-accent-pink)]" : "text-[var(--theme-text-muted)]"
                    }`}
                    aria-label={`${feed.liked[post.id] ? "Unlike" : "Like"} this whisper`}
                    aria-pressed={feed.liked[post.id]}
                  >
                    <Heart size={16} fill={feed.liked[post.id] ? "currentColor" : "none"} />
                    <span>{compactCount(feed.likeCount[post.id] ?? post.like_count ?? 0)}</span>
                  </button>
                  <Link
                    href={`/post/${encodeURIComponent(post.id)}`}
                    aria-label={`${replies} replies; open thread`}
                    className="inline-flex min-h-11 items-center gap-1.5 pr-2 text-[12.5px] font-semibold text-[var(--theme-text-muted)]"
                  >
                    <MessageCircle size={16} />
                    <span>{compactCount(replies)}</span>
                  </Link>
                  <Metric
                    icon={<Repeat2 size={16} />}
                    value={post.repost_count ?? 0}
                    label="reposts"
                  />
                  <button
                    type="button"
                    onClick={() => feed.sharePost(post)}
                    aria-label="Share this whisper"
                    className="ml-auto inline-flex min-h-11 w-11 items-center justify-center rounded-full text-[var(--theme-text-muted)] transition-colors hover:text-[var(--theme-text)]"
                  >
                    <Share2 size={17} />
                  </button>
                </footer>
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
