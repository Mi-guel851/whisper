"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";

import { staggerContainer, staggerItem } from "@/lib/motion";
import PersonAvatar from "./PersonAvatar";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import GlassPanel from "@/components/GlassPanel";

/**
 * One person, one row — the atom the whole hub is built from.
 *
 * The layout is the one Facebook's friend list settled on, because it holds up
 * at every width: a large face, a name that owns its line, one quiet line of
 * context under it, and the controls outside the text column. What is added
 * here is the ring (presence carried on the avatar, not on a word) and a meta
 * strip that appears only when there is something true to say — "Friends since
 * Mar 2026", "Your region". Rows with nothing extra stay one line shorter.
 *
 * Structure worth keeping: the press target and the trailing controls are
 * SIBLINGS. A row that wraps its own buttons inside the tap target fires the
 * row action whenever someone misses a button by four pixels — on a phone,
 * constantly. Here the tap area ends where the controls begin.
 */
export default function FriendRow({
  avatarUrl,
  name,
  subtitle,
  meta,
  actions,
  onPress,
  pressLabel,
  online = false,
  verified = false,
  userId,
  tone = "default",
  busy = false,
}: {
  avatarUrl: string;
  name: string;
  subtitle?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Row tap. Omit for rows that are pure information. */
  onPress?: () => void;
  pressLabel?: string;
  online?: boolean;
  verified?: boolean;
  userId?: string | null;
  /** "request" marks an incoming ask, which carries the accent treatment. */
  tone?: "default" | "request";
  busy?: boolean;
}) {
  const body = (
    <>
      <PersonAvatar src={avatarUrl} size={54} online={online} />

      <span className="friend-row-text">
        <span className="friend-row-name">
          <span className="friend-row-name-text">{name}</span>
          {verified && <VerifiedBadge size="compact" userId={userId} />}
        </span>

        {subtitle ? <span className="friend-row-sub">{subtitle}</span> : null}
        {meta ? <span className="friend-row-meta">{meta}</span> : null}
      </span>
    </>
  );

  return (
    <motion.li
      variants={staggerItem}
      className="friend-row"
      data-tone={tone}
      data-busy={busy || undefined}
    >
      {onPress ? (
        <button
          type="button"
          className="friend-row-main"
          onClick={onPress}
          aria-label={pressLabel ?? `Open ${name}`}
          aria-busy={busy || undefined}
        >
          {body}
        </button>
      ) : (
        <div className="friend-row-main">{body}</div>
      )}

      {actions ? <div className="friend-row-actions">{actions}</div> : null}
    </motion.li>
  );
}

/**
 * The roster surface: one continuous glass panel with hairline separators.
 *
 * Forty individually shadowed cards is the "card soup" look — each one claims
 * to be a thing when the thing is the *list*. One panel also costs one
 * backdrop readback instead of forty, which is the difference between a scroll
 * that holds frame on a mid-range Android and one that doesn't.
 */
export function FriendList({
  children,
  isEmpty = false,
  empty,
}: {
  children: ReactNode;
  isEmpty?: boolean;
  empty?: ReactNode;
}) {
  if (isEmpty && empty) {
    return (
      <motion.div variants={staggerContainer(0.05)} initial="hidden" animate="visible">
        <motion.div variants={staggerItem}>
          <GlassPanel className="rounded-2xl">{empty}</GlassPanel>
        </motion.div>
      </motion.div>
    );
  }

  return (
    <motion.ul
      className="person-list friend-list"
      variants={staggerContainer(0.04)}
      initial="hidden"
      animate="visible"
    >
      {children}
    </motion.ul>
  );
}
