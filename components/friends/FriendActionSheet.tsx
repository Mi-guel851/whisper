"use client";
import { AnimatePresence } from "framer-motion";


import Link from "next/link";
import { Shield } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import Modal from "@/components/Modal";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { HAPTIC, vibrate } from "@/lib/haptics";
import PersonAvatar from "./PersonAvatar";

export type FriendAction = {
  key: string;
  label: string;
  icon: LucideIcon;
  onSelect: () => void;
  /** One line of consequence, for anything that removes access. */
  detail?: string;
  tone?: "default" | "danger";
};

/**
 * The per-person menu — everything a row cannot fit, without a second screen.
 *
 * Chat apps converge on this shape for a reason: the identity stays pinned at
 * the top so you always know whose actions these are, the everyday action
 * comes first, and the destructive ones sit last behind a hairline. Both
 * destructive entries route through an explicit confirmation in the page;
 * nothing here fires immediately on a mis-tap.
 *
 * The footer link to the blocklist is the honest one: this sheet is where a
 * block starts, so it is the right place to undo one.
 */
export default function FriendActionSheet({
  open,
  onClose,
  name,
  subtitle,
  avatarUrl,
  online = false,
  verified = false,
  userId,
  actions,
}: {
  open: boolean;
  onClose: () => void;
  name: string;
  subtitle: string;
  avatarUrl: string;
  online?: boolean;
  verified?: boolean;
  userId?: string | null;
  actions: FriendAction[];
}) {
  return <AnimatePresence propagate>{(
    <Modal
      open={open}
      onClose={onClose}
      variant="sheet"
      title={name}
      showClose={false}
      className="friend-sheet"
    >
      <div className="friend-sheet-head">
        <PersonAvatar src={avatarUrl} size={52} online={online} />
        <div className="min-w-0">
          <p className="friend-sheet-name">
            <span className="truncate">{name}</span>
            {verified && <VerifiedBadge size="compact" userId={userId} />}
          </p>
          <p className="friend-sheet-sub">{subtitle}</p>
        </div>
      </div>

      <div className="friend-sheet-actions">
        {actions.map((action) => {
          const Icon = action.icon;
          const danger = action.tone === "danger";

          return (
            <button
              key={action.key}
              type="button"
              className="friend-sheet-action"
              data-danger={danger || undefined}
              onClick={() => {
                vibrate(danger ? HAPTIC.warning : HAPTIC.tap);
                onClose();
                /* After the sheet's exit, so a dialog opened from a menu item
                   never fights the sheet's own unmount animation. */
                window.setTimeout(action.onSelect, 0);
              }}
            >
              <span className="friend-sheet-icon" aria-hidden>
                <Icon size={17} />
              </span>

              <span className="friend-sheet-copy">
                <span className="friend-sheet-label">{action.label}</span>
                {action.detail && <span className="friend-sheet-detail">{action.detail}</span>}
              </span>
            </button>
          );
        })}
      </div>

      <div className="friend-sheet-foot">
        <Link href="/blocklist" className="friend-sheet-foot-link">
          <Shield size={14} aria-hidden />
          Manage blocked users
        </Link>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
