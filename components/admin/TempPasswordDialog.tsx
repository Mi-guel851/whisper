"use client";
import { AnimatePresence } from "framer-motion";


import { useCallback, useState } from "react";
import { Check, Copy, KeyRound, TriangleAlert } from "lucide-react";

import Modal from "@/components/Modal";
import { AdminButton } from "@/components/admin/primitives";
import { copyText } from "@/lib/clipboard";
import type { ResetPasswordResult } from "@/lib/admin/resetPassword";

/**
 * The one and only place a temporary password is rendered.
 *
 * WHY THIS DIALOG IS DIFFERENT FROM EVERY OTHER ONE IN THE PANEL
 *
 * Its content is destroyed when it closes. The value was generated in the Edge
 * Function, written into GoTrue and returned in a single response; it is in no
 * database, no log and no cache, so once this component unmounts the password
 * exists only where the admin pasted it. Every other dialog can be reopened —
 * this one cannot, and the copy below says so rather than leaving the admin to
 * find out by trying.
 *
 * That is also why the backdrop does not dismiss it. A stray click on the dim
 * area behind a ban dialog costs nothing; here it costs a second reset and a
 * second message to the user. Escape still closes it, because trapping someone
 * in a modal is worse than the risk, and the warning line is there so the
 * consequence is not a surprise.
 *
 * WHY MONOSPACE, LARGE, AND `select-all`
 *
 * The admin's job with this string is to move it somewhere else accurately.
 * Tabular glyphs make `8` and `B` distinguishable at a glance, the size makes it
 * readable on a phone, and `select-all` means one tap selects the whole thing
 * for anyone whose clipboard is unavailable. The Edge Function already keeps
 * `0`, `O`, `1`, `l` and `I` out of the alphabet for the same reason.
 */
export default function TempPasswordDialog({
  username,
  result,
  onClose,
}: {
  username: string;
  result: ResetPasswordResult;
  onClose: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);

  const copy = useCallback(async () => {
    /* lib/clipboard rather than navigator.clipboard directly: the panel runs
       inside the Capacitor WebView on Android, where the async Clipboard API is
       not always present and the execCommand fallback is what makes the button
       work. */
    const ok = await copyText(result.temp_password);
    setCopied(ok);
    setCopyFailed(!ok);
  }, [result.temp_password]);

  return <AnimatePresence propagate>{(
    <Modal
      className="admin-modal"
      open
      onClose={onClose}
      title="Password Reset Successfully"
      size="md"
      dismissOnBackdrop={false}
      showClose={false}
    >
      <div className="space-y-4 px-5 pb-5">
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 flex-none place-items-center rounded-xl bg-emerald-500/15">
            <KeyRound size={17} className="text-[var(--admin-success)]" />
          </span>
          <p className="pt-1.5 text-[13px] text-[var(--admin-muted)]">
            Temporary password for{" "}
            <span className="font-bold text-[var(--admin-text)]">@{username}</span>:
          </p>
        </div>

        <div className="rounded-xl border border-[var(--admin-line)] bg-[var(--admin-input)] px-4 py-4 text-center">
          {/* select-all + break-all: one tap grabs the whole string, and a long
              token cannot push the box wider than the panel on a phone. */}
          <p
            className="admin-numeric select-all break-all font-mono text-[1.6rem] font-black leading-tight tracking-[0.14em] text-[var(--admin-text)] sm:text-[1.9rem]"
            /* Read aloud over a screen reader this is twelve separate letters,
               which is what someone transcribing it needs. */
            aria-label={`Temporary password: ${result.temp_password.split("").join(" ")}`}
          >
            {result.temp_password}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <AdminButton variant={copied ? "subtle" : "primary"} onClick={copy}>
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? "Copied" : "Copy to clipboard"}
          </AdminButton>

          {copyFailed && (
            <p className="text-[11.5px] font-semibold text-[var(--admin-warning)]">
              Copying isn&apos;t available here — tap the password to select it.
            </p>
          )}
        </div>

        <p className="text-[12.5px] leading-relaxed text-[var(--admin-muted)]">
          Send this to the user via DM or support chat. They must change it on
          their next login.
        </p>

        {/* Two degradations the function reports rather than hides. Both mean
            the reset worked and something around it did not, and in both cases
            the admin is the only person who can do anything about it. */}
        {!result.profile_flagged || !result.sessions_revoked ? (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/8 p-3">
            <TriangleAlert size={15} className="mt-0.5 flex-none text-[var(--admin-warning)]" />
            <p className="text-[12px] leading-relaxed text-amber-100/90">
              {!result.profile_flagged
                ? "The password was changed, but this account was not flagged to replace it on next login — a migration is missing. Ask them to change it themselves."
                : "The password was changed, but their existing sessions could not be signed out from here. They stay signed in on other devices until those sessions expire."}
            </p>
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3 border-t border-[var(--admin-line)] pt-4">
          <p className="text-[11.5px] text-[var(--admin-muted)]">
            Closing this hides the password for good.
          </p>
          <AdminButton variant="ghost" onClick={onClose}>
            Close
          </AdminButton>
        </div>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
