"use client";
import { AnimatePresence } from "framer-motion";


import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import Image from "next/image";
import { motion } from "framer-motion";
import { Check, Heart, Sparkles } from "lucide-react";

import { peekSession } from "@/lib/supabase/session";
import { supabase } from "@/lib/supabase/client";
import { usePromptSession } from "@/lib/usePromptSession";
import { usePageActive } from "@/lib/usePageActive";
import { isTermsPromptOpen, setFollowPromptOpen, subscribePromptState } from "@/lib/promptBus";
import { isAnnouncementPresent, subscribeAnnouncementPresence } from "@/lib/announcementPresence";
import { callSession } from "@/lib/calls/callSession";
import { withRequestDeadline } from "@/lib/requestDeadline";
import { loginIdentity } from "@/shared/loginTerms";
import { armFollowPrompt, followDecision } from "@/shared/followPromptSchedule";
import { activeSocialLinks, type SocialLink } from "@/lib/socialLinks";
import SocialIcon, { SOCIAL_LABELS, SOCIAL_SURFACES } from "@/components/SocialIcon";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring, tween } from "@/lib/motion";
import { notifyIntroSettled } from "@/lib/introPrompts";
import { assistantHiddenOn } from "@/lib/ai/pageContext";
import Button from "./Button";
import Modal from "./Modal";

/** The server persists four randomized slots per account per UTC calendar week.
 * No per-launch/sign-in bypass and no permanent opt-out inferred from link taps.
 * Only eligible foreground screens can claim a slot; terms and calls go first. */
const OPENED_KEY = "whisper-social-opened-v3";

function readFlag(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch (error) {
    console.warn("[social prompt] could not read opened links:", error);
    return null;
  }
}

function writeFlag(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch (error) {
    console.warn("[social prompt] could not save opened links:", error);
  }
}

function readOpenedFor(userId: string): Set<string> {
  const raw = readFlag(`${OPENED_KEY}:${userId}`);
  return new Set(raw ? raw.split(",").filter(Boolean) : []);
}

export default function SocialFollowPrompt() {
  const pathname = usePathname();
  const reduced = useSafeReducedMotion();
  const session = usePromptSession();
  const userId = session?.user.id;
  const login = loginIdentity(session ?? null);
  const active = usePageActive();
  const termsOpen = useSyncExternalStore(subscribePromptState, isTermsPromptOpen, () => true);
  const announcementOpen = useSyncExternalStore(subscribeAnnouncementPresence, isAnnouncementPresent, () => false);
  const call = useSyncExternalStore(callSession.subscribe, callSession.getSnapshot, callSession.getSnapshot);
  const callBusy = !["idle", "ended", "error"].includes(call.status);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [opened, setOpened] = useState<Set<string>>(() => new Set());
  const links = useMemo(() => activeSocialLinks(), []);
  const routeAllowed = !assistantHiddenOn(pathname) && pathname !== "/banned" && !pathname.startsWith("/auth/");
  const enabled = !!userId && routeAllowed && active && !termsOpen && !callBusy && !announcementOpen && links.length > 0;
  const open = !!login && openFor === login && enabled;

  useEffect(() => {
    setFollowPromptOpen(open);
    return () => setFollowPromptOpen(false);
  }, [open]);

  useEffect(() => {
    if (!enabled || !userId || !login || open) {
      if (!termsOpen && !open) notifyIntroSettled();
      return;
    }
    return armFollowPrompt({
      eligible: () => document.visibilityState === "visible" && loginIdentity(peekSession() ?? null) === login &&
        !isTermsPromptOpen() && !isAnnouncementPresent() && ["idle", "ended", "error"].includes(callSession.getSnapshot().status),
      claim: async () => {
        const { data, error } = await withRequestDeadline(supabase.rpc("claim_social_follow_prompt"), 12_000);
        if (error) throw error;
        return followDecision(data);
      },
      show: () => { setOpened(readOpenedFor(userId)); setOpenFor(login); },
      settled: notifyIntroSettled,
      onError: error => console.warn("[social prompt] schedule unavailable:", error),
    });
  }, [enabled, login, open, termsOpen, userId]);

  const close = useCallback(() => {
    setOpenFor(null);
    notifyIntroSettled();
  }, []);

  const handleFollow = useCallback((link: SocialLink) => {
    if (!userId) return;
    setOpened(previous => {
      const next = new Set(previous).add(link.platform);
      writeFlag(`${OPENED_KEY}:${userId}`, Array.from(next).join(","));
      return next;
    });
    close();
    window.open(link.url, "_blank", "noopener,noreferrer");
  }, [close, userId]);

  if (links.length === 0) return <AnimatePresence propagate>{null}</AnimatePresence>;

  return <AnimatePresence propagate>{(
    <Modal open={open} onClose={close} size="sm" showClose className="overflow-hidden">
      <div className="relative px-6 pb-6 pt-8 text-center">
        {/* Brand wash behind the ghost. Same radial-over-panel treatment as the
            streak payout dialog, in Whisper's purple rather than amber, so the two
            celebratory dialogs read as the same family. */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-40"
          style={{
            background:
              "radial-gradient(58% 68% at 50% 0%, rgba(167,139,250,0.24) 0%, rgba(192,68,145,0.10) 44%, transparent 74%)",
          }}
        />

        <motion.div
          initial={reduced ? { opacity: 0 } : { scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={reduced ? tween.base : spring.snappy}
          className="relative mx-auto grid h-16 w-16 place-items-center rounded-[1.35rem]"
          style={{
            background: "linear-gradient(140deg, #22d3ee 0%, #a78bfa 52%, #c04491 100%)",
            boxShadow: "var(--elev-2), inset 0 1px 0 rgba(255,255,255,0.42)",
          }}
        >
          <Image src="/brand-mark.png" alt="" width={34} height={34} aria-hidden />
          {/* One small orbiting spark rather than a shower. The brief rules out
              motion that feels excessive, and this dialog opens uninvited — it has
              to earn attention quietly. */}
          {!reduced && (
            <motion.span
              aria-hidden
              className="absolute -right-1.5 -top-1.5 grid h-6 w-6 place-items-center rounded-full bg-white text-[#7c3aed] shadow-md"
              animate={{ scale: [1, 1.14, 1], rotate: [0, 12, 0] }}
              transition={{ duration: 2.6, repeat: Infinity, ease: "easeInOut" }}
            >
              <Sparkles size={13} />
            </motion.span>
          )}
        </motion.div>

        <motion.div
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={reduced ? tween.base : { ...tween.base, delay: 0.1 }}
        >
          <h2 className="mt-4 text-[1.3rem] font-black leading-tight text-white">
            Whisper is better with you
          </h2>
          <p className="mx-auto mt-2 max-w-[17rem] text-[13px] leading-relaxed theme-text-muted">
            Follow us for new features, prompts and drops before anyone else.
          </p>

          {/* One row, wrapping. A grid with a fixed column count would leave a
              lone tile stranded on its own line when a platform is unconfigured. */}
          <div className="mt-5 flex flex-wrap items-start justify-center gap-3">
            {links.map((link, i) => {
              const surface = SOCIAL_SURFACES[link.platform];
              const label = SOCIAL_LABELS[link.platform];
              const isOpened = opened.has(link.platform);
              return (
                <motion.button
                  key={link.platform}
                  type="button"
                  onClick={() => handleFollow(link)}
                  /* Says "opened", not "following": tapping a tile is all this
                     device can actually observe, and claiming a follow it cannot
                     verify would be a lie told in an accessibility label. */
                  aria-label={
                    isOpened
                      ? `Open Whisper on ${label} again — already opened`
                      : `Follow Whisper on ${label}`
                  }
                  className="group flex w-[4.5rem] flex-col items-center gap-2 rounded-2xl p-1.5 outline-none"
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={
                    reduced ? tween.base : { ...spring.snappy, delay: 0.16 + i * 0.05 }
                  }
                  
                >
                  <span
                    className="relative grid h-12 w-12 place-items-center rounded-2xl transition-transform duration-200 group-hover:-translate-y-0.5"
                    style={{
                      background: surface.bg,
                      color: surface.fg,
                      /* The rim is what stops X's and TikTok's pure black from
                         disappearing into a dark panel. */
                      boxShadow:
                        "0 6px 16px rgba(0,0,0,0.28), inset 0 0 0 1px rgba(255,255,255,0.16)",
                      opacity: isOpened ? 0.55 : 1,
                    }}
                  >
                    <SocialIcon platform={link.platform} size={22} />
                    {isOpened && (
                      <span
                        aria-hidden
                        className="absolute -bottom-1 -right-1 grid h-[1.1rem] w-[1.1rem] place-items-center rounded-full"
                        style={{
                          background: "var(--theme-success)",
                          color: "#04150d",
                          boxShadow: "0 2px 6px rgba(0,0,0,0.35)",
                        }}
                      >
                        <Check size={11} strokeWidth={3.2} />
                      </span>
                    )}
                  </span>
                  <span className="w-full truncate text-[10.5px] font-bold leading-none theme-text-muted">
                    {link.handle || label}
                  </span>
                </motion.button>
              );
            })}
          </div>

          <Button className="mt-6" size="md" fullWidth onClick={close}>
            Maybe later
          </Button>

          <p className="mt-3 inline-flex items-center gap-1.5 text-[11px] theme-text-subtle">
            <Heart size={11} />
            Four gentle reminders a week
          </p>
        </motion.div>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
