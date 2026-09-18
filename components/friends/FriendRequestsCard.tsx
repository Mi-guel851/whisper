"use client";

import { motion } from "framer-motion";
import { ChevronRight, UserPlus } from "lucide-react";

import { spring } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";
import PersonAvatar from "./PersonAvatar";

/**
 * Pending friend requests, surfaced where they are impossible to miss.
 *
 * The Requests tab already holds the full inbox, but a request is the one
 * thing on this screen with a deadline attached: it is a person waiting for an
 * answer. Left only in a tab, it is found days later. So the hub shows a
 * summary — who, how many — and hands off to the tab that can act on it.
 *
 * The card is one big button. The `Review` pill inside is styled like a
 * control but is not one: nesting a real button inside a real button is
 * invalid HTML, and on touch it makes the tap target ambiguous about which
 * action it will fire.
 */
export default function FriendRequestsCard({
  count,
  names,
  avatarUrls,
  onOpen,
}: {
  count: number;
  /** Display names, newest first. Only the first two matter. */
  names: string[];
  avatarUrls: string[];
  onOpen: () => void;
}) {
  const reduced = useSafeReducedMotion();
  const faces = avatarUrls.slice(0, 3);
  const headline = count === 1 ? "1 friend request" : `${count} friend requests`;

  const detail = (() => {
    if (names.length === 0) return "Someone wants to connect with you.";
    if (count === 1) return `${names[0]} wants to connect with you.`;
    const others = count - 1;
    return `${names[0]} and ${others} other${others === 1 ? "" : "s"} want to connect.`;
  })();

  return (
    <motion.button
      type="button"
      className="requests-card"
      onClick={onOpen}
      aria-label={`Review ${headline}. ${detail}`}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={spring.smooth}
      whileTap={reduced ? undefined : { scale: 0.985 }}
    >
      <span className="requests-glow" aria-hidden />

      <span className="requests-faces" aria-hidden>
        {faces.map((url, index) => (
          <span key={url + index} className="requests-face" style={{ zIndex: faces.length - index }}>
            <PersonAvatar src={url} size={44} ring={false} />
          </span>
        ))}
      </span>

      <span className="requests-copy">
        <span className="requests-title">
          {headline}
          <span className="requests-pulse" aria-hidden />
        </span>
        <span className="requests-detail">{detail}</span>
      </span>

      <span className="requests-cta">
        <UserPlus size={14} aria-hidden />
        Review
        <ChevronRight size={14} aria-hidden />
      </span>
    </motion.button>
  );
}
