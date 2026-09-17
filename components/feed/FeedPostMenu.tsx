"use client";

import { useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Ban,
  BarChart3,
  Bookmark,
  Copy,
  EyeOff,
  Flag,
  Languages,
  PenLine,
  Share2,
  Trash2,
  Link2,
  FileText,
} from "lucide-react";
import type { FeedPost } from "@/lib/feed";
import { vibrate, HAPTIC } from "@/lib/haptics";

type FeedPostMenuProps = {
  post: FeedPost | null;
  isMine: boolean;
  saved: boolean | null;
  onClose: () => void;
  onCopyLink: (post: FeedPost) => void;
  onCopyText: (post: FeedPost) => void;
  onShare: (post: FeedPost) => void;
  onToggleSave: (post: FeedPost) => void;
  onQuote: (post: FeedPost) => void;
  onTranslate: (post: FeedPost) => void;
  onOpenAnalytics: (post: FeedPost) => void;
  onHide: (post: FeedPost) => void;
  onReport: (post: FeedPost) => void;
  onBlock: (post: FeedPost) => void;
  onDelete: (post: FeedPost) => void;
};

type ActionItem = {
  key: string;
  label: string;
  icon: React.ElementType;
  danger?: boolean;
  hidden?: boolean;
  action: (post: FeedPost) => void;
};

export default function FeedPostMenu({
  post,
  isMine,
  saved,
  onClose,
  onCopyLink,
  onCopyText,
  onShare,
  onToggleSave,
  onQuote,
  onTranslate,
  onOpenAnalytics,
  onHide,
  onReport,
  onBlock,
  onDelete,
}: FeedPostMenuProps) {
  // Lock body scroll when open
  useEffect(() => {
    if (!post) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [post]);

  // Escape to close
  useEffect(() => {
    if (!post) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [post, onClose]);

  const run = (action: (post: FeedPost) => void) => () => {
    if (!post) return;
    vibrate(HAPTIC.tap);
    onClose();
    // No delay - instant start per spec, action after close
    setTimeout(() => action(post), 0);
  };

  const items: ActionItem[] = [
    {
      key: "save",
      label: saved ? "Unsave" : "Save",
      icon: Bookmark,
      hidden: saved === null,
      action: onToggleSave,
    },
    { key: "quote", label: "Quote", icon: PenLine, action: onQuote },
    { key: "share", label: "Share", icon: Share2, action: onShare },
    { key: "copyLink", label: "Copy Link", icon: Link2, action: onCopyLink },
    { key: "copyText", label: "Copy Text", icon: FileText, action: onCopyText },
    { key: "translate", label: "Translate", icon: Languages, action: onTranslate },
    { key: "analytics", label: "Analytics", icon: BarChart3, action: onOpenAnalytics },
    {
      key: "notInterested",
      label: "Not Interested",
      icon: EyeOff,
      hidden: isMine,
      action: onHide,
    },
    {
      key: "report",
      label: "Report",
      icon: Flag,
      danger: true,
      hidden: isMine,
      action: onReport,
    },
    {
      key: "block",
      label: "Block",
      icon: Ban,
      danger: true,
      hidden: isMine,
      action: onBlock,
    },
    {
      key: "delete",
      label: "Delete",
      icon: Trash2,
      danger: true,
      hidden: !isMine,
      action: onDelete,
    },
  ].filter((i) => !i.hidden) as ActionItem[];

  return (
    <AnimatePresence>
      {post && (
        <>
          {/* Backdrop - semi-transparent dark overlay */}
          <motion.div
            key="backdrop"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            onClick={onClose}
            className="fixed inset-0 z-[999] bg-black/60 backdrop-blur-[2px]"
            aria-hidden
          />

          {/* Sheet - compact bottom sheet, max 40% height, premium feel */}
          <motion.div
            key="sheet"
            initial={{ y: "100%" }}
            animate={{ y: 0 }}
            exit={{ y: "100%" }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className="fixed inset-x-0 bottom-0 z-[1000] mx-auto flex max-h-[40vh] w-full max-w-[640px] flex-col overflow-hidden rounded-t-[28px] border-t border-white/[0.08] shadow-[0_-12px_40px_rgba(0,0,0,0.4),0_-1px_0_rgba(255,255,255,0.08)_inset] dark:shadow-[0_-12px_40px_rgba(0,0,0,0.6)]"
            style={{
              background: "var(--theme-surface-solid, #ffffff)",
            }}
          >
            {/* Drag handle */}
            <div className="flex shrink-0 justify-center pb-1 pt-3">
              <span className="h-1.5 w-10 rounded-full bg-black/15 dark:bg-white/20" />
            </div>

            {/* Content - scrollable if needed but capped to 40vh */}
            <div className="flex-1 overflow-y-auto px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-2">
              {/* Compact grid - 3 columns on mobile, premium pill/card buttons */}
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                {items.map((item) => {
                  const Icon = item.icon;
                  const isDanger = item.danger;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={run(item.action)}
                      className={`group flex flex-col items-center justify-center gap-1.5 rounded-[16px] border px-2 py-3.5 text-center transition-all active:scale-[0.96] ${
                        isDanger
                          ? "border-red-500/15 bg-red-500/[0.06] text-red-500 hover:bg-red-500/[0.10] dark:border-red-500/20 dark:bg-red-500/[0.08]"
                          : "border-black/[0.06] bg-black/[0.03] text-zinc-700 hover:bg-black/[0.06] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-zinc-200 dark:hover:bg-white/[0.10]"
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 items-center justify-center rounded-full ${
                          isDanger
                            ? "bg-red-500/15 text-red-500"
                            : "bg-black/[0.06] text-zinc-700 dark:bg-white/[0.10] dark:text-zinc-100"
                        }`}
                      >
                        <Icon size={18} strokeWidth={2.1} />
                      </span>
                      <span className="text-[11px] font-semibold leading-tight tracking-[-0.01em]">
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Cancel - subtle, not tall */}
              <button
                type="button"
                onClick={onClose}
                className="mt-3 w-full rounded-full bg-black/[0.06] py-3 text-[13px] font-bold text-zinc-700 transition hover:bg-black/[0.08] active:scale-[0.98] dark:bg-white/[0.08] dark:text-zinc-200 dark:hover:bg-white/[0.12]"
              >
                Cancel
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
