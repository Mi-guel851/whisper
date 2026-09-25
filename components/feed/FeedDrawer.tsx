"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import {
  BarChart3,
  Bookmark,
  Compass,
  Crown,
  Gamepad2,
  Megaphone,
  Settings,
  User,
  Users,
  type LucideIcon,
} from "lucide-react";
import FeedAvatar from "./FeedAvatar";
import FeedDiscovery from "./FeedDiscovery";
import OfficialBadge from "./OfficialBadge";
import { CREATOR_ROUTE } from "@/lib/creator";
import WhisperCoinIcon from "@/components/WhisperCoinIcon";
import { supabase } from "@/lib/supabase/client";
import type { FeedPost } from "@/lib/feed";
import { tween } from "@/lib/motion";
import { vibrate, HAPTIC } from "@/lib/haptics";

/**
 * The feed's left drawer — everything that used to sit on top of the timeline.
 *
 * Faster animation: scrim tween.fast (0.17s -> 0.11s), panel spring 420/34/0.7
 * for instant open/close. Previously gentle 220/30/1 felt laggy.
 */

type NavRow = {
  href: string;
  label: string;
  icon: LucideIcon;
};

const PRIMARY_ROWS: NavRow[] = [
  { href: "/profile", label: "Profile", icon: User },
  { href: "/friends", label: "Friends", icon: Users },
  { href: "/discover", label: "Discover", icon: Compass },
  { href: "/saved-posts", label: "Saved posts", icon: Bookmark },
  { href: "/analytics", label: "Your stats", icon: BarChart3 },
  { href: "/games", label: "Games", icon: Gamepad2 },
];

const FOOTER_ROWS: NavRow[] = [
  { href: "/premium", label: "Whisper+", icon: Crown },
  { href: "/settings", label: "Settings and privacy", icon: Settings },
];

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])';

type FeedDrawerProps = {
  open: boolean;
  onClose: () => void;
  authorId: string;
  displayName: string;
  handle: string | null;
  question: string;
  spotlight: FeedPost | null;
  surprising: boolean;
  onAnswerQuestion: () => void;
  onOpenSpotlight: (post: FeedPost) => void;
  onSurprise: () => void;
  onStartPoll: () => void;
  reducedMotion: boolean;
  isCreator?: boolean;
};

export default function FeedDrawer({
  open,
  onClose,
  authorId,
  displayName,
  handle,
  question,
  spotlight,
  surprising,
  onAnswerQuestion,
  onOpenSpotlight,
  onSurprise,
  onStartPoll,
  reducedMotion,
  isCreator = false,
}: FeedDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const [coins, setCoins] = useState<number | null>(null);

  useEffect(() => {
    if (!open || !authorId) return;
    let cancelled = false;

    (async () => {
      const { data } = await supabase
        .from("coins")
        .select("balance")
        .eq("user_id", authorId)
        .maybeSingle();
      if (!cancelled) setCoins(typeof data?.balance === "number" ? data.balance : null);
    })();

    return () => {
      cancelled = true;
    };
  }, [open, authorId]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
        return;
      }

      if (event.key !== "Tab" || !panelRef.current) return;

      const focusable = Array.from(
        panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)
      ).filter((el) => el.offsetParent !== null);

      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [onClose]
  );

  useEffect(() => {
    if (!open) return;

    restoreFocusRef.current = document.activeElement as HTMLElement | null;

    const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
    const { overflow, paddingRight } = document.body.style;
    document.body.style.overflow = "hidden";
    if (scrollbarWidth > 0) document.body.style.paddingRight = `${scrollbarWidth}px`;

    document.addEventListener("keydown", handleKeyDown, true);

    const raf = requestAnimationFrame(() => {
      const target = panelRef.current?.querySelector<HTMLElement>(FOCUSABLE);
      (target ?? panelRef.current)?.focus();
    });

    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("keydown", handleKeyDown, true);
      document.body.style.overflow = overflow;
      document.body.style.paddingRight = paddingRight;
      restoreFocusRef.current?.focus?.();
    };
  }, [open, handleKeyDown]);

  const closeOnNavigate = useCallback(() => {
    vibrate(HAPTIC.tap);
    onClose();
  }, [onClose]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="feed-drawer-layer">
          <motion.div
            className="feed-drawer-scrim"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={tween.fast}
            onClick={onClose}
          />

          <motion.aside
            ref={panelRef}
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            tabIndex={-1}
            className="feed-drawer"
            initial={{ x: "-100%" }}
            animate={{ x: 0 }}
            exit={{ x: "-100%" }}
            transition={reducedMotion ? { duration: 0.09 } : { type: "spring", stiffness: 420, damping: 34, mass: 0.7 }}
            drag={reducedMotion ? false : "x"}
            dragConstraints={{ left: 0, right: 0 }}
            dragElastic={{ left: 0.35, right: 0 }}
            dragMomentum={false}
            onDragEnd={(_, info) => {
              if (info.offset.x < -80 || info.velocity.x < -420) onClose();
            }}
          >
            <div className="feed-drawer-scroll">
              <header className="feed-drawer-head">
                <Link
                  href="/profile"
                  onClick={closeOnNavigate}
                  className="feed-drawer-identity"
                >
                  <FeedAvatar authorId={authorId} size={48} />
                  <span className="feed-drawer-names">
                    <span className="feed-drawer-name">
                      {displayName}
                      {isCreator && (
                        <span className="ml-1.5 inline-flex align-middle">
                          <OfficialBadge label="Creator" />
                        </span>
                      )}
                    </span>
                    {handle && <span className="feed-drawer-handle">@{handle}</span>}
                  </span>
                </Link>

                {coins !== null && (
                  <Link
                    href="/premium"
                    onClick={closeOnNavigate}
                    className="feed-drawer-stats"
                  >
                    <WhisperCoinIcon size={14} />
                    <strong className="tabular-nums">{coins}</strong>
                    <span>{coins === 1 ? "coin" : "coins"}</span>
                  </Link>
                )}
              </header>

              <div className="feed-drawer-discovery">
                <FeedDiscovery
                  question={question}
                  spotlight={spotlight}
                  surprising={surprising}
                  onAnswerQuestion={() => {
                    onClose();
                    onAnswerQuestion();
                  }}
                  onOpenSpotlight={(post) => {
                    onClose();
                    onOpenSpotlight(post);
                  }}
                  onSurprise={() => {
                    onClose();
                    onSurprise();
                  }}
                  reducedMotion={reducedMotion}
                />
              </div>

              <button
                type="button"
                onClick={() => {
                  vibrate(HAPTIC.select);
                  onClose();
                  onStartPoll();
                }}
                className="feed-drawer-poll"
              >
                <BarChart3 size={16} aria-hidden />
                <span>
                  Start a poll
                  <small>Ask the feed to pick a side</small>
                </span>
              </button>

              {isCreator && (
                <Link
                  href={CREATOR_ROUTE}
                  onClick={closeOnNavigate}
                  className="feed-drawer-poll feed-drawer-official"
                >
                  <Megaphone size={16} aria-hidden />
                  <span>
                    Create official post
                    <small>Publish an announcement as Whisper</small>
                  </span>
                </Link>
              )}

              <nav className="feed-drawer-nav" aria-label="Go to">
                {PRIMARY_ROWS.map(({ href, label, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    onClick={closeOnNavigate}
                    className="feed-drawer-row"
                  >
                    <Icon size={19} aria-hidden />
                    {label}
                  </Link>
                ))}
              </nav>

              <nav className="feed-drawer-nav is-footer" aria-label="Account">
                {FOOTER_ROWS.map(({ href, label, icon: Icon }) => (
                  <Link
                    key={href}
                    href={href}
                    onClick={closeOnNavigate}
                    className="feed-drawer-row is-quiet"
                  >
                    <Icon size={18} aria-hidden />
                    {label}
                  </Link>
                ))}
              </nav>
            </div>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    document.body
  );
}
