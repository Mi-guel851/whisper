"use client";
import { SPRING_VARIANTS } from "@/lib/springs";


import { useEffect, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Ban,
  BarChart3,
  Bookmark,
  EyeOff,
  Flag,
  Languages,
  PenLine,
  Share2,
  Trash2,
  Link2,
  FileText,
  Pin,
  PinOff,
} from "lucide-react";
import { PIN_MENU_LABEL, UNPIN_MENU_LABEL } from "@/lib/profilePins";
import { useLocalePreferences } from "@/lib/localePreferences";
import { translationWorthwhile } from "@/lib/feedTranslate";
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
  /** Present only where pinning exists and the post is pinnable by the viewer. */
  pinned?: boolean | null;
  onTogglePin?: (post: FeedPost) => void;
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
  pinned = false,
  onTogglePin,
}: FeedPostMenuProps) {
  /* "Translate" is offered only when there is something to translate — the
     same rule as the inline control under the post (lib/feedTranslate.ts →
     shared/language.ts). A menu item that returns the post unchanged trains
     people to ignore the menu. */
  const { locale, languages } = useLocalePreferences();
  const canTranslate = useMemo(
    () => (post ? translationWorthwhile(post.body, locale, post.detected_language, languages) : false),
    [post, locale, languages],
  );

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
    /* Owner-only, and only where the server has pins at all: the page passes
       `onTogglePin` for the profile owner's own pinnable posts and nothing
       otherwise, so a visitor never sees another person's pin control. */
    {
      key: "pin",
      label: pinned ? UNPIN_MENU_LABEL : PIN_MENU_LABEL,
      icon: pinned ? PinOff : Pin,
      hidden: !onTogglePin,
      action: (post: FeedPost) => onTogglePin?.(post),
    },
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
    { key: "translate", label: "Translate", icon: Languages, hidden: !canTranslate, action: onTranslate },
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

          {/* The sheet uses only semantic theme colours. Tailwind's `dark:`
              variant follows the operating-system preference, not Whisper's
              data-theme attribute; mixing the two was why a light sheet could
              receive near-white dark-mode labels and icons. */}
          {/* Centred floating card — the app's house treatment for every
              pop-up: it pops in and stays in the middle of the viewport on
              every screen size instead of pinning to the bottom edge. The
              outer fixed wrapper does the centring; the inner card owns the
              pop animation so the two transforms never fight. */}
          <div className="pointer-events-none fixed inset-0 z-[1000] flex items-center justify-center p-4 sm:p-6">
          <motion.div
            key="sheet"
            initial={{ opacity: 0, scale: 0.95, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 6 }}
            transition={{ ...SPRING_VARIANTS.sheet }}
            className="feed-post-menu-sheet pointer-events-auto flex max-h-[70dvh] w-full max-w-[420px] flex-col overflow-hidden rounded-[28px]"
            role="dialog"
            aria-modal="true"
            aria-label="Post options"
          >
            <div className="flex-1 overflow-y-auto px-4 pb-4 pt-4">
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
                {items.map((item) => {
                  const Icon = item.icon;
                  const isDanger = item.danger;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={run(item.action)}
                      className={`feed-post-menu-item group flex flex-col items-center justify-center gap-1.5 rounded-[16px] border px-2 py-3.5 text-center active:scale-[0.96]${
                        isDanger ? " is-danger" : ""
                      }`}
                    >
                      <span className="feed-post-menu-icon flex h-9 w-9 items-center justify-center rounded-full">
                        <Icon size={18} strokeWidth={2.1} />
                      </span>
                      <span className="text-[11px] font-semibold leading-tight tracking-[-0.01em]">
                        {item.label}
                      </span>
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="feed-post-menu-cancel mt-3 w-full rounded-full py-3 text-[13px] font-bold active:scale-[0.98]"
              >
                Cancel
              </button>
            </div>
          </motion.div>
          </div>
        </>
      )}
    </AnimatePresence>
  );
}
