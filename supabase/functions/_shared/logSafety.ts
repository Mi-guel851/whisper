/**
 * WHAT A SENDER MAY WRITE INTO ITS LOG.
 *
 * Every one of these functions is invoked with a `record` — the notification
 * row, the message row, the request — and for a direct message that record
 * contains the message body. `console.log(JSON.stringify(payload))` is how a
 * private message ends up in a log drain that outlives the conversation, and it
 * is the exact line that used to run in `notify-on-notification`.
 *
 * The rule: log the event's IDENTITY (kind, table, row id, route) and nothing
 * else. Identity is enough to answer the only questions an operator asks of a
 * delivery — "did it run", "for which row", "on which path" — and it cannot be
 * read back as somebody's words.
 *
 * Pure: no imports, no environment. Safe to unit-test from Node.
 */

export type IncomingDescription = {
  /** `cancel`, or absent for an ordinary row event. */
  action?: string;
  /** The table the database trigger fired on. */
  table?: string;
  /** INSERT / UPDATE. */
  event?: string;
  /** The notification row's own type (`message`, `friend_request`, …). */
  type?: string;
  /** The notification row's id — the same id the dispatch claim is keyed on. */
  id?: string;
  /** Whether a record travelled with the event at all. */
  hasRecord: boolean;
};

/** The loggable shape of one invocation. Never returns a title, body or metadata. */
export function describeIncoming(payload: unknown): IncomingDescription {
  if (!payload || typeof payload !== "object") return { hasRecord: false };
  const root = payload as Record<string, unknown>;
  const record =
    root.record && typeof root.record === "object" ? (root.record as Record<string, unknown>) : null;
  return {
    ...(typeof root.action === "string" ? { action: root.action } : {}),
    ...(typeof root.table === "string" ? { table: root.table } : {}),
    ...(typeof root.type === "string" ? { event: root.type } : {}),
    ...(record && typeof record.type === "string" ? { type: record.type } : {}),
    ...(record && typeof record.id === "string" ? { id: record.id } : {}),
    hasRecord: record !== null,
  };
}

/** One log line for an invocation, built only from `describeIncoming`. */
export function incomingLogLine(scope: string, payload: unknown): string {
  const described = describeIncoming(payload);
  return `${scope} event:${described.event ?? described.action ?? "-"} table:${described.table ?? "-"} type:${
    described.type ?? "-"
  } id:${described.id ?? "-"}`;
}
