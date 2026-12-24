"use client";
import { SPRING_VARIANTS } from "@/lib/springs";
import { motion, AnimatePresence } from "framer-motion";
import { Lock, X, ExternalLink } from "lucide-react";
import { useEffect } from "react";
import Link from "next/link";
import { CHAT_EXPIRY_COPY } from "@/shared/chatExpiry";

/**
 * The chat privacy card — the sheet the "Private conversation" bar opens.
 *
 * The copy is deliberately the same sentence on web and on the phone
 * (whisper-native/components/chat/ChatPrivacyNotice.tsx): who can open the
 * conversation, and that messages are stored securely on Whisper's servers and
 * this device, protected in transit and at rest.
 *
 * It used to be titled "End-to-end encrypted" and claimed "Not even Whisper
 * can" read the messages. That was not true — chats are stored on our servers
 * under access control, not E2EE — and it disagreed with the native sheet. A
 * privacy promise is the last place in the product where a flattering sentence
 * is allowed to stand in for a fact.
 */
type Props = {
  open: boolean;
  onClose: () => void;
  recipientName?: string;
};

export default function ChatPrivacyModal({ open, onClose, recipientName }: Props) {
  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <>
          {/* Backdrop - semi-transparent dark overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: "easeOut" }}
            className="fixed inset-0 z-[100] bg-black/70"
            onClick={onClose}
          />

          {/* Modal */}
          <motion.div
            initial={{ opacity: 0, y: 20, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 20, scale: 0.98 }}
            transition={{ ...SPRING_VARIANTS.sheet }}
            className="fixed inset-0 z-[101] flex items-center justify-center p-4"
            onClick={onClose}
          >
            <div data-spring-press
              data-surface="dark"
              className="relative w-full max-w-[360px] overflow-hidden rounded-[24px] border border-white/[0.08] p-6 shadow-[0_24px_60px_rgba(0,0,0,0.6)]"
              style={{ background: "#0a0814" }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Close button */}
              <button
                type="button"
                onClick={onClose}
                className="absolute right-3 top-3 grid h-8 w-8 place-items-center rounded-full bg-white/[0.08] text-white/60 transition hover:bg-white/[0.12] hover:text-white"
                aria-label="Close"
              >
                <X size={16} />
              </button>

              {/* Lock icon */}
              <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#FFD700]/10">
                <Lock size={28} className="text-[#FFD700]" />
              </div>

              {/* Title */}
              <h2 className="text-center text-[18px] font-bold tracking-tight text-white">
                Private conversation
              </h2>

              {/* Body — identical wording on web and native. */}
              <p className="mt-3 text-center text-[14px] leading-[1.5] text-white/80">
                You and <span className="font-semibold text-white">{recipientName || "this person"}</span> can access
                this conversation. Messages are stored securely on Whisper&apos;s servers and on this device, protected
                in transit and at rest.
              </p>

              {/* Mirrored on both platforms; the 24-hour default is a promise
                  about deletion, not about cryptography. */}
              <p className="mt-3 text-center text-[12px] leading-[1.5] text-white/60">
                {CHAT_EXPIRY_COPY.privacyNote}
              </p>

              {/* Learn More */}
              <div className="mt-5 flex justify-center">
                <Link
                  href="/privacy"
                  onClick={onClose}
                  className="inline-flex items-center gap-1 text-[13px] font-semibold text-[#FFD700] hover:text-[#FFD700]/80"
                >
                  Learn More <ExternalLink size={12} />
                </Link>
              </div>

              {/* Got it button */}
              <button
                type="button"
                onClick={onClose}
                className="mt-6 w-full rounded-full bg-[#FFD700] py-3.5 text-[14px] font-bold text-black transition hover:bg-[#FFD700]/90 active:scale-[0.98]"
              >
                Got it
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
