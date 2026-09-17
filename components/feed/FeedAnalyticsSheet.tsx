"use client";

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
 * Per-post analytics, X style: the bar-chart icon opens the numbers behind
 * the counts — views, likes, replies, reposts, saves and the engagement rate
 * X defines as engagements over impressions.
 *
 * TWO HONESTIES ARE BAKED IN. Saves are shown only as the viewer's own state
 * ("Saved by you" / "Not saved") because saves are private and no total
 * exists; and the engagement rate divides by real impressions, so a post
 * nobody has seen reads 0.0% rather than a division-by-zero fantasy. A metric
 * nobody wrote is worse than a metric that reads zero.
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
  const views = post?.view_count ?? 0;
  const rate = engagementRate({ views, likes, replies, reposts });

  const rows = [
    { icon: Eye, label: "Views", value: formatFullCount(views) },
    { icon: Heart, label: "Likes", value: formatFullCount(likes) },
    { icon: MessageCircle, label: "Replies", value: formatFullCount(replies) },
    { icon: Repeat2, label: "Reposts", value: formatFullCount(reposts) },
  ];

  return (
    <Modal
      open={Boolean(post)}
      onClose={onClose}
      variant="sheet"
      title="Post analytics"
      className="feed-sheet"
    >
      <div className="feed-sheet-body">
        {post && (
          <>
            <p className="feed-sheet-quote">{shareExcerpt(post.body, 160)}</p>
            <p className="feed-sheet-meta">{fullPostDate(post.created_at)}</p>
          </>
        )}

        <div className="feed-analytics-grid" role="list" aria-label="Engagement totals">
          {rows.map((row) => (
            <div key={row.label} className="feed-analytics-cell" role="listitem">
              <row.icon size={16} aria-hidden />
              <strong className="tabular-nums">{row.value}</strong>
              <span>{row.label}</span>
            </div>
          ))}
        </div>

        <div className="feed-analytics-rate">
          <span className="feed-analytics-rate-icon" aria-hidden>
            <BarChart3 size={15} />
          </span>
          <div>
            <strong className="tabular-nums">{rate.toFixed(1)}%</strong>
            <span>engagement rate</span>
          </div>
          <p>Likes, replies and reposts over views — the way X scores a post.</p>
        </div>

        {saved !== null && (
          <p className="feed-analytics-saved">
            <Bookmark size={13} aria-hidden fill={saved ? "currentColor" : "none"} />
            {saved ? "Saved by you" : "Not saved by you"}
          </p>
        )}

        <button type="button" onClick={onClose} className="feed-sheet-cancel">
          Close
        </button>
      </div>
    </Modal>
  );
}
