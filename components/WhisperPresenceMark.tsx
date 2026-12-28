"use client";

import Image from "next/image";

/** Gentle brand motion, with no spinner/loading implication. */
export default function WhisperPresenceMark() {
  return <span className="whisper-presence-mark" aria-hidden="true"><Image src="/brand-mark.png" alt="" width={24} height={24} sizes="24px" className="whisper-presence-ghost" />
    <style jsx>{`
      .whisper-presence-mark { display:inline-flex; width:24px; height:24px; align-items:center; justify-content:center; flex-shrink:0; animation: whisper-breathe 5s ease-in-out infinite; }
      .whisper-presence-ghost { display:block; object-fit:contain; }
      @keyframes whisper-breathe { 0%,100% { transform:translateY(0) scale(1); opacity:.85; } 50% { transform:translateY(-2px) scale(1.06); opacity:1; } }
      @media (prefers-reduced-motion:reduce) { .whisper-presence-mark { animation:none; } }
    `}</style>
  </span>;
}
