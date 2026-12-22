/** The database is authoritative for the four-per-UTC-week quota across devices.
 * This foreground-only runner waits until eligible, then asks for an atomic claim.
 * A failed/missing RPC never falls back to the old per-login pop-up behaviour.
 */
export type FollowPromptDecision = { show: boolean; next_due_at: string; shown_count: number };
export const FOLLOW_APPEAR_DELAY_MS = 4_500;
export const FOLLOW_RETRY_MS = 5 * 60_000;
const MAX_WAIT_MS = 60 * 60_000;

export function followDecision(value: unknown): FollowPromptDecision {
  const row = Array.isArray(value) ? value[0] : value;
  if (!row || typeof row !== "object" || !("show" in row) || typeof row.show !== "boolean" ||
      !("next_due_at" in row) || typeof row.next_due_at !== "string" || !Number.isFinite(Date.parse(row.next_due_at)) ||
      !("shown_count" in row) || !Number.isInteger(row.shown_count) || Number(row.shown_count) < 0 || Number(row.shown_count) > 4) {
    throw new Error("Invalid follow prompt schedule response");
  }
  return row as FollowPromptDecision;
}

type Options = {
  claim: () => Promise<FollowPromptDecision>;
  eligible: () => boolean;
  show: () => void;
  settled: () => void;
  onError: (error: unknown) => void;
  now?: () => number;
  schedule?: (callback: () => void, delay: number) => () => void;
};
export function armFollowPrompt(options: Options): () => void {
  const now = options.now ?? Date.now;
  const schedule = options.schedule ?? ((callback, delay) => {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  });
  let stopped = false;
  let disarm: (() => void) | undefined;
  const arm = (delay: number) => { if (!stopped) disarm = schedule(() => { void run(); }, delay); };
  const run = async () => {
    if (stopped) return;
    if (!options.eligible()) {
      options.settled();
      arm(FOLLOW_RETRY_MS);
      return;
    }
    try {
      const decision = await options.claim();
      if (stopped) return;
      if (decision.show && options.eligible()) options.show();
      else options.settled();
      arm(Math.max(FOLLOW_APPEAR_DELAY_MS, Math.min(MAX_WAIT_MS, Date.parse(decision.next_due_at) - now())));
    } catch (error) {
      if (stopped) return;
      options.onError(error);
      options.settled();
      arm(FOLLOW_RETRY_MS);
    }
  };
  arm(FOLLOW_APPEAR_DELAY_MS);
  return () => { stopped = true; disarm?.(); };
}
