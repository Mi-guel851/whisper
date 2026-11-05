"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { KeyRound } from "lucide-react";

import { useForcedPasswordChange } from "@/lib/useForcedPasswordChange";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring, tween } from "@/lib/motion";

/**
 * Sends an account holding a temporary password to /change-password, and keeps
 * it there.
 *
 * WHAT THIS IS AND IS NOT
 *
 * Not a lock. `lib/useForcedPasswordChange.ts` states the limits and so does
 * the migration that adds the column: this is a client component reading a
 * column, because this app keeps its session in localStorage and therefore has
 * no server-side gate to put the check in — the same reason BanGate is a client
 * component and the same reason `lib/bans.ts` says plainly that the real
 * enforcement is in the database. There is no database enforcement available
 * for "you must choose a new password", because choosing one is not a write the
 * database can insist on.
 *
 * What this is: the reason the person finds out. Without it, an admin resets a
 * password, the user signs in with the temporary one, and nothing ever asks
 * them to replace it — so a secret that has already been through a DM thread
 * becomes their permanent password, and the reset accomplished nothing.
 *
 * WHY AN OVERLAY AND NOT JUST A REDIRECT
 *
 * `router.replace` is asynchronous, and the page it is leaving stays mounted and
 * interactive until it lands. Without the overlay a user could tap something on
 * the dashboard in that window. It is also what makes the gate survive a
 * navigation that started before this component knew: the URL changes, the
 * overlay is already up, and the redirect fires again.
 *
 * It sits BELOW BanGate's z-[10000] deliberately. An account that is both banned
 * and flagged should be told about the ban; "change your password" over the top
 * of "you have been restricted" would be a lie about which one matters.
 *
 * ROUTES IT DOES NOT COVER
 *
 * /change-password itself, the auth screens, the legal pages, and
 * /contact-support — the last because it is the escape hatch on the
 * change-password page, and blocking the page a link goes to would make the only
 * way out a dead end. /banned is exempt for the z-index reason above.
 */

const ROUTES_NOT_GATED = new Set([
  "/change-password",
  "/banned",
  "/contact-support",
  "/login",
  "/signup",
  "/forgot-password",
  "/privacy",
  "/terms",
  "/community-guidelines",
  "/help-center",
  "/feedback",
]);

export default function PasswordChangeGate() {
  const pathname = usePathname();
  const router = useRouter();
  const reduced = useSafeReducedMotion();
  const { mustChange, checking } = useForcedPasswordChange();

  /* Redirect rather than only overlay: /change-password is the page with the
     form on it, and a URL the user can be sent back to beats a modal they have
     to trigger again. The overlay covers the frame until the navigation lands. */
  useEffect(() => {
    if (!mustChange) return;
    if (ROUTES_NOT_GATED.has(pathname)) return;
    router.replace("/change-password");
  }, [mustChange, pathname, router]);

  /* `checking` renders nothing rather than the overlay: on a first paint the
     answer is not in yet, and flashing a full-screen blocker over every
     navigation for every signed-in user to protect against a few hundred
     milliseconds is a worse trade than the window it closes. */
  if (!mustChange || checking) return null;
  if (ROUTES_NOT_GATED.has(pathname)) return null;

  return (
    <motion.div
      role="alertdialog"
      aria-modal="true"
      aria-label="Password change required"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={reduced ? tween.base : spring.smooth}
      className="fixed inset-0 z-[9500] grid place-items-center overflow-y-auto px-5 py-10"
      style={{
        background: "rgba(5, 1, 15, 0.94)",
        backdropFilter: "blur(20px)",
        WebkitBackdropFilter: "blur(20px)",
      }}
    >
      <div
        className="w-full max-w-sm rounded-[1.75rem] border border-white/10 p-7 text-center"
        style={{ background: "var(--theme-glass-strong, rgba(20,12,40,0.9))" }}
      >
        <div className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-purple-500/15">
          <KeyRound size={26} className="text-purple-300" />
        </div>

        <h1 className="mt-4 text-xl font-black text-white">Change your password</h1>

        <p className="mt-2 text-sm leading-relaxed text-gray-400">
          The Whisper Team reset your password. Set a new one to keep using your
          account.
        </p>

        {/* A real link rather than a second router.push: if the redirect above
            is somehow not landing, this is the way out that does not depend on
            it. */}
        <a
          href="/change-password"
          className="mt-6 flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-purple-600 to-purple-500 py-3.5 font-bold text-white transition hover:opacity-90"
        >
          <KeyRound size={17} />
          Set a new password
        </a>
      </div>
    </motion.div>
  );
}
