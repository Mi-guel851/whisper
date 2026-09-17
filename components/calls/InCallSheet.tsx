"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { motion } from "framer-motion";
import {
  ChevronDown,
  Lock,
  Mic,
  MicOff,
  MoreHorizontal,
  PhoneCall,
  PhoneOff,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  MessageCircle,
} from "lucide-react";

import { formatCallDuration } from "@/lib/calls/callFormat";
import type { CallStatus } from "@/lib/calls/callSession";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";
import { spring } from "@/lib/motion";
import VoiceWaveform from "./VoiceWaveform";

type InCallSheetProps = {
  name: string;
  avatarUrl: string;
  status: Exclude<CallStatus, "idle" | "incoming">;
  startedAt: number | null;
  muted: boolean;
  speakerSupported: boolean;
  speakerOn: boolean;
  videoSupported: boolean;
  cameraOn: boolean;
  selectedCandidateType: "host" | "srflx" | "prflx" | "relay" | null;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onToggleVideo: () => void;
  onSendMessage: () => void;
  onHangUp: () => void;
  /** Collapse into the floating top pill. */
  onMinimize?: () => void;
  /** When peer identity is still resolving show a shimmer. */
  isLoading?: boolean;
  /** Live audio analyser for the voice waveform. */
  audioAnalyser: AnalyserNode | null;
  /** Remote MediaStream (audio + optional video). */
  remoteStream: MediaStream | null;
  /** Local MediaStream (for local video preview). */
  localStream: MediaStream | null;
};

const STATUS_LABEL: Record<Exclude<CallStatus, "idle" | "incoming">, string> = {
  outgoing: "Ringing…",
  connecting: "Connecting…",
  reconnecting: "Reconnecting…",
  in_call: "Connected",
};

const SUB_LABEL: Record<Exclude<CallStatus, "idle" | "incoming">, string> = {
  outgoing: "Calling an anonymous friend…",
  connecting: "Establishing secure connection…",
  reconnecting: "Connection lost — retrying…",
  in_call: "You're connected • Stay anonymous",
};

/**
 * Premium dark call sheet.
 *
 * Black background with green accent lighting, large glowing circular avatar,
 * voice waveform, full control row (speaker / mute / video / more / add /
 * send-message), big red end-call button. The UI NEVER claims connected until
 * the RTCPeerConnection is actually in `connected`/`completed`.
 */
export default function InCallSheet({
  name,
  avatarUrl,
  status,
  startedAt,
  muted,
  speakerSupported,
  speakerOn,
  videoSupported,
  cameraOn,
  selectedCandidateType,
  onToggleMute,
  onToggleSpeaker,
  onToggleVideo,
  onSendMessage,
  onHangUp,
  onMinimize,
  isLoading = false,
  audioAnalyser,
  remoteStream,
  localStream,
}: InCallSheetProps) {
  const reduced = useSafeReducedMotion();
  const [now, setNow] = useState(() => Date.now());
  const [menuOpen, setMenuOpen] = useState(false);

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

  const label = useMemo(() => {
    if (status === "in_call" && startedAt !== null) {
      return formatCallDuration(now - startedAt);
    }
    return STATUS_LABEL[status];
  }, [status, startedAt, now]);

  const subLabel = SUB_LABEL[status];
  const showVideo = cameraOn;

  return (
    <motion.div
      className="call-surface fixed inset-0 z-[60] flex flex-col overflow-hidden bg-black px-6 pb-[max(2rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-white"
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: 1.02 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={reduced ? { duration: 0 } : { duration: 0.22, ease: "easeOut" }}
    >
      {/* Green accent lighting + vignette */}
      <div
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(1200px circle at 50% -10%, rgba(37,211,102,0.22), transparent 45%), radial-gradient(800px circle at 15% 110%, rgba(34,211,238,0.08), transparent 45%), linear-gradient(180deg, #05110c 0%, #030807 55%, #000 100%)",
        }}
      />
      <div className="pointer-events-none absolute inset-0 opacity-[0.08]" style={{ background: "radial-gradient(circle at 50% 40%, rgba(37,211,102,0.6), transparent 55%)" }} />

      {/* Header row */}
      <div className="relative z-10 flex items-center justify-between">
        {onMinimize ? (
          <button
            type="button"
            onClick={onMinimize}
            aria-label="Back"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-white/8 text-white/80 transition hover:bg-white/15 active:scale-95"
          >
            <ChevronDown size={22} />
          </button>
        ) : (
          <div className="h-11 w-11" />
        )}

        <div className="flex flex-col items-center leading-tight">
          <div className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.28em] text-emerald-300/90">
            <PhoneCall size={11} />
            Voice Call
          </div>
          <div className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.22em] text-white/60">
            <Lock size={9} className="text-emerald-400" />
            Anonymous
          </div>
        </div>

        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          aria-label="More"
          aria-expanded={menuOpen}
          className="flex h-11 w-11 items-center justify-center rounded-full bg-white/8 text-white/80 transition hover:bg-white/15 active:scale-95"
        >
          <MoreHorizontal size={22} />
        </button>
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
                  border: "2px solid rgba(37,211,102,0.4)",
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
                  border: "2px solid rgba(37,211,102,0.25)",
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
                "radial-gradient(circle, rgba(37,211,102,0.55) 0%, rgba(37,211,102,0.15) 55%, transparent 75%)",
            }}
          >
            {isLoading ? (
              <div
                className="h-40 w-40 animate-pulse rounded-full bg-white/10"
                style={{ border: "3px solid rgba(37,211,102,0.35)" }}
                aria-hidden
              />
            ) : showVideo && remoteStream ? (
              <VideoAvatar stream={remoteStream} />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={avatarUrl}
                alt=""
                className="h-40 w-40 rounded-full object-cover"
                style={{
                  border: "3px solid rgba(37,211,102,0.65)",
                  boxShadow: "0 0 60px rgba(37,211,102,0.35)",
                  background: "var(--fill-2, #0a1a14)",
                }}
              />
            )}
          </div>
          {/* Local camera preview pip */}
          {showVideo && localStream && (
            <div className="absolute -bottom-2 -right-2 h-20 w-16 overflow-hidden rounded-xl border border-emerald-400/40 bg-black shadow-xl">
              <video
                autoPlay
                playsInline
                muted
                ref={(el) => {
                  if (el) el.srcObject = localStream;
                }}
                className="h-full w-full object-cover"
              />
            </div>
          )}
        </div>

        {isLoading ? (
          <>
            <div className="mt-7 h-8 w-48 animate-pulse rounded-full bg-white/10" aria-hidden />
            <div className="mt-3 h-4 w-32 animate-pulse rounded-full bg-white/8" aria-hidden />
          </>
        ) : (
          <>
            <h1 className="mt-7 max-w-xs truncate text-3xl font-black tracking-tight text-white">
              {name}
            </h1>
            <p className="mt-1 text-xs font-bold uppercase tracking-[0.24em] text-white/60">
              Anonymous Caller
            </p>
            <p
              className={`mt-4 text-lg font-bold tabular-nums ${
                status === "in_call" ? "text-emerald-300" : "text-white/85"
              }`}
            >
              {label}
            </p>
            <p className="mt-1 text-xs font-medium text-white/60">{subLabel}</p>
          </>
        )}

        {/* Waveform */}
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
        <div className="mx-auto grid w-full max-w-md grid-cols-6 items-end justify-items-center gap-2">
          <RoundSecondaryButton
            label={speakerOn ? "Speaker on" : "Speaker"}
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
            label={cameraOn ? "Video on" : "Video"}
            active={cameraOn}
            disabled={!videoSupported}
            onClick={onToggleVideo}
            reduced={reduced}
          >
            {cameraOn ? <Video size={22} /> : <VideoOff size={22} />}
          </RoundSecondaryButton>

          <RoundSecondaryButton
            label="More"
            active={menuOpen}
            onClick={() => setMenuOpen((v) => !v)}
            reduced={reduced}
          >
            <MoreHorizontal size={22} />
          </RoundSecondaryButton>

          <RoundSecondaryButton
            label="Add"
            onClick={() => {
              /* Add to call (conference) not yet supported in 1:1 engine. */
              setMenuOpen(false);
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

        <p className="mt-4 flex items-center justify-center gap-1.5 text-center text-[11px] font-semibold text-white/60">
          <Lock size={11} className="text-emerald-400" aria-hidden />
          This call is end-to-end encrypted • No one can listen in
        </p>
      </div>
    </motion.div>
  );
}

function VideoAvatar({ stream }: { stream: MediaStream }) {
  return (
    <div
      className="h-40 w-40 overflow-hidden rounded-full"
      style={{
        border: "3px solid rgba(37,211,102,0.65)",
        boxShadow: "0 0 60px rgba(37,211,102,0.35)",
        background: "#000",
      }}
    >
      <video
        autoPlay
        playsInline
        muted
        ref={(el) => {
          if (el) el.srcObject = stream;
        }}
        className="h-full w-full object-cover"
      />
    </div>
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
    <div aria-hidden className="mt-3 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-mono uppercase tracking-widest text-white/60">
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
          background: active ? "rgba(37,211,102,0.95)" : "rgba(255,255,255,0.08)",
          color: active ? "#04110c" : "#fff",
          border: "1px solid rgba(255,255,255,0.1)",
        }}
        aria-label={label}
        aria-pressed={!!active}
      >
        {children}
      </motion.button>
      <span className="text-[10px] font-bold text-white/65">{label}</span>
    </div>
  );
}
