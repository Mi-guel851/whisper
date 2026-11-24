"use client";
import { AnimatePresence } from "framer-motion";


import { useRouter } from "next/navigation";
import { ArrowRight, Lock } from "lucide-react";

import Modal from "@/components/Modal";
import GoogleMark from "@/components/auth/GoogleMark";

/**
 * "Sign up to continue" — the wall a guest meets the moment they try to be a
 * participant instead of a reader.
 *
 * WHY A PROMPT AND NOT A DISABLED BUTTON
 *
 * The public feed is readable by anyone with the link, so a signed-out visitor
 * can like, reply, repost, vote, save and post in the UI for as long as nobody
 * stops them. A greyed-out control invites a tap and then explains nothing —
 * which reads as a broken app, not as an account boundary. So the control stays
 * live, the tap is acknowledged, and the explanation arrives in the shape of a
 * decision: create an account, or go back to reading.
 *
 * WHY IT SAYS WHAT WAS TAPPED
 *
 * "Sign up to continue" on its own is a wall. "Sign up to like this" is an
 * answer to the thing the person just did, and it is the difference between a
 * product that noticed them and one that interrupted them. `action` is the
 * verb phrase the caller passed ("like this", "reply", "repost this").
 *
 * The Google button here is a *route*, not a second auth implementation: it
 * navigates to /signup, which owns the OAuth call (with the guaranteed account
 * picker). That keeps one place where sign-in is actually performed.
 */
export default function SignUpGate({
  open,
  action,
  onClose,
}: {
  open: boolean;
  /** Verb phrase for the title, e.g. "like this". */
  action: string | null;
  onClose: () => void;
}) {
  const router = useRouter();

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  return <AnimatePresence propagate>{(
    <Modal
      open={open}
      onClose={onClose}
      title={action ? `Sign up to ${action}` : "Sign up to continue"}
      description="Reading is open to everyone. Join Whisper to take part in the conversation."
      size="md"
      className="signup-gate-modal"
    >
      <div className="signup-gate">
        <div className="signup-gate-intro">
          <span className="signup-gate-badge" aria-hidden>
            <Lock size={16} strokeWidth={2.4} />
          </span>
          <p>Your posts, replies and saved whispers stay with your account.</p>
        </div>

        <div className="signup-gate-actions">
          <button type="button" className="auth-submit signup-gate-primary" onClick={() => go("/signup")}>
            Create a free account
            <ArrowRight size={17} strokeWidth={2.4} aria-hidden />
          </button>

          <button type="button" className="auth-google signup-gate-google" onClick={() => go("/signup")}>
            <GoogleMark />
            Continue with Google
          </button>
        </div>

        <p className="signup-gate-footnote">
          Already have one?{" "}
          <button type="button" className="auth-link" onClick={() => go("/login")}>
            <span className="signup-gate-login-label">Log in</span>
          </button>
        </p>
      </div>
    </Modal>
  )}</AnimatePresence>;
}
