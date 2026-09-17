"use client";

import { Lock } from "lucide-react";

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
      aria-label="End-to-end encrypted - tap to learn more"
    >
      <Lock size={12} className="shrink-0 text-[#FFD700]" aria-hidden />
      <span className="text-[11px] font-semibold tracking-wide text-[#FFD700]">
        End-to-end encrypted
      </span>
      <span className="text-[11px] font-normal text-[#FFD700]/80">
        · Tap to learn more
      </span>
    </button>
  );
}
