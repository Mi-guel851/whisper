"use client";

import { motion } from "framer-motion";
import { Share2, Users } from "lucide-react";

import { fadeUp, respectMotion, staggerContainer } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import type { FriendTab } from "./types";

/**
 * The screen's identity: who this page is, and what state it is in.
 *
 * The three counters are buttons, not decoration. Every number a hub shows is
 * a question the reader immediately has ("who are the three online?") and the
 * answer is one tap away in a section that already exists — so the chip is
 * wired to the tab it counts and the hero becomes a navigation surface for the
 * whole screen instead of a header that only takes up space.
 *
 * The aurora is one fixed, non-animated gradient behind the title. It is the
 * only place on the page that uses colour at full strength, and it exists so
 * the screen has a focal point before the eye reaches the list — the thing
 * that separates a premium hub from a stack of rows.
 */
export default function FriendsHero({
  tab,
  counts,
  onSelectTab,
  onInvite,
  inviteReady,
}: {
  tab: FriendTab;
  counts: { friends: number; online: number; requests: number };
  onSelectTab: (tab: FriendTab) => void;
  onInvite: () => void;
  /** False until the share link resolves — the button waits rather than fails. */
  inviteReady: boolean;
}) {
  const reduced = useSafeReducedMotion();

  const stats: {
    key: string;
    label: string;
    value: number;
    tone: string;
    tab: FriendTab;
  }[] = [
    {
      key: "friends",
      label: counts.friends === 1 ? "friend" : "friends",
      value: counts.friends,
      tone: "var(--theme-accent-purple)",
      tab: "friends",
    },
    {
      key: "online",
      label: "online",
      value: counts.online,
      tone: "var(--theme-success)",
      tab: "active",
    },
    {
      key: "requests",
      label: counts.requests === 1 ? "request" : "requests",
      value: counts.requests,
      tone: "var(--theme-warning)",
      tab: "requests",
    },
  ];

  return (
    <motion.header
      className="friends-hero"
      variants={respectMotion(staggerContainer(0.06), reduced)}
      initial="hidden"
      animate="visible"
    >
      <span className="friends-aurora" aria-hidden />

      <motion.div variants={fadeUp} className="flex items-center gap-3.5">
        <span className="friends-tile" aria-hidden>
          <Users size={21} strokeWidth={2.3} />
        </span>

        <div className="min-w-0 flex-1">
          <h1 className="page-title">Friends</h1>
          <p className="friends-tagline">Meet Whisper users anonymously.</p>
        </div>

        <button
          type="button"
          className="friends-invite"
          onClick={onInvite}
          disabled={!inviteReady}
          aria-label="Invite someone to Whisper"
        >
          <Share2 size={15} aria-hidden />
          <span>Invite</span>
        </button>
      </motion.div>

      <motion.div variants={fadeUp} className="friends-stats" role="group" aria-label="Friend counts">
        {stats.map((stat) => {
          const active = tab === stat.tab;
          return (
            <button
              key={stat.key}
              type="button"
              className="friends-stat"
              data-active={active || undefined}
              onClick={() => onSelectTab(stat.tab)}
              aria-label={`${stat.value} ${stat.label} — open ${stat.tab}`}
            >
              <span className="friends-stat-dot" style={{ background: stat.tone, color: stat.tone }} aria-hidden />
              <b>{stat.value}</b>
              <span>{stat.label}</span>
            </button>
          );
        })}
      </motion.div>
    </motion.header>
  );
}
