"use client";

import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { ChevronUp, Mic, MicOff, PhoneOff, Video, VideoOff } from "lucide-react";

import { formatCallDuration } from "@/lib/calls/callFormat";
import type { CallStatus } from "@/lib/calls/callSession";
import { spring } from "@/lib/motion";
import useSafeReducedMotion from "@/lib/useSafeReducedMotion";

type InCallPillProps = {
  name: string;
  avatarUrl: string;
  status: Exclude<CallStatus, "idle" | "incoming">;
  startedAt: number | null;
  muted: boolean;
  cameraOn: boolean;
  onExpand: () => void;
  onToggleMute: () => void;
  onToggleVideo: () => void;
  videoSupported: boolean;
  onHangUp: () => void;
};

export default function InCallPill({
  name,
  avatarUrl,
  status,
  startedAt,
  muted,
  cameraOn,
  onExpand,
  onToggleMute,
  onToggleVideo,
  videoSupported,
  onHangUp,
}: InCallPillProps) {
  const reduced = useSafeReducedMotion();
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [startedAt]);

  const label =
    status === "in_call"
      ? startedAt !== null
        ? formatCallDuration(now - startedAt)
        : "0:00"
      : status === "outgoing"
        ? "Ringing…"
        : status === "reconnecting"
          ? "Reconnecting…"
          : "Connecting…";

  return (
    <motion.div
      className="call-pill-layer"
      initial={reduced ? { opacity: 0 } : { opacity: 0, y: -28 }}
      animate={{ opacity: 1, y: 0 }}
      exit={reduced ? { opacity: 0 } : { opacity: 0, y: -24 }}
      transition={spring.snappy}
    >
      <div className="call-pill call-surface" role="group" aria-label={`Voice call with ${name}`}>
        <button type="button" className="call-pill-main" onClick={onExpand}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={avatarUrl} alt="" className="call-pill-avatar" />
          <span className="call-pill-text">
            <strong>{name}</strong>
            <small className="tabular-nums">{label}</small>
          </span>
          <ChevronUp size={16} aria-hidden />
        </button>

        <div className="call-pill-actions">
          <motion.button
            type="button"
            onClick={onToggleMute}
            whileTap={reduced ? undefined : { scale: 0.9, transition: spring.snappy }}
            className="call-pill-button"
            data-active={muted ? "true" : undefined}
            aria-label={muted ? "Unmute" : "Mute"}
            aria-pressed={muted}
          >
            {muted ? <MicOff size={17} /> : <Mic size={17} />}
          </motion.button>
          {videoSupported && (
            <motion.button
              type="button"
              onClick={onToggleVideo}
              whileTap={reduced ? undefined : { scale: 0.9, transition: spring.snappy }}
              className="call-pill-button"
              data-active={cameraOn ? "true" : undefined}
              aria-label={cameraOn ? "Stop video" : "Start video"}
              aria-pressed={cameraOn}
            >
              {cameraOn ? <Video size={17} /> : <VideoOff size={17} />}
            </motion.button>
          )}
          <motion.button
            type="button"
            onClick={onHangUp}
            whileTap={reduced ? undefined : { scale: 0.9, transition: spring.snappy }}
            className="call-pill-button call-pill-end"
            aria-label="End call"
          >
            <PhoneOff size={17} />
          </motion.button>
        </div>
      </div>
    </motion.div>
  );
}
