"use client";

/**
 * WhatsApp-style delivery ticks. Small on purpose.
 *
 * On an outgoing bubble the ink comes from `--chat-tick` / `--chat-tick-read`,
 * which are chosen to clear every purchased fill (near-white and warm gold on
 * the dark ramps, indigo and brown on the light ones). A fixed purple tick
 * vanished into violet, and a grey tick vanished into the darker ramps.
 * Outside a bubble the variables are unset, so the inbox row keeps its own ink.
 */
export default function MessageTicks({
  deliveredAt,
  readAt,
}: {
  deliveredAt: string | null;
  readAt: string | null;
}) {
  /* Inside an outgoing bubble these resolve to a colour that clears every
     purchased fill. Outside one (the inbox row) they fall back to the row's
     own ink, so a list tick is not forced white. */
  const sent = "var(--chat-tick, currentColor)";
  const read = "var(--chat-tick-read, var(--theme-accent-purple))";

  // Two warm ticks — read. Distinct from delivered, and not a hue the bubble uses.
  if (readAt) {
    return (
      <span className="chat-ticks inline-flex items-center">
        <svg width="16" height="10" viewBox="0 0 18 11" fill="none" aria-label="Read">
          <path d="M1 5.5L5 9.5L13 1.5" stroke={read} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M5 5.5L9 9.5L17 1.5" stroke={read} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }

  // Two ticks — delivered, not yet read.
  if (deliveredAt) {
    return (
      <span className="chat-ticks inline-flex items-center">
        <svg width="16" height="10" viewBox="0 0 18 11" fill="none" aria-label="Delivered">
          <path d="M1 5.5L5 9.5L13 1.5" stroke={read} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M5 5.5L9 9.5L17 1.5" stroke={sent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }

  // One tick — sent, not yet delivered.
  return (
    <span className="chat-ticks inline-flex items-center">
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-label="Sent">
        <path d="M1 5L4 8L9 1.5" stroke={sent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}
