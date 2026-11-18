"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  ChevronDown,
  Lock,
  Mic,
  MicOff,
  Phone,
  PhoneCall,
  PhoneOff,
  UserPlus,
  Volume2,
  VolumeX,
  MessageCircle,
} from "lucide-react";

import { formatCallDuration } from "@/lib/calls/callFormat";
import type { CallStatus } from "@/lib/calls/callSession";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring } from "@/lib/motion";
import VoiceWaveform from "./VoiceWaveform";

/** Every state the sheet draws — everything but "no call". */
export type SheetStatus = Exclude<CallStatus, "idle">;

type InCallSheetProps = {
  name: string;
  avatarUrl: string;
  status: SheetStatus;
  /**
   * The callee's device confirmed its ring is on a screen
   * (`call_logs.ringing_received_at`). Until then an outgoing call is
   * "Calling…", never "Ringing…" — the sheet must not claim a phone is making
   * a sound we have no evidence of.
   */
  remoteRinging?: boolean;
  startedAt: number | null;
  muted: boolean;
  speakerSupported: boolean;
  speakerOn: boolean;
  selectedCandidateType: "host" | "srflx" | "prflx" | "relay" | null;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onSendMessage: () => void;
  onHangUp: () => void;
  /** Ring actions — only used while `status === "incoming"`. */
  onAccept?: () => void;
  onDecline?: () => void;
  /** Collapse into the floating top pill. */
  onMinimize?: () => void;
  /** When peer identity is still resolving show a shimmer. */
  isLoading?: boolean;
  /** Live audio analyser for the voice waveform. */
  audioAnalyser: AnalyserNode | null;
};

const STATUS_LABEL: Record<SheetStatus, string> = {
  incoming: "Incoming call",
  /* Replaced by `outgoingLabel()` below; kept for the type's completeness. */
  outgoing: "Calling…",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  in_call: "Connected",
};

/**
 * The two halves of an outgoing ring, and the only place they are named.
 *
 * "Calling…" = we placed a call. "Ringing…" = their phone acknowledged it. The
 * gap between them is the truth about delivery (a killed app, a sleeping
 * socket, call alerts off), and showing it costs nothing but honesty: the
 * caller can see that nothing is ringing yet instead of staring at a lie for
 * thirty seconds and blaming the app when the call goes unanswered.
 */
export function outgoingLabel(remoteRinging: boolean): string {
  return remoteRinging ? "Ringing…" : "Calling…";
}

const SUB_LABEL: Record<SheetStatus, string> = {
  incoming: "An anonymous friend is calling…",
  outgoing: "Calling an anonymous friend…",
  connecting: "Establishing secure connection…",
  reconnecting: "Connection lost — retrying…",
  in_call: "You're connected • Stay anonymous",
};

/**
 * Premium dark voice-call sheet — the ONE call surface.
 *
 * Mounted from the very first frame of a call session (incoming ring,
 * outgoing ring, connecting, connected, reconnecting) and kept mounted until
 * the engine goes idle. The shell — background, header pill, glowing avatar,
 * name, "Anonymous Caller", waveform slot, control row — never changes; only
 * the status text and the available actions do. An incoming ring swaps the
 * red end-call button for Decline / Accept and hides the collapse button (a
 * ring is a modal interruption with exactly three endings: accept, decline,
 * expiry). The UI NEVER claims connected until the RTCPeerConnection is
 * actually in `connected`/`completed`.
 */
export default function InCallSheet({
  name,
  avatarUrl,
  status,
  remoteRinging = false,
  startedAt,
  muted,
  speakerSupported,
  speakerOn,
  selectedCandidateType,
  onToggleMute,
  onToggleSpeaker,
  onSendMessage,
  onHangUp,
  onAccept,
  onDecline,
  onMinimize,
  isLoading = false,
  audioAnalyser,
}: InCallSheetProps) {
  const reduced = useSafeReducedMotion();
  const [now, setNow] = useState(() => Date.now());
  const incoming = status === "incoming";
  const acceptRef = useRef<HTMLButtonElement | null>(null);
  const previouslyFocused = useRef<Element | null>(null);

  useEffect(() => {
    void import("@/lib/calls/iceServers").then(({ getIceServers }) => {
      void getIceServers().catch(() => {});
    });
  }, []);

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [startedAt]);

  /* Ring keyboard contract: Escape declines — the universal "make it stop"
     key must work, but a ring deliberately CANNOT dismiss without an outcome
     (no backdrop-tap close). Initial focus lands on Accept and is restored
     when the ring resolves. */
  useEffect(() => {
    if (!incoming || !onDecline) return;
    previouslyFocused.current = document.activeElement;
    acceptRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onDecline?.();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const el = previouslyFocused.current as HTMLElement | null;
      if (el && typeof el.focus === "function") el.focus();
    };
  }, [incoming, onDecline]);

  const label = useMemo(() => {
    if (status === "in_call" && startedAt !== null) {
      return formatCallDuration(now - startedAt);
    }
    if (status === "outgoing") return outgoingLabel(remoteRinging);
    return STATUS_LABEL[status];
  }, [status, startedAt, now, remoteRinging]);

  const subLabel = SUB_LABEL[status];
  const canMinimize = !incoming && typeof onMinimize === "function";

  return (
    <motion.div
      role={incoming ? "dialog" : undefined}
      aria-modal={incoming ? "true" : undefined}
      aria-label={incoming ? `Incoming voice call from ${name}` : `Voice call with ${name}`}
      className="call-surface fixed inset-0 z-[70] flex flex-col overflow-hidden bg-[var(--theme-bg)] px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-[var(--theme-text)]"
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.02 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0 }}
      transition={reduced ? { duration: 0 } : { duration: 0.22, ease: "easeOut" }}
    >
      {incoming && (
        <span className="sr-only" role="status" aria-live="polite">
          Incoming voice call from {name}
        </span>
      )}

      {/* Green accent lighting + vignette */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(1200px circle at 50% -10%, rgba(139,92,246,0.22), transparent 45%), radial-gradient(800px circle at 15% 110%, rgba(34,211,238,0.08), transparent 45%), linear-gradient(180deg, var(--theme-bg), var(--theme-surface-solid))",
        }}
      />
      <div className="pointer-events-none absolute inset-0 opacity-[0.08]" style={{ background: "radial-gradient(circle at 50% 40%, rgba(139,92,246,0.6), transparent 55%)" }} />

      {/* Header row */}
      <div className="relative z-10 flex items-center justify-between">
        {canMinimize ? (
          <button
            type="button"
            onClick={onMinimize}
            aria-label="Back"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/8 text-[var(--theme-text-secondary)] transition hover:bg-white/15 active:scale-95"
          >
            <ChevronDown size={22} />
          </button>
        ) : (
          <div className="h-11 w-11" aria-hidden />
        )}

        <div className="flex flex-col items-center leading-tight">
          <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.28em] text-[var(--theme-accent-purple)]/90">
            <PhoneCall size={11} />
            Voice Call
          </div>
          <div className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--theme-text-muted)]">
            <Lock size={9} className="text-[var(--theme-accent-purple)]" />
            Anonymous
          </div>
        </div>

        {/* Balances the back button so the header pill stays centred. */}
        <div className="h-11 w-11" aria-hidden />
      </div>

      {/* Center: avatar, name, state, waveform */}
      <div className="relative z-10 flex flex-1 flex-col items-center justify-center text-center">
        <div className="relative flex items-center justify-center">
          {/* Glow ring */}
          {!reduced && status !== "in_call" && (
            <>
              <motion.span
                className="absolute rounded-full"
                style={{
                  width: 230,
                  height: 230,
                  border: "2px solid rgba(139,92,246,0.4)",
                }}
                initial={{ scale: 0.9, opacity: 0.7 }}
                animate={{ scale: 1.8, opacity: 0 }}
                transition={{ duration: 2, repeat: Infinity, ease: "easeOut" }}
              />
              <motion.span
                className="absolute rounded-full"
                style={{
                  width: 230,
                  height: 230,
                  border: "2px solid rgba(139,92,246,0.25)",
                }}
                initial={{ scale: 0.9, opacity: 0.7 }}
                animate={{ scale: 1.8, opacity: 0 }}
                transition={{ duration: 2, repeat: Infinity, ease: "easeOut", delay: 1 }}
              />
            </>
          )}
          <div
            className="rounded-full"
            style={{
              padding: 6,
              background:
                "radial-gradient(circle, rgba(139,92,246,0.55) 0%, rgba(139,92,246,0.15) 55%, transparent 75%)",
            }}
          >
            {isLoading ? (
              <div
                className="h-40 w-40 animate-pulse rounded-full bg-white/10"
                style={{ border: "3px solid rgba(139,92,246,0.35)" }}
                aria-hidden
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarUrl}
                alt=""
                className="h-40 w-40 rounded-full object-cover"
                style={{
                  border: "3px solid rgba(139,92,246,0.65)",
                  background: "var(--fill-2, #0a1a14)",
                }}
              />
            )}
          </div>
        </div>

        {isLoading ? (
          <>
            <div className="mt-7 h-8 w-48 animate-pulse rounded-full bg-white/10" aria-hidden />
            <div className="mt-3 h-4 w-32 animate-pulse rounded-full bg-white/8" aria-hidden />
          </>
        ) : (
          <>
            <h1 className="mt-7 max-w-xs truncate text-3xl font-black tracking-tight text-[var(--theme-text)]">
              {name}
            </h1>
            <p className="mt-1 text-xs font-bold uppercase tracking-[0.24em] text-[var(--theme-text-muted)]">
              Anonymous Caller
            </p>
            <p
              className={`mt-4 text-lg font-bold tabular-nums ${
                status === "in_call" ? "text-[var(--theme-accent-purple)]" : "text-[var(--theme-text)]"
              }`}
              role="status"
              aria-live="polite"
            >
              {label}
            </p>
            <p className="mt-1 text-xs font-medium text-[var(--theme-text-muted)]">{subLabel}</p>
          </>
        )}

        {/* Waveform — the slot is always there so the layout never shifts;
            the bars only move once audio is actually flowing. */}
        <div className="mt-8 h-14 w-full max-w-sm">
          <VoiceWaveform
            analyser={audioAnalyser}
            active={status === "in_call" && !muted}
            bars={28}
            color="#25d366"
          />
        </div>

        {/* Diagnostics pill (selected candidate type) */}
        {DEBUG_PILL(selectedCandidateType)}
      </div>

      {/* Controls */}
      <div className="relative z-10 w-full">
        {incoming ? (
          /* Ring: Decline / Accept occupy the same band the in-call controls
             will, so answering changes the buttons — not the page. */
          <div className="mx-auto flex w-full max-w-xs items-center justify-between px-2 pt-[3.75rem]">
            <div className="flex flex-col items-center gap-2">
              <motion.button
                type="button"
                onClick={onDecline}
                whileTap={reduced ? undefined : { scale: 0.92, transition: spring.snappy }}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-[#ef4444] text-white shadow-2xl shadow-red-950/60 ring-4 ring-red-500/20 transition active:brightness-90 focus:outline-none focus-visible:ring-white/80"
                aria-label="Decline call"
              >
                <PhoneOff size={28} />
              </motion.button>
              <span className="text-[11px] font-bold text-[var(--theme-text-secondary)]">Decline</span>
            </div>

            <div className="flex flex-col items-center gap-2">
              <motion.button
                ref={acceptRef}
                type="button"
                onClick={onAccept}
                animate={reduced ? undefined : { scale: [1, 1.06, 1] }}
                transition={reduced ? { duration: 0 } : { duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
                whileTap={reduced ? undefined : { scale: 0.92 }}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-[var(--theme-accent-purple)] text-white shadow-2xl shadow-emerald-950/60 ring-4 ring-emerald-400/20 focus:outline-none focus-visible:ring-white/80"
                aria-label="Accept call"
              >
                <motion.span
                  animate={reduced ? undefined : { rotate: [0, -14, 14, 0] }}
                  transition={reduced ? { duration: 0 } : { duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
                >
                  <Phone size={28} />
                </motion.span>
              </motion.button>
              <span className="text-[11px] font-bold text-[var(--theme-text-secondary)]">Accept</span>
            </div>
          </div>
        ) : (
          <>
            <div className="mx-auto grid w-full max-w-sm grid-cols-4 items-end justify-items-center gap-3">
              <RoundSecondaryButton
                label={speakerOn ? "Output selected" : "Audio output"}
                active={speakerOn}
                disabled={!speakerSupported}
                onClick={onToggleSpeaker}
                reduced={reduced}
              >
                {speakerOn ? <Volume2 size={22} /> : <VolumeX size={22} />}
              </RoundSecondaryButton>

              <RoundSecondaryButton
                label={muted ? "Unmute" : "Mute"}
                active={muted}
                onClick={onToggleMute}
                reduced={reduced}
              >
                {muted ? <MicOff size={22} /> : <Mic size={22} />}
              </RoundSecondaryButton>

              <RoundSecondaryButton
                label="Add to call"
                onClick={() => {
                  /* Add to call (conference) not yet supported in 1:1 engine. */
                }}
                reduced={reduced}
                disabled
              >
                <UserPlus size={22} />
              </RoundSecondaryButton>

              <RoundSecondaryButton
                label="Message"
                onClick={onSendMessage}
                reduced={reduced}
              >
                <MessageCircle size={22} />
              </RoundSecondaryButton>
            </div>

            {/* Big red end call */}
            <div className="mt-7 flex justify-center">
              <motion.button
                type="button"
                onClick={onHangUp}
                whileTap={reduced ? undefined : { scale: 0.92, transition: spring.snappy }}
                className="flex h-16 w-16 items-center justify-center rounded-full bg-[#ef4444] text-white shadow-2xl shadow-red-950/60 ring-4 ring-red-500/20 transition active:brightness-90"
                aria-label="End call"
              >
                <PhoneOff size={28} />
              </motion.button>
            </div>
          </>
        )}

        <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] font-semibold text-[var(--theme-text-muted)]">
          <Lock size={11} className="text-[var(--theme-accent-purple)]" aria-hidden />
          This call is end-to-end encrypted • No one can listen in
        </p>
      </div>
    </motion.div>
  );
}

function DEBUG_PILL(ct: "host" | "srflx" | "prflx" | "relay" | null) {
  if (typeof window === "undefined") return null;
  let on = false;
  try {
    on = window.localStorage.getItem("whisper:call-debug") === "1";
  } catch {
    on = false;
  }
  if (!on) return null;
  return (
    <div aria-hidden className="mt-3 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-mono uppercase tracking-widest text-[var(--theme-text-muted)]">
      ICE: {ct ?? "…"}
    </div>
  );
}

function RoundSecondaryButton({
  label,
  active,
  disabled,
  reduced,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  reduced: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <motion.button
        type="button"
        onClick={onClick}
        whileTap={disabled || reduced ? undefined : { scale: 0.9, transition: spring.snappy }}
        disabled={disabled}
        className="flex h-12 w-12 items-center justify-center rounded-full shadow-lg transition disabled:opacity-40"
        style={{
          background: active ? "var(--theme-accent-purple)" : "var(--fill-2)",
          color: active ? "#fff" : "var(--theme-text)",
          border: "1px solid rgba(255,255,255,0.1)",
        }}
        aria-label={label}
        aria-pressed={!!active}
      >
        {children}
      </motion.button>
      <span className="text-[10px] font-bold text-[var(--theme-text-muted)]">{label}</span>
    </div>
  );
}
