/** Shared visual states; access/consumption stays in the existing claim APIs. */
export type ViewOnceKind = "photo" | "voice";
export const VIEW_ONCE_RING_DASH = "42 3 1 3 1 7";
export const VIEW_ONCE_NUMERAL_PATH = "M13.05 6.9v10.2h-2.1V9.75l-2.28 1.72V9.35l3.14-2.45h1.24zM9.75 17.1v-1.55h4.4V17.1H9.75z";
export function viewOncePresentation(kind: ViewOnceKind, state: { opened?: boolean; loading?: boolean; sending?: boolean } = {}) {
  const consumed = Boolean(state.opened && !state.loading && !state.sending);
  const label = state.sending ? "Sending…" : state.loading ? "Opening…" : consumed
    ? kind === "photo" ? "Opened" : "Played"
    : kind === "photo" ? "Photo" : "Voice message";
  return { label, consumed, accessibilityLabel: consumed
    ? kind === "photo" ? "Opened photo" : "Voice message played once"
    : `${kind === "photo" ? "Photo" : "Voice message"}, view once` };
}

const INCOMING_CORNERS = { borderTopLeftRadius: 4, borderTopRightRadius: 12, borderBottomRightRadius: 12, borderBottomLeftRadius: 12 } as const;
const OUTGOING_CORNERS = { borderTopLeftRadius: 12, borderTopRightRadius: 4, borderBottomRightRadius: 12, borderBottomLeftRadius: 12 } as const;
/** A compact rounded rectangle with a tighter corner on the sender's side. */
export function viewOnceCorners(outgoing: boolean) { return outgoing ? OUTGOING_CORNERS : INCOMING_CORNERS; }
