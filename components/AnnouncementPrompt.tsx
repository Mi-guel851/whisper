"use client";
import { AnimatePresence } from "framer-motion";


import { useEffect, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { BarChart3, Info, Megaphone, Wrench, Check } from "lucide-react";

import Modal from "@/components/Modal";
import { useAnnouncements, type Announcement } from "@/lib/announcements";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring, tween } from "@/lib/motion";
import { assistantHiddenOn } from "@/lib/ai/pageContext";
import { whenIntroSettled } from "@/lib/introPrompts";
import { isBlockingIntroOpen, subscribePromptState } from "@/lib/promptBus";
import { setAnnouncementPresent } from "@/lib/announcementPresence";

/**
 * The announcement popup.
 *
 * Modelled on components/SocialFollowPrompt.tsx — same cadence rules, same
 * "don't land on a page where it would be rude" gate, same dialog family — but
 * driven by a database row instead of a module constant, which is what makes it
 * reusable: an admin publishes an announcement and this is already the thing
 * that shows it.
 *
 * ONE AT A TIME. `active_announcements_for_me()` can return up to five; they are
 * queued and shown in sequence rather than stacked, because three dialogs at once
 * is not an announcement, it's an accident.
 *
 * The CTA is rendered from `cta_href`, which the API validated against an
 * allowlist of internal routes and https hosts Whisper already links to
 * (lib/admin/announcements.ts). An internal path becomes a `Link`; anything else
 * opens in a new tab with `noopener`, which is not optional on a
 * `target=_blank` — without it the opened page gets a handle on `window.opener`.
 */

const KIND_META = {
  info: { icon: Info, label: "Whisper update" },
  cta: { icon: Megaphone, label: "New on Whisper" },
  poll: { icon: BarChart3, label: "Your vote" },
  maintenance: { icon: Wrench, label: "Scheduled maintenance" },
} as const;

export default function AnnouncementPrompt() {
  const pathname = usePathname();
  const router = useRouter();
  const reduced = useSafeReducedMotion();
  const { current, voting, dismiss, vote } = useAnnouncements();
  const [voteError, setVoteError] = useState<{ id: string; text: string } | null>(null);
  /* Wait for the follow-socials intro beat to finish before revealing an
     announcement, so the two login-time popups never stack — the social prompt
     goes first, then this. `whenIntroSettled` resolves immediately if there is
     no social prompt (no links configured / cooldown / not eligible). */
  const [introDone, setIntroDone] = useState(false);
  const introBlocked = useSyncExternalStore(subscribePromptState, isBlockingIntroOpen, () => true);
  useEffect(
    () => whenIntroSettled(() => queueMicrotask(() => setIntroDone(true))),
    []
  );

  const announcementVisible = Boolean(current) && introDone && !introBlocked && !assistantHiddenOn(pathname);
  useEffect(() => {
    setAnnouncementPresent(announcementVisible);
    return () => setAnnouncementPresent(false);
  }, [announcementVisible]);

  /* The assistant's route list, reused rather than duplicated: the set of pages
     where an uninvited dialog is unwelcome is the same set. */
  if (assistantHiddenOn(pathname)) return <AnimatePresence propagate>{null}</AnimatePresence>;
  if (!current || !introDone || introBlocked) return <AnimatePresence propagate>{null}</AnimatePresence>;

  const meta = KIND_META[current.kind] ?? KIND_META.info;
  const Icon = meta.icon;

  const handleCta = () => {
    const href = current.cta_href;
    dismiss(current.id);
    if (!href) return;
    if (href.startsWith("/")) {
      router.push(href);
      return;
    }
    window.open(href, "_blank", "noopener,noreferrer");
  };

  const handleVote = async (optionIndex: number) => {
    setVoteError(null);
    const result = await vote(current.id, optionIndex);
    if (!result.ok) setVoteError({ id: current.id, text: result.error ?? "Couldn't record that vote." });
  };

  return <AnimatePresence propagate>{(
    <Modal
      open
      onClose={() => dismiss(current.id)}
      size="lg"
      showClose
    >
      <AnnouncementBody
        announcement={current}
        accentLabel={meta.label}
        AccentIcon={Icon}
        voting={voting}
        error={voteError?.id === current.id ? voteError.text : null}
        reduced={reduced}
        onVote={handleVote}
        onCta={handleCta}
        onDismiss={() => dismiss(current.id)}
      />
    </Modal>
  )}</AnimatePresence>;
}

function AnnouncementBody({
  announcement,
  accentLabel,
  AccentIcon,
  voting,
  error,
  reduced,
  onVote,
  onCta,
  onDismiss,
}: {
  announcement: Announcement;
  accentLabel: string;
  AccentIcon: typeof Info;
  voting: boolean;
  error: string | null;
  reduced: boolean;
  onVote: (index: number) => void;
  onCta: () => void;
  onDismiss: () => void;
}) {
  const voted = announcement.my_vote !== null && announcement.my_vote !== undefined;
  const total = Math.max(announcement.total_votes ?? 0, 0);

  return (
    <div className="relative px-5 pb-6 pt-8 text-center sm:px-8">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-40"
        style={{
          background:
            "radial-gradient(58% 68% at 50% 0%, rgba(167,139,250,0.24) 0%, rgba(192,68,145,0.10) 44%, transparent 74%)",
        }}
      />

      {announcement.image_url ? (
        /* Imported artwork ranges from square ghost marks to wide logos. Keep
           the entire asset inside a bounded frame instead of cropping a square
           into a short banner or stretching a small icon edge to edge. */
        <div className="relative mx-auto mb-5 flex h-[clamp(8rem,26vh,12rem)] w-full max-w-[24rem] items-center justify-center overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card)] p-3.5">
          {/* The image is decorative: the announcement's title and body carry
              the meaning for screen readers. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={announcement.image_url} alt="" className="block h-full w-full object-contain" />
        </div>
      ) : (
        <motion.div
          initial={reduced ? { opacity: 0 } : { scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={reduced ? tween.base : spring.snappy}
          className="relative mx-auto grid h-16 w-16 place-items-center rounded-[1.35rem]"
          style={{
            background: "var(--brand-gradient)",
            color: "var(--profile-brand-ink)",
            boxShadow: "var(--elev-2), inset 0 1px 0 rgba(255,255,255,0.22)",
          }}
        >
          <AccentIcon size={26} aria-hidden />
        </motion.div>
      )}

      <motion.div
        initial={reduced ? { opacity: 0 } : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduced ? tween.base : { ...tween.base, delay: 0.08 }}
      >
        <span className="inline-block rounded-full border border-[var(--theme-border)] bg-[var(--theme-card)] px-3 py-1 text-[10.5px] font-bold uppercase tracking-wider theme-text-subtle">
          {accentLabel}
        </span>

        <h2 className="mt-3 text-[1.4rem] font-black leading-tight text-[var(--theme-text)]">
          {announcement.title}
        </h2>
        <p className="mx-auto mt-3 max-w-[26rem] whitespace-pre-line break-words text-[14px] leading-relaxed text-[var(--theme-text-secondary)]">
          {announcement.body}
        </p>

        {announcement.kind === "poll" && (
          <PollOptions
            announcement={announcement}
            voted={voted}
            total={total}
            voting={voting}
            reduced={reduced}
            onVote={onVote}
          />
        )}

        {error && (
          <p role="alert" className="mt-3 text-[12px] font-semibold" style={{ color: "var(--theme-error)" }}>
            {error}
          </p>
        )}

        {/* The acknowledge row lives in its own button container. An
            announcement always has an acknowledgement action — "Got it" for an
            informational post, or the CTA plus a dismiss for one with a button —
            and the dismiss is a real, coloured, tappable button rather than a
            bare text link so the single thing the user taps to acknowledge a
            announcement reads as a button. */}
        <div className="mt-6 flex flex-col gap-2">
          {/* One button for both CTA cases on purpose. `onCta` is what decides
              between a client-side navigation and a new tab, so the markup does
              not have to — and an <a> styled as a button would still fire a full
              page load for an internal route. */}
          {announcement.cta_label && announcement.cta_href && (
            <button
              type="button"
              onClick={onCta}
              className="w-full rounded-2xl bg-[linear-gradient(100deg,#22d3ee,#3b82f6,#a855f7)] py-3.5 font-bold text-white shadow-lg shadow-purple-500/20 transition active:scale-[0.98] hover:opacity-95"
            >
              {announcement.cta_label}
            </button>
          )}

          <button
            type="button"
            onClick={onDismiss}
            className="w-full rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-card)] py-3 text-[13.5px] font-bold text-[var(--theme-text)] transition active:scale-[0.98] hover:opacity-80"
          >
            {announcement.cta_label ? "Maybe later" : "OK"}
          </button>
        </div>
      </motion.div>
    </div>
  );
}

function PollOptions({
  announcement,
  voted,
  total,
  voting,
  reduced,
  onVote,
}: {
  announcement: Announcement;
  voted: boolean;
  total: number;
  voting: boolean;
  reduced: boolean;
  onVote: (index: number) => void;
}) {
  const options = announcement.poll_options ?? [];
  const counts = announcement.vote_counts ?? [];

  return (
    <div className="mt-5 space-y-2.5 text-left" role={voted ? "group" : "radiogroup"} aria-label={voted ? `${announcement.title} results` : announcement.title}>
      {options.map((option, index) => {
        const tally = counts[index] ?? 0;
        /* Zero is shown as 0% rather than blank: a bar that never appears reads
           as a missing option, not as an unpopular one. */
        const pct = total > 0 ? Math.round((tally / total) * 100) : 0;
        const mine = announcement.my_vote === index;

        return (
          <motion.button
            key={`${announcement.id}-${index}`}
            type="button"
            /* A voted poll is a result, not a control. The button stays so the
               row keeps its shape and the reader's own choice stays marked. */
            disabled={voted || voting}
            role={voted ? undefined : "radio"}
            aria-checked={voted ? undefined : false}
            aria-label={voted ? `${option}, ${pct}%, ${mine ? "your vote" : "result"}` : `Vote for ${option}`}
            onClick={() => onVote(index)}
            initial={reduced ? { opacity: 0 } : { opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={reduced ? tween.base : { ...spring.snappy, delay: 0.1 + index * 0.04 }}
            className={`relative w-full overflow-hidden rounded-2xl border bg-[var(--theme-card)] px-3.5 py-3 text-[14px] font-semibold text-[var(--theme-text)] transition disabled:cursor-default enabled:hover:border-purple-400/50 ${mine ? "border-purple-400/60" : "border-[var(--theme-border)]"}`}
          >
            {voted && (
              <span
                aria-hidden
                className={`absolute inset-y-0 left-0 transition-[width] duration-500 ${mine ? "bg-purple-500/20" : "bg-purple-500/10"}`}
                style={{ width: `${pct}%` }}
              />
            )}
            <span className="relative flex min-w-0 items-center justify-between gap-3">
              <span className="flex min-w-0 items-center gap-3">
                <span className={`grid h-6 w-6 flex-none place-items-center rounded-full border ${mine ? "border-transparent bg-[linear-gradient(135deg,#22d3ee,#3b82f6,#a855f7)] text-white shadow-sm shadow-purple-500/30" : "border-[var(--theme-border)] bg-[var(--fill-1)]"}`} aria-hidden>
                  {mine && <Check size={14} strokeWidth={3} />}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5 text-left">
                  <span className="break-words leading-snug">{option}</span>
                  {mine && <span className="text-[10px] font-black uppercase tracking-widest text-[var(--theme-accent-purple)]">Your vote</span>}
                </span>
              </span>
              {voted && (
                <span className="w-11 flex-none text-right text-[12px] font-extrabold tabular-nums text-[var(--theme-text-secondary)]">
                  {pct}%
                </span>
              )}
            </span>
          </motion.button>
        );
      })}

      <p className="pt-1 text-center text-[11px] theme-text-subtle">
        {voted
          ? `${total} ${total === 1 ? "vote" : "votes"}`
          : voting
            ? "Recording…"
            : "One vote per person"}
      </p>
    </div>
  );
}
