"use client";

import { useState } from "react";
import Link from "next/link";
import { LockKeyhole, Palette, Pin, Search, UserRound, Phone } from "lucide-react";
import Modal from "@/components/Modal";
import VerifiedBadge from "@/components/verification/VerifiedBadge";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import {
  BUBBLE_STYLES,
  BUBBLE_STYLE_PRICE,
  type BubbleStyleKey,
  type BubbleStyleState,
} from "@/lib/bubbleStyle";

/** Chat-specific profile, reached from the conversation header. The person and
 * the conversation tools are together here; the public profile is a separate,
 * explicit link. Paid styles are never applied before the price is confirmed
 * and the database has accepted the purchase. */
export default function ChatProfileSheet({
  open, onClose, peerId, name, profileHref, verified, online, bubbleState,
  onApplyStyle, onSearch, onPinned, pinCount, onCall, onEncryption,
}: {
  open: boolean;
  onClose: () => void;
  peerId: string;
  name: string;
  profileHref: string | null;
  verified: boolean;
  online: boolean;
  bubbleState: BubbleStyleState | null;
  /** False keeps a paid-style confirmation open after a declined purchase. */
  onApplyStyle: (style: BubbleStyleKey) => Promise<boolean>;
  onSearch: () => void;
  onPinned: () => void;
  pinCount: number;
  onCall?: () => void;
  onEncryption: () => void;
}) {
  const [toBuy, setToBuy] = useState<BubbleStyleKey | null>(null);
  const [busy, setBusy] = useState(false);
  const pick = async (style: BubbleStyleKey) => {
    if (!bubbleState || busy || style === bubbleState.current) return;
    if (!bubbleState.owned.has(style)) { setToBuy(style); return; }
    setBusy(true);
    try { await onApplyStyle(style); } finally { setBusy(false); }
  };
  const confirmPurchase = async () => {
    if (!toBuy || busy) return;
    setBusy(true);
    try {
      if (await onApplyStyle(toBuy)) setToBuy(null);
    } finally { setBusy(false); }
  };

  return (
    <Modal open={open} onClose={() => { setToBuy(null); onClose(); }} title="Chat profile" size="lg" className="chat-profile-sheet">
      <div className="chat-profile-person">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={generatedAvatarUrl(peerId)} alt="" className="h-16 w-16 rounded-full" />
        <div className="min-w-0">
          <div className="flex items-center gap-1.5"><strong className="truncate text-lg">{name}</strong>{verified && <VerifiedBadge size="compact" />}</div>
          <span className="text-xs theme-text-muted">{online ? "Online now" : "Offline"}</span>
        </div>
      </div>
      <div className="chat-profile-tools" aria-label="Conversation tools">
        {profileHref ? <Link href={profileHref} onClick={onClose}><UserRound size={17} /> View public profile</Link> : null}
        <button type="button" onClick={() => { onClose(); onSearch(); }}><Search size={17} /> Search messages</button>
        {pinCount > 0 && <button type="button" onClick={() => { onClose(); onPinned(); }}><Pin size={17} /> Pinned messages ({pinCount})</button>}
        {onCall && <button type="button" onClick={() => { onClose(); onCall(); }}><Phone size={17} /> Voice call</button>}
        <button type="button" onClick={() => { onClose(); onEncryption(); }}><LockKeyhole size={17} /> Chat privacy</button>
      </div>
      <div className="chat-profile-style-head"><Palette size={17} aria-hidden /><h3>Chat bubble style</h3></div>
      <p className="theme-text-muted text-xs">Choose the look of messages you send. Purchased styles follow your account across devices.</p>
      <div className="chat-profile-styles" role="group" aria-label="Chat bubble style">
        {BUBBLE_STYLES.map((style) => {
          const owned = style.key === "aurora" || bubbleState?.owned.has(style.key);
          const selected = bubbleState?.current === style.key;
          return (
            <button key={style.key} type="button" onClick={() => void pick(style.key)} disabled={!bubbleState || busy}
              aria-pressed={selected} className={selected ? "is-selected" : ""}>
              <span className="chat-profile-swatch" style={{ background: style.dark.bg, borderColor: style.dark.border }} aria-hidden />
              <span className="chat-profile-style-copy"><strong>{style.label}</strong><small>{style.blurb}</small></span>
              <span className="chat-profile-style-price">{selected ? "Selected" : owned ? "Owned" : `${BUBBLE_STYLE_PRICE} coins`}</span>
            </button>
          );
        })}
      </div>
      {toBuy && (
        <div className="chat-profile-confirm" role="group" aria-label="Confirm bubble style purchase" aria-live="assertive">
          <p>Buy {BUBBLE_STYLES.find((style) => style.key === toBuy)?.label} for {BUBBLE_STYLE_PRICE} coins? This is a one-time purchase.</p>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={() => setToBuy(null)}>Cancel</button>
            <button type="button" disabled={busy} onClick={() => void confirmPurchase()}>{busy ? "Applying…" : `Buy · ${BUBBLE_STYLE_PRICE} coins`}</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
