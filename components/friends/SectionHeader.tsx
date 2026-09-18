"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import { spring, tween } from "@/lib/motion";
import { useSafeReducedMotion } from "@/lib/useSafeReducedMotion";

/**
 * A section's title row: live dot, label, count, and one action.
 *
 * Every list on this screen needs the same four things, and writing them four
 * times is how a page ends up with three different label sizes and two ways of
 * writing a count. `count` is separated from `title` on purpose — a label that
 * changes width as people come online re-lays out the row mid-animation.
 */
export default function SectionHeader({
  id,
  title,
  count,
  countNoun,
  live = false,
  action,
  className = "",
}: {
  id?: string;
  title: string;
  count?: number;
  countNoun?: string;
  /** Renders the pulsing presence dot before the label. */
  live?: boolean;
  action?: { label: string; onClick: () => void };
  className?: string;
}) {
  const reduced = useSafeReducedMotion();

  return (
    <div className={`friend-section-head ${className}`}>
      <h2 id={id} className="eyebrow friend-section-title">
        {live && <span className="friend-live-dot" aria-hidden />}
        {title}
      </h2>

      {typeof count === "number" && (
        <span className="friend-section-count tabular-nums">
          {count}
          {countNoun ? ` ${countNoun}` : ""}
        </span>
      )}

      <span className="friend-section-spacer" />

      {action && (
        <motion.button
          type="button"
          className="friend-section-action"
          onClick={action.onClick}
          whileTap={reduced ? undefined : { scale: 0.96 }}
          transition={spring.snappy}
        >
          {action.label}
        </motion.button>
      )}
    </div>
  );
}

/** The shared entrance for a section body, so nothing pops in un-announced. */
export function SectionBody({
  children,
  delay = 0,
  className = "",
}: {
  children: ReactNode;
  delay?: number;
  className?: string;
}) {
  const reduced = useSafeReducedMotion();

  return (
    <motion.div
      className={className}
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ ...tween.base, delay: reduced ? 0 : delay }}
    >
      {children}
    </motion.div>
  );
}
