"use client";

import { SHARE_WORDMARK_ASPECT, SHARE_WORDMARK_PATH, SHARE_WORDMARK_VIEWBOX, SHARE_WORDMARK_WIDTH } from "@/shared/shareWordmark";

/** A photo-backed invitation. Only the selected profile photo is used; real
 * names, activity and profile details never enter the exported story. */
export default function ProfileShareStory({ width, portrait, background }: { width: number; portrait?: string | null; background?: string | null }) {
  const u = (n: number) => n * width / 1080;
  return (
    <div style={{ width, height: width * 16 / 9, position: "relative", overflow: "hidden", borderRadius: u(36), background: "linear-gradient(145deg,#152c43,#38234e 56%,#11111d)", color: "white", fontFamily: "Arial, sans-serif", textAlign: "center", flexShrink: 0 }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {background && <img src={background} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />}
      <div style={{ position: "absolute", inset: 0, background: "linear-gradient(180deg,rgba(0,0,0,.12),rgba(0,0,0,.25) 48%,rgba(0,0,0,.64))" }} />
      <div style={{ position: "absolute", top: "16%", left: 0, width: "100%", display: "flex", alignItems: "center", flexDirection: "column" }}>
        <div style={{ width: u(218), height: u(218), borderRadius: "50%", border: `${u(7)}px solid white`, overflow: "hidden", background: "#342652", display: "grid", placeItems: "center", fontSize: u(110) }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {portrait ? <img src={portrait} alt="Your selected profile photo" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : "👻"}
        </div>
        <p style={{ margin: `${u(80)}px 0 0`, fontSize: u(85), lineHeight: 1.02, letterSpacing: u(-3), fontWeight: 900 }}>send me<br />anonymous<br />messages!</p>
      </div>
      <div style={{ position: "absolute", top: "74%", left: 0, width: "100%", display: "flex", justifyContent: "center", gap: u(42) }} aria-hidden>
        {[-22, 0, 22].map((angle, i) => <svg key={angle} width={u(142)} height={u(i === 1 ? 190 : 155)} viewBox="0 0 100 140" style={{ transform: `rotate(${angle}deg)`, marginTop: u(i === 1 ? -40 : 0) }}><path d="M50 10 Q47 64 50 116 M21 86 L50 120 L80 85" fill="none" stroke="white" strokeWidth="11" strokeLinecap="round" strokeLinejoin="round" /></svg>)}
      </div>
      {/* Brand wordmark as inline SVG geometry (shared/shareWordmark.ts):
          same-frame paint, no fetch/decode, export matches preview. */}
      <div style={{ position: "absolute", bottom: "8%", width: "100%", display: "flex", justifyContent: "center" }}>
        <svg role="img" aria-label="Whisper" viewBox={SHARE_WORDMARK_VIEWBOX} width={u(SHARE_WORDMARK_WIDTH)} height={u(SHARE_WORDMARK_WIDTH * SHARE_WORDMARK_ASPECT)} style={{ display: "block" }}>
          <path d={SHARE_WORDMARK_PATH} fill="#ffffff" fillRule="evenodd" />
        </svg>
      </div>
    </div>
  );
}
