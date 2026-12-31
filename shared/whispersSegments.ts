/**
 * WHISPERS PAGE SEGMENTS — Inbox merged into Whispers (web + native).
 *
 * The dock is four tabs (Home / Discover / Whispers / Profile). The
 * Whispers page carries three segments in this order:
 *
 *   Whispers | Inbox | Alerts
 *
 * each with its own unread count; the Whispers tab badge is the sum.
 * This module is the pure policy both platforms share: segment order,
 * `?tab=` parsing, which segment a notification/deep link lands on, and
 * the smart default (newest unread wins; otherwise last-used; otherwise
 * Whispers).
 */

export type WhispersSegment = "whispers" | "inbox" | "alerts";

export const WHISPERS_SEGMENTS: readonly WhispersSegment[] = [
  "whispers",
  "inbox",
  "alerts",
] as const;

export const WHISPERS_SEGMENT_LABELS: Record<WhispersSegment, string> = {
  whispers: "Whispers",
  inbox: "Inbox",
  alerts: "Alerts",
};

/** Persisted last-used segment key (localStorage web, MMKV native). */
export const WHISPERS_SEGMENT_STORAGE_KEY = "whisper:activity-tab";

export function parseWhispersSegment(
  value: string | null | undefined
): WhispersSegment | null {
  return value === "whispers" || value === "inbox" || value === "alerts"
    ? value
    : null;
}

export type SegmentUnread = Record<WhispersSegment, number>;

/** Tab badge = every segment's unread combined. */
export function combinedWhispersBadge(unread: SegmentUnread): number {
  return WHISPERS_SEGMENTS.reduce(
    (sum, segment) => sum + Math.max(0, Math.floor(unread[segment] || 0)),
    0
  );
}

/**
 * Smart default segment.
 *
 * Explicit choice (deep link `?tab=`) always wins and is handled by the
 * caller before this. Otherwise: the segment holding the NEWEST unread
 * item opens first — that is the thing the reader came for. Segments
 * with unread but no known timestamp rank below timestamped ones (their
 * recency is unknown, not infinite). With nothing unread, the last-used
 * segment is restored; first ever open lands on Whispers.
 */
export function smartDefaultSegment(input: {
  unread: SegmentUnread;
  /** Epoch ms of the newest unread item per segment, when known. */
  newestUnreadAt?: Partial<Record<WhispersSegment, number | null>>;
  lastUsed?: WhispersSegment | null;
}): WhispersSegment {
  let best: WhispersSegment | null = null;
  let bestAt = -Infinity;
  for (const segment of WHISPERS_SEGMENTS) {
    if (!(input.unread[segment] > 0)) continue;
    const at = input.newestUnreadAt?.[segment];
    const rank = typeof at === "number" && Number.isFinite(at) ? at : -1;
    if (best === null || rank > bestAt) {
      best = segment;
      bestAt = rank;
    }
  }
  if (best) return best;
  return input.lastUsed ?? "whispers";
}

/**
 * Which segment a notification / deep link belongs to.
 * DM → Inbox (or straight to the chat when a conversation id rides
 * along — the caller handles that first); anonymous whisper → Whispers;
 * everything else the server told you → Alerts.
 */
export function segmentForNotificationKind(
  kind: string | null | undefined
): WhispersSegment {
  switch ((kind ?? "").toLowerCase()) {
    case "message":
    case "dm":
    case "direct_message":
    case "chat":
      return "inbox";
    case "whisper":
    case "anonymous_message":
    case "anonymous":
      return "whispers";
    default:
      return "alerts";
  }
}

/** Segment for a legacy route being aliased into the Whispers page. */
export function segmentForLegacyRoute(
  pathname: string | null | undefined
): WhispersSegment | null {
  if (!pathname) return null;
  const path = pathname.split("?")[0].split("#")[0];
  if (path === "/inbox" || path === "/dms" || path === "/chat" || path === "/chats") {
    return "inbox";
  }
  if (path === "/notifications" || path === "/whispers" || path === "/activity") {
    return "whispers";
  }
  if (path === "/alerts") return "alerts";
  return null;
}
