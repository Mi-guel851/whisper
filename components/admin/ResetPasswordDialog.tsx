"use client";
import { AnimatePresence } from "framer-motion";


import { useState } from "react";
import { KeyRound, Loader2, ShieldAlert } from "lucide-react";

import Modal from "@/components/Modal";
import { AdminButton } from "@/components/admin/primitives";
import { resetUserPassword, type ResetPasswordResult } from "@/lib/admin/resetPassword";
import { runAdminAction } from "@/lib/admin/useAdminData";

/**
 * The confirmation in front of a password reset.
 *
 * Shaped like BanUserDialog, because it is the same kind of decision: one
 * account, one irreversible act, and a person who should have to read a
 * sentence before pressing the button. Same Modal, same button pair, same rule
 * that the dialog cannot be dismissed while the request is in flight — a
 * backdrop tap that closed it mid-reset would leave the admin not knowing
 * whether a temporary password now exists that nobody was ever shown.
 *
 * WHY A CONFIRMATION AND NOT A DIRECT BUTTON
 *
 * Resetting a password signs the person out of every device and replaces the
 * one secret they know with one only the admin has seen. Pressed by accident on
 * the wrong row, that is a support ticket and a frightened user. The row action
 * is one tap; this is the second.
 *
 * WHY THE WARNING BOX SAYS WHAT IT SAYS
 *
 * Two facts the admin has to hold before confirming, both of which are easy to
 * get wrong from the button label alone: the account's existing sessions die,
 * and the new password is not recoverable — not by the user, and not by the
 * admin five minutes later. The second is the one that turns "I'll copy it in a
 * minute" into "I have to do the whole thing again".
 */
export default function ResetPasswordDialog({
  userId,
  username,
  onClose,
  onDone,
}: {
  userId: string;
  username: string;
  onClose: () => void;
  /** Called with the temporary password so the caller can show it once. */
  onDone: (result: ResetPasswordResult) => void;
}) {
  /* Mounted only while a reset is being confirmed and keyed by the account, so
     a fresh mount is what clears the error. There is no reset effect here for
     the same reason BanUserDialog has none: the component does not outlive the
     account it was opened for. */
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setError(null);

    const result = await runAdminAction(() => resetUserPassword(userId));

    setBusy(false);

    if (!result.ok) {
      setError(result.error);
      return;
    }

    onDone(result.value);
  }

  return <AnimatePresence propagate>{(
    <Modal
      className="admin-modal"
      open
      onClose={busy ? () => undefined : onClose}
      title="Reset password"
      description={`Reset password for @${username}? They will receive a temporary password and must change it on next login.`}
      size="md"
      dismissOnBackdrop={!busy}
      showClose={!busy}
    >
      <div className="space-y-4 px-5 pb-5">
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/20 bg-amber-500/8 p-3.5">
          <ShieldAlert size={17} className="mt-0.5 flex-none text-[var(--admin-warning)]" />
          <p className="text-[12.5px] leading-relaxed text-amber-100/90">
            They will be signed out everywhere, and their current password stops
            working immediately. The temporary password is shown to you once and
            is never stored — if this dialog is closed before it is copied, the
            reset has to be run again.
          </p>
        </div>

        {error && (
          <p role="alert" className="text-[12.5px] font-semibold text-[var(--admin-danger)]">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <AdminButton variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </AdminButton>
          <AdminButton variant="primary" onClick={confirm} disabled={busy}>
            {busy ? <Loader2 size={14} className="animate-spin" /> : <KeyRound size={14} />}
            {busy ? "Resetting…" : "Confirm"}
          </AdminButton>
        </div>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
