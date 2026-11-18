/**
 * Call duration formatting for the in-call sheet.
 *
 * Pure on purpose: the sheet re-renders every second, and "3:07" must be the
 * same string on every render and on every device — a formatter that drifts
 * between renders reads as a broken timer, which is how the user learns not
 * to trust the rest of the call UI.
 */
export function formatCallDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  /* Hours only past the hour — a "1:02:03" on a one-hour call would look
     like a formatting error more than it would look impressive. */
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  }
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/**
 * The duration as a sentence, for a card that is not a ticking clock.
 *
 * "12 min 34 sec" is what the call log has to say: it is read once, at a
 * glance, next to a time of day — a `12:34` there is a second clock and reads
 * as a timestamp. Sub-minute calls keep the seconds because "0 min" would
 * erase a real conversation.
 */
export function formatConnectedDuration(ms: number): string | null {
  if (!Number.isFinite(ms) || ms < 0) return null;
  const totalSeconds = Math.floor(ms / 1000);
  if (totalSeconds < 1) return "under a second";

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return [hours > 0 ? `${hours} hr` : null, minutes > 0 ? `${minutes} min` : null]
      .filter(Boolean)
      .join(" ");
  }
  if (minutes > 0) {
    return [minutes > 0 ? `${minutes} min` : null, seconds > 0 ? `${seconds} sec` : null]
      .filter(Boolean)
      .join(" ");
  }
  return `${seconds} sec`;
}

/**
 * Call-log entry rendering for the chat timeline (202609100006, extended by
 * 202610210001).
 *
 * The statuses are the SERVER's words — the client never derives "missed"
 * from presence or a local timer; it reads the row that start_call_log /
 * end_call_log / the expiry sweep wrote. Direction is relative to the viewer:
 * a `missed` row is an INCOMING call that was not answered, an `expired` row
 * is a call whose RING expired (caller walked away, or their device died),
 * `canceled` is the caller's own hang-up before an answer, `declined` the
 * callee's, `completed` a call that connected and later ended.
 *
 * THE TYPE IS ALSO THE SERVER'S (`call_type`, 202610210001). A camera that was
 * on for any part of the call makes it a video call — reported by
 * `set_call_video`, which only a participant of a live call may call. The
 * client never guesses it from what it happens to be rendering.
 */
export type CallEntryStatus =
  | "ringing"
  | "answered"
  | "completed"
  | "missed"
  | "expired"
  | "canceled"
  | "declined"
  | "busy"
  /** Picked up, never connected. A connection failure, not a conversation. */
  | "failed";

export type CallEntryKind = "audio" | "video";

export type CallEntryInfo = {
  /** Row id (public.call_logs.id) — the dedup key the timeline uses. */
  id: string;
  caller_id: string;
  callee_id: string;
  started_at: string;
  /** When someone picked up. Absent on rows written before 202609120003, and
      the reason a duration is not measured from the ring. */
  answered_at?: string | null;
  ended_at: string | null;
  status: CallEntryStatus;
  /** "audio" | "video"; absent on databases that predate 202610210001. */
  call_type?: string | null;
};

export type CallEntryView = {
  /** The card's heading: "Voice call" or "Video call". */
  title: string;
  /** The one word that says how it ended: Missed, Declined, Cancelled… */
  status: string;
  /** The full accessible sentence (also the row's aria-label). */
  label: string;
  direction: "incoming" | "outgoing";
  kind: CallEntryKind;
  tone: "danger" | "neutral" | "accent";
  /** Talk time, from the connected interval only. Null when never connected. */
  duration: string | null;
  durationMs: number | null;
  /** True only when the server recorded a connection (answered_at + end). */
  connected: boolean;
  /** A stale `ringing` row (its window has passed) reads as expired, not as
      an eternal "Calling…" — the sweep will agree shortly. */
  stale: boolean;
};

const RING_WINDOW_MS = 60_000;

/** The type as the database records it, with the conservative default. */
export function callEntryKind(entry: Pick<CallEntryInfo, "call_type">): CallEntryKind {
  return entry.call_type === "video" ? "video" : "audio";
}

/**
 * The connected interval, or null.
 *
 * `answered_at` is the pick-up; `ended_at` is the hang-up. Anything measured
 * from `started_at` would count the ring as conversation — the exact lie this
 * function exists to prevent. Rows written before `answered_at` existed cannot
 * prove a duration, so they get none: an absent number is honest, an invented
 * one is not.
 */
export function connectedIntervalMs(entry: CallEntryInfo): number | null {
  if (!entry.answered_at || !entry.ended_at) return null;
  const from = Date.parse(entry.answered_at);
  const to = Date.parse(entry.ended_at);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  return to - from;
}

export function describeCallEntry(
  entry: CallEntryInfo,
  viewerId: string,
  now: number = Date.now()
): CallEntryView {
  const direction = entry.caller_id === viewerId ? "outgoing" : "incoming";
  const kind = callEntryKind(entry);
  const kindWord = kind === "video" ? "video" : "voice";
  const title = kind === "video" ? "Video call" : "Voice call";
  const started = Date.parse(entry.started_at);
  const stale = (entry.status === "ringing" || entry.status === "answered")
    && Number.isFinite(started)
    && now - started > RING_WINDOW_MS + 15_000;

  /* A duration exists only for a call the server says connected AND finished.
     A `failed` call (picked up, never connected) has no answered_at, so it gets
     no number even if a stale row carried an end time. */
  const connectedMs =
    entry.status === "completed" || entry.status === "answered"
      ? connectedIntervalMs(entry)
      : null;
  const duration = connectedMs === null ? null : formatConnectedDuration(connectedMs);
  const connected = connectedMs !== null;

  if (entry.status === "ringing") {
    if (stale) {
      return {
        title,
        status: direction === "outgoing" ? "No answer" : "Missed",
        label: direction === "outgoing" ? "No answer" : `Missed ${kindWord} call`,
        direction,
        kind,
        tone: "danger",
        duration: null,
        durationMs: null,
        connected: false,
        stale,
      };
    }
    return {
      title,
      status: direction === "outgoing" ? "Calling…" : "Ringing…",
      label: direction === "outgoing" ? `Calling ${title.toLowerCase()}` : `Incoming ${title.toLowerCase()}`,
      direction,
      kind,
      tone: "neutral",
      duration: null,
      durationMs: null,
      connected: false,
      stale,
    };
  }

  if (entry.status === "answered" || entry.status === "completed") {
    const word = direction === "outgoing" ? "Outgoing" : "Incoming";
    return {
      title,
      status: word,
      label: `${word} ${title.toLowerCase()}`,
      direction,
      kind,
      tone: "accent",
      duration,
      durationMs: connectedMs,
      connected,
      stale,
    };
  }

  if (entry.status === "missed" || entry.status === "expired") {
    return {
      title,
      status: direction === "outgoing" ? "No answer" : "Missed",
      label: direction === "outgoing" ? "No answer" : `Missed ${kindWord} call`,
      direction,
      kind,
      tone: "danger",
      duration: null,
      durationMs: null,
      connected: false,
      // The ringing branch above owns the stale case; a recorded miss is a miss.
      stale: false,
    };
  }

  /* Picked up and never connected: say that, and show no duration. Printing
     "Voice call · 25 sec" here is the lie this status exists to remove. */
  if (entry.status === "failed") {
    return {
      title,
      status: "Couldn't connect",
      label: "Couldn't connect",
      direction,
      kind,
      tone: "danger",
      duration: null,
      durationMs: null,
      connected: false,
      stale: false,
    };
  }

  if (entry.status === "declined") {
    return {
      title,
      status: direction === "outgoing" ? "Declined" : "You declined",
      label: direction === "outgoing" ? "Call declined" : "You declined this call",
      direction,
      kind,
      tone: direction === "outgoing" ? "danger" : "neutral",
      duration: null,
      durationMs: null,
      connected: false,
      stale,
    };
  }

  if (entry.status === "busy") {
    return {
      title,
      status: direction === "outgoing" ? "Busy" : "You were busy",
      label: direction === "outgoing" ? "Busy — on another call" : "Call while you were busy",
      direction,
      kind,
      tone: "neutral",
      duration: null,
      durationMs: null,
      connected: false,
      stale,
    };
  }

  /* Cancelled before pick-up. Not a decline (nobody refused) and not a miss
     (the ring never ran out) — the caller ended it, and both sides are told
     that plainly instead of being handed the wrong story. */
  return {
    title,
    status: "Cancelled",
    label: "Cancelled call",
    direction,
    kind,
    tone: "neutral",
    duration: null,
    durationMs: null,
    connected: false,
    stale,
  };
}

/** Whether the viewer may tap "Call back" on this row. */
export function canCallBack(entry: CallEntryInfo, viewerId: string, isFriend: boolean): boolean {
  // Only an unanswered call FROM the other person is a callback offer, and
  // only inside an accepted friendship (the server also refuses otherwise —
  // start_call_log re-checks every rule; this only decides whether to render).
  if (!isFriend) return false;
  if (entry.caller_id === viewerId) return false;
  return ["missed", "expired", "canceled", "declined", "failed"].includes(entry.status);
}

/**
 * What the seven-day rule would say about a call back, or null when it is
 * open. Structural (not `CallGate`) so this module stays pure and testable:
 * `useCallGate`'s object satisfies it as-is.
 *
 * The rule is the server's — start_call_log raises WH100 and refuses. This is
 * the sentence the card repeats so the lock has a reason, and so a notification
 * action that cannot dial says why instead of doing nothing.
 */
export type CallBackGate = {
  eligible: boolean;
  currentRun: number;
  requiredDays: number;
  mutualToday?: boolean;
  /** Absent on an older server: absent keeps the historical streak wording. */
  membershipCalls?: boolean;
} | null;

/**
 * The one sentence a locked call offers.
 *
 * Since 2026-11-18 calls are a membership benefit and the earned 7-day streak
 * no longer admits one, so the honest sentence is the upgrade. The streak
 * wording survives only for an answer from a server that has not been migrated
 * yet — pretending the upgrade is the reason there would be a lie.
 */
export const CALLS_MEMBERSHIP_REQUIRED =
  "Voice calls are included with Premium and Gold.";

export function callBackRestriction(gate: CallBackGate): string | null {
  if (!gate || gate.eligible) return null;
  if (gate.membershipCalls === false) return CALLS_MEMBERSHIP_REQUIRED;
  const run = Math.max(0, Math.min(gate.currentRun, gate.requiredDays));
  const today = gate.mutualToday ? " Today already counts for both of you." : "";
  return `Calls are included with Premium and Gold, or unlock after ${gate.requiredDays} mutual chat days — ${run} of ${gate.requiredDays} so far.${today}`;
}

/** A compact clock label for the card's meta line. */
export function callEntryClock(iso: string, locale?: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  return at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

/** The full record, for the card's details panel. All times are the server's. */
export function describeCallDetails(entry: CallEntryInfo, viewerId: string, now: number = Date.now()) {
  const view = describeCallEntry(entry, viewerId, now);
  const stamp = (iso?: string | null) => {
    if (!iso) return null;
    const at = new Date(iso);
    return Number.isNaN(at.getTime())
      ? null
      : at.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  };
  return {
    title: view.title,
    outcome: view.status,
    direction: view.direction,
    startedAt: stamp(entry.started_at),
    answeredAt: stamp(entry.answered_at),
    endedAt: stamp(entry.ended_at),
    duration: view.duration,
    connected: view.connected,
  };
}
