"use client";
import { AnimatePresence } from "framer-motion";


import { usePostViewCount } from "@/lib/useFeedImpressions";

import { BarChart3, Bookmark, Eye, Heart, MessageCircle, Repeat2 } from "lucide-react";
import Modal from "@/components/Modal";
import {
  engagementRate,
  formatFullCount,
  fullPostDate,
  shareExcerpt,
  type FeedPost,
} from "@/lib/feed";

/**
 * Per-post analytics — premium compact sheet (2026-09-17 fix).
 * - Native-feel: open 210ms, close 170ms (lib/motion sheetUp)
 * - Compact list, not large rectangular grid. Icons aligned, tabular nums, 44px rows.
 * - No X scoring copy — engagement rate explained as own metric: likes+replies+reposts / views.
 * - Saves shown only as viewer's own state (private, no total).
 */

type FeedAnalyticsSheetProps = {
  post: FeedPost | null;
  likes: number;
  replies: number;
  reposts: number;
  saved: boolean | null;
  onClose: () => void;
};

export default function FeedAnalyticsSheet({
  post,
  likes,
  replies,
  reposts,
  saved,
  onClose,
}: FeedAnalyticsSheetProps) {
  const views = usePostViewCount(post?.id ?? "", post?.view_count ?? 0, Boolean(post));
  const rate = engagementRate({ views, likes, replies, reposts });

  const rows = [
    { icon: Eye, label: "Views", value: formatFullCount(views) },
    { icon: Heart, label: "Likes", value: formatFullCount(likes) },
    { icon: MessageCircle, label: "Replies", value: formatFullCount(replies) },
    { icon: Repeat2, label: "Reposts", value: formatFullCount(reposts) },
  ];

  return <AnimatePresence propagate>{(
    <Modal
      open={Boolean(post)}
      onClose={onClose}
      variant="sheet"
      title="Analytics"
      className="feed-sheet"
    >
      <div className="feed-sheet-body" style={{ padding: "10px 18px 14px" }}>
        {post && (
          <>
            <p className="line-clamp-2 text-[13.5px] font-medium leading-[1.5] text-[var(--theme-text-secondary)]">{shareExcerpt(post.body, 160)}</p>
            <p className="mt-1 text-[11px] font-semibold tracking-wide text-[var(--theme-text-muted)]">{fullPostDate(post.created_at)}</p>
          </>
        )}

        <div className="mt-4 divide-y divide-[var(--theme-glass-border)] overflow-hidden rounded-2xl border border-[var(--theme-glass-border)] bg-[var(--fill-1)]" role="list" aria-label="Engagement totals">
          {rows.map((row) => (
            <div key={row.label} className="flex items-center gap-3 px-3 py-[11px]" role="listitem">
              <span className="grid h-7 w-7 place-items-center rounded-xl bg-[color-mix(in_srgb,var(--theme-accent-purple)_12%,transparent)] text-[var(--theme-accent-purple)]">
                <row.icon size={14} aria-hidden />
              </span>
              <span className="flex-1 text-[13.5px] font-semibold text-[var(--theme-text)]">{row.label}</span>
              <strong className="tabular-nums text-[13.5px] font-bold text-[var(--theme-text)]">{row.value}</strong>
            </div>
          ))}
        </div>

        <div className="mt-3 flex items-center gap-3 rounded-2xl border border-[var(--theme-glass-border)] bg-[linear-gradient(135deg,color-mix(in_srgb,var(--theme-accent-purple)_8%,transparent),transparent)] px-3 py-3">
          <span className="grid h-7 w-7 place-items-center rounded-xl bg-[var(--theme-text)] text-[var(--theme-bg)]" aria-hidden>
            <BarChart3 size={13} />
          </span>
          <div className="flex-1">
            <div className="flex items-baseline gap-2">
              <strong className="tabular-nums text-[14px] font-extrabold text-[var(--theme-text)]">{rate.toFixed(1)}%</strong>
              <span className="text-[11.5px] font-bold uppercase tracking-wide text-[var(--theme-text-muted)]">engagement rate</span>
            </div>
            <p className="mt-0.5 text-[11.5px] leading-[1.45] text-[var(--theme-text-muted)]">Likes, replies and reposts divided by views.</p>
          </div>
        </div>

        {saved !== null && (
          <p className="mt-3 flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--theme-text-muted)]">
            <Bookmark size={13} aria-hidden fill={saved ? "currentColor" : "none"} />
            {saved ? "Saved by you" : "Not saved by you"}
          </p>
        )}

        <button type="button" onClick={onClose} className="mt-4 w-full rounded-xl border border-[var(--theme-glass-border)] bg-[var(--fill-2)] py-3 text-[14px] font-bold text-[var(--theme-text)] transition active:scale-[0.99]">
          Close
        </button>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
