"use client";

import { Lock } from "lucide-react";

/**
 * The trust chip at the top of a chat.
 *
 * WHAT IT MAY AND MAY NOT SAY
 *
 * Whisper chats are stored on Whisper's servers and protected in transit and at
 * rest (TLS, access-controlled storage, RLS). They are NOT end-to-end
 * encrypted, and this bar used to say they were — which was simply false and
 * contradicted the sheet it opens on the phone. The honest, consistent line on
 * both platforms is "Private conversation": who can open the thread, and that
 * the messages are stored securely on Whisper's servers. Nothing here may claim
 * E2EE, and nothing here needs to advertise what the product does not do.
 */
type Props = {
  onClick?: () => void;
  recipientName?: string;
};

export default function ChatPrivacyNotice({ onClick, recipientName }: Props) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center justify-center gap-1.5 px-3 py-2 text-center"
      style={{
        background: "#1a1a1a",
        // Fully opaque solid, no transparency
        opacity: 1,
        borderBottom: "1px solid rgba(255,215,0,0.12)",
      }}
      aria-label={`Private conversation${recipientName ? ` with ${recipientName}` : ""}. Tap to learn more`}
    >
      <Lock size={12} className="shrink-0 text-[#FFD700]" aria-hidden />
      <span className="text-[11px] font-semibold tracking-wide text-[#FFD700]">
        Private conversation
      </span>
      <span className="text-[11px] font-normal text-[#FFD700]/80">
        · Tap to learn more
      </span>
    </button>
  );
}
