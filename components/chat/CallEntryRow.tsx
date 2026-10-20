"use client";

import { useId, useState } from "react";
import { Lock, Phone, PhoneIncoming, PhoneOutgoing, Video } from "lucide-react";

import {
  callBackRestriction,
  canCallBack,
  describeCallDetails,
  describeCallEntry,
  type CallBackGate,
  type CallEntryInfo,
} from "@/lib/calls/callFormat";

/**
 * A call outcome, in the conversation where it happened.
 *
 * This row is not a message the client invented: it renders one
 * `public.call_logs` row (start_call_log wrote it when the call began;
 * end_call_log or the expiry sweep closed it). A missed call therefore
 * survives the recipient being offline, closing the tab, or losing the
 * WebSocket entirely — they come back and the entry is simply part of the
 * thread, like it always was; the thread only learned to read it.
 *
 * WHAT THE CARD IS ALLOWED TO SAY
 *
 *   title    "Voice call" / "Video call" — from `call_type`, the server's fact,
 *            not from what this client happened to be doing.
 *   status   one word for how it ended ("Missed", "Declined", "Cancelled"…).
 *   duration the CONNECTED interval only, as a sentence ("12 min 34 sec").
 *            No answered_at, no number.
 *   time     when the call started, in the reader's own clock format.
 *
 * All four are in the details panel too, with the exact server timestamps, so
 * the compact card never has to be trusted on its own.
 *
 * Visual language follows the direction of the call the way every phone does:
 * outgoing cards sit right, incoming sit left, and both are the same solid
 * `--theme-surface-solid` surface (opaque in both themes, per the overlay rules
 * in globals.css) — never a floating gradient over live content. Danger keeps
 * the rose the unread badge uses, and only for a call nobody answered.
 */
type CallEntryRowProps = {
  entry: CallEntryInfo;
  viewerId: string;
  /** Accepted friendship — the only state in which calling back is offered. */
  isFriend: boolean;
  onCallBack?: () => void;
  /** The seven-day gate, when the thread already knows it. Null while unknown. */
  gate?: CallBackGate;
  /** Explains a locked call back in place (the card also carries the reason). */
  onLockedCallBack?: (message: string) => void;
};

export default function CallEntryRow({
  entry,
  viewerId,
  isFriend,
  onCallBack,
  gate = null,
  onLockedCallBack,
}: CallEntryRowProps) {
  const view = describeCallEntry(entry, viewerId);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const detailsId = useId();

  const kindIcon = view.kind === "video" ? Video : null;
  const DirectionIcon =
    view.direction === "outgoing"
      ? view.status === "No answer" || view.status === "Missed"
        ? PhoneOutgoing
        : Phone
      : view.status === "Missed"
      ? PhoneIncoming
      : Phone;
  const Icon = kindIcon ?? DirectionIcon;

  const restriction = callBackRestriction(gate);
  const callback = canCallBack(entry, viewerId, isFriend) && onCallBack;
  const details = describeCallDetails(entry, viewerId);

  const accent =
    view.tone === "danger"
      ? { fg: "#f43f5e", bg: "rgba(244, 63, 94, 0.14)" }
      : view.tone === "accent"
      ? { fg: "#25D366", bg: "rgba(37, 211, 102, 0.14)" }
      : { fg: "var(--text-3)", bg: "rgba(148, 163, 184, 0.14)" };

  const meta = [view.status, view.duration, formatClock(entry.started_at)].filter(Boolean).join(" · ");

  return (
    <div
      className={`my-2.5 flex w-full ${view.direction === "outgoing" ? "justify-end" : "justify-start"}`}
      data-call-entry={entry.id}
      data-call-status={entry.status}
      data-call-type={view.kind}
      data-call-direction={view.direction}
    >
      <div
        className="max-w-[86%] overflow-hidden rounded-2xl text-[12px] shadow-lg shadow-black/20 sm:max-w-[68%]"
        style={{ background: "var(--theme-surface-solid)", border: "1px solid var(--theme-border)" }}
      >
        <div className="flex items-center gap-2.5 px-3 py-2">
          <span
            aria-hidden
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full"
            style={{ background: accent.bg, color: accent.fg }}
          >
            <Icon size={15} strokeWidth={2.4} />
          </span>

          <button
            type="button"
            onClick={() => setDetailsOpen((open) => !open)}
            aria-expanded={detailsOpen}
            aria-controls={detailsId}
            aria-label={`${view.label}, ${meta}. Show call details`}
            className="min-w-0 flex-1 text-left"
          >
            <span className="block truncate font-bold leading-tight" style={{ color: "var(--text-1)" }}>
              {view.title}
            </span>
            <span className="mt-0.5 block truncate" style={{ color: view.tone === "danger" ? accent.fg : "var(--text-3)" }}>
              {meta}
            </span>
          </button>

          {callback ? (
            restriction ? (
              <button
                type="button"
                onClick={() => (onLockedCallBack ? onLockedCallBack(restriction) : onCallBack?.())}
                className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-bold transition active:scale-95"
                style={{ background: "rgba(148, 163, 184, 0.14)", color: "var(--text-3)" }}
                aria-label={`Call back is locked. ${restriction}`}
                title={restriction}
              >
                <Lock size={11} />
                Call back
              </button>
            ) : (
              <button
                type="button"
                onClick={onCallBack}
                className="inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-black transition active:scale-95"
                style={{
                  background: "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-to))",
                  color: "var(--theme-accent-contrast)",
                }}
                aria-label={`Call back${view.kind === "video" ? " — starts a voice call" : ""}`}
              >
                <Phone size={11} />
                Call back
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() => setDetailsOpen((open) => !open)}
              aria-expanded={detailsOpen}
              aria-controls={detailsId}
              className="shrink-0 rounded-full px-2 py-1 text-[11px] font-bold transition active:scale-95"
              style={{ background: "rgba(148, 163, 184, 0.12)", color: "var(--text-3)" }}
            >
              Details
            </button>
          )}
        </div>

        {detailsOpen && (
          <dl
            id={detailsId}
            className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 border-t px-3 py-2.5 text-[11.5px]"
            style={{ borderColor: "var(--theme-border)", color: "var(--text-2)" }}
          >
            <dt style={{ color: "var(--text-3)" }}>Direction</dt>
            <dd>{view.direction === "outgoing" ? "Outgoing" : "Incoming"}</dd>
            <dt style={{ color: "var(--text-3)" }}>Type</dt>
            <dd>{view.title}</dd>
            <dt style={{ color: "var(--text-3)" }}>Outcome</dt>
            <dd>{view.status}</dd>
            <dt style={{ color: "var(--text-3)" }}>Started</dt>
            <dd>{details.startedAt ?? "—"}</dd>
            {details.answeredAt && (
              <>
                <dt style={{ color: "var(--text-3)" }}>Answered</dt>
                <dd>{details.answeredAt}</dd>
              </>
            )}
            {details.endedAt && (
              <>
                <dt style={{ color: "var(--text-3)" }}>Ended</dt>
                <dd>{details.endedAt}</dd>
              </>
            )}
            <dt style={{ color: "var(--text-3)" }}>Duration</dt>
            <dd>{details.duration ?? (details.connected ? "—" : "Not connected")}</dd>
          </dl>
        )}
      </div>
    </div>
  );
}

function formatClock(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
