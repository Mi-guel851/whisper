"use client";

import type { ReactNode } from "react";
import { motion } from "framer-motion";
import VerifiedBadge from "@/components/verification/VerifiedBadge";

import { staggerItem } from "@/lib/motion";

type PersonRowProps = {
  /** Resolved image source — a URL or an initials data-URI (see `initialsAvatar`). */
  avatarUrl: string;
  name: string;
  subtitle?: string;
  verified?: boolean;
  userId?: string;
  /** Right-aligned slot: a Follow button, a "You" tag, etc. */
  actions?: ReactNode;
};

/**
 * One person in a list (followers, following). Avatar, name with an optional
 * verified badge, a muted subtitle, and an actions slot on the right. Rendered
 * as a stagger item so a parent `staggerContainer` can animate the list in.
 */
export default function PersonRow({ avatarUrl, name, subtitle, verified = false, userId, actions }: PersonRowProps) {
  return (
    <motion.div
      variants={staggerItem}
      className="flex items-center gap-3 rounded-2xl px-3 py-2.5"
      style={{
        background: "rgba(255,255,255,0.04)",
        border: "1px solid rgba(255,255,255,0.08)",
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={avatarUrl}
        alt=""
        className="h-11 w-11 shrink-0 rounded-full object-cover"
        style={{ background: "rgba(255,255,255,0.06)" }}
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1">
          <span className="truncate text-[14px] font-semibold text-white">{name}</span>
          {verified && userId && <VerifiedBadge userId={userId} size="compact" />}
        </div>
        {subtitle && (
          <p className="truncate text-[12px]" style={{ color: "rgba(255,255,255,0.5)" }}>
            {subtitle}
          </p>
        )}
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </motion.div>
  );
}
