/**
 * THE HINT-UNLOCK CEREMONY — behavioural specification.
 *
 * One choreographed ~30-second presentation, shared word-for-word and
 * millisecond-for-millisecond between Whisper Web and Whisper Native. The
 * block between the SPEC markers is byte-identical in both repos' copies
 * (`lib/hintCeremony.ts` and `whisper-native/lib/hintCeremony.ts`) and
 * `tests/hint-ceremony-parity.test.mjs` fails the suite if either side drifts.
 *
 * Rules both platforms enforce:
 *  - the real hint stays concealed until BOTH the clock has reached
 *    CEREMONY_REVEAL_AT_MS AND the backend unlock has confirmed success;
 *  - if the backend is still in flight when the celebration is due, the
 *    presentation holds at the last analysis message instead of announcing a
 *    success it cannot prove;
 *  - a backend error aborts into the failure panel — no confetti, no reveal;
 *  - reduced-motion preferences collapse the ceremony to a calm, short fade
 *    that still waits for the backend before revealing anything.
 */

/* CEREMONY_SPEC_START */
export const CEREMONY_TOTAL_MS = 30000;
export const CEREMONY_CELEBRATE_AT_MS = 22000;
export const CEREMONY_REVEAL_AT_MS = 26000;
/** Just before the celebration: the hold point while the backend is in flight. */
export const CEREMONY_HOLD_AT_MS = 21000;
export const CEREMONY_REDUCED_MS = 1200;

export const CEREMONY_PHASES = [
  { id: "init", start: 0, end: 4000, messages: ["Establishing secure connection..."] },
  { id: "decrypt", start: 4000, end: 10000, messages: ["Decrypting anonymous signal...", "Processing encrypted clue..."] },
  { id: "trace", start: 10000, end: 16000, messages: ["Tracing location clues...", "Analyzing available hint data..."] },
  { id: "analyze", start: 16000, end: 22000, messages: ["Cross-checking available clues...", "Preparing your hint...", "Finalizing secure reveal..."] },
  { id: "celebrate", start: 22000, end: 26000, messages: ["Hint successfully unlocked!"] },
  { id: "reveal", start: 26000, end: 30000, messages: [] },
] as const;

export type CeremonyPhaseId = (typeof CEREMONY_PHASES)[number]["id"];
/* CEREMONY_SPEC_END */

export function ceremonyPhaseAt(elapsedMs: number): (typeof CEREMONY_PHASES)[number] {
  for (const phase of CEREMONY_PHASES) {
    if (elapsedMs < phase.end) return phase;
  }
  return CEREMONY_PHASES[CEREMONY_PHASES.length - 1];
}

/** Evenly rotate a phase's status messages so copy transitions feel alive. */
export function ceremonyMessageAt(elapsedMs: number): string {
  const phase = ceremonyPhaseAt(elapsedMs);
  if (phase.messages.length === 0) return "Hint successfully unlocked!";
  const span = (phase.end - phase.start) / phase.messages.length;
  const index = Math.min(phase.messages.length - 1, Math.floor((elapsedMs - phase.start) / span));
  return phase.messages[index];
}
