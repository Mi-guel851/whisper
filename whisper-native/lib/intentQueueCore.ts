/**
 * THE INTENT QUEUE — pure core. No storage, no React, no network.
 *
 * WHAT AN INTENT IS
 *
 * A user's tap on a boolean control, recorded as the state they want:
 * "liked = true" on a post, not "toggle like". The difference is the whole
 * design. A toggle replayed after a reconnect can flip a state the user already
 * changed back, or flip it twice. A desired state replayed twice lands in the
 * same place, so retries and double-sends are harmless.
 *
 * Only desired-state operations may be queued. A server-side toggle (for
 * example `toggle_public_feed_save`) must NOT be queued, because replaying it
 * can flip the state twice. The shell refuses to queue a kind that has no
 * desired-state executor.
 *
 * COALESCING
 *
 * Taps on the same target coalesce: the second tap replaces the first's desired
 * state instead of adding a second entry. Like, unlike, like on a flaky link
 * sends one request for the final state, not three in order.
 *
 * SEQUENCE NUMBERS
 *
 * Every write gets a fresh `seq`. A sent intent is removed only if it is still
 * the newest one for its key. If the user tapped again while the first request
 * was in flight, the newer intent survives and is sent next.
 *
 * ROLLBACK
 *
 * A refusal (the server answered and said no) drops the intent and returns it,
 * so the caller can restore the server state, which is the opposite of the
 * refused desired state for a boolean. A refusal is not rolled back if a newer
 * intent for the same target is pending, because the screen should keep showing
 * what the user last asked for.
 *
 * A transport failure (offline, timeout) is not a refusal. Draining stops and
 * everything stays queued.
 */

export type Intent = {
  /** `kind` + owner + target. One live intent per key. */
  key: string;
  kind: string;
  targetId: string;
  /** The account that made the tap. Only this account's intents are sent. */
  ownerId: string;
  /** The boolean state the user asked for. */
  desired: boolean;
  seq: number;
  createdAt: number;
  attempts: number;
};

export type IntentQueue = Intent[];

export function intentKey(kind: string, ownerId: string, targetId: string): string {
  return `${kind}\u0000${ownerId}\u0000${targetId}`;
}

/** Returns a new queue. The input is never mutated. */
export function enqueueIntent(
  queue: IntentQueue,
  input: { kind: string; ownerId: string; targetId: string; desired: boolean; seq: number; now: number },
): IntentQueue {
  const key = intentKey(input.kind, input.ownerId, input.targetId);
  const existing = queue.find((intent) => intent.key === key);
  const next: Intent = {
    key,
    kind: input.kind,
    targetId: input.targetId,
    ownerId: input.ownerId,
    desired: input.desired,
    seq: input.seq,
    /* Keep the first tap's time, so the queue's order still means "first asked first". */
    createdAt: existing ? existing.createdAt : input.now,
    attempts: 0,
  };
  const rest = queue.filter((intent) => intent.key !== key);
  return [...rest, next].sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq);
}

/** Removes the intent only if it is still the one with this seq. */
export function settleIntent(queue: IntentQueue, key: string, seq: number): IntentQueue {
  return queue.filter((intent) => !(intent.key === key && intent.seq === seq));
}

export type IntentStore = {
  get(): IntentQueue;
  set(queue: IntentQueue): void;
};

export type DrainResult = {
  sent: Intent[];
  /** Server refusals. The intent is gone from the queue; the caller rolls back the screen. */
  refused: { intent: Intent; error: string; rollback: boolean }[];
  /** Transport failure stopped the drain. Everything from here stays queued. */
  stoppedOnTransport: boolean;
};

export type IntentExecutor = (intent: Intent) => Promise<void>;

/**
 * Sends one account's intents, oldest first, against a store.
 *
 * A transport failure stops the drain and leaves the rest queued, so a dead
 * radio does not produce a burst of identical failures. A refusal is recorded
 * and dropped, because retrying a policy refusal forever is a loop, not a queue.
 */
export async function drainIntents(
  store: IntentStore,
  execute: (intent: Intent) => Promise<void>,
  options: {
    ownerId: string;
    isOnline: () => boolean;
    isTransport: (error: unknown) => boolean;
    errorMessage: (error: unknown) => string;
  },
): Promise<DrainResult> {
  const result: DrainResult = { sent: [], refused: [], stoppedOnTransport: false };

  const pending = store
    .get()
    .filter((intent) => intent.ownerId === options.ownerId)
    .sort((a, b) => a.createdAt - b.createdAt || a.seq - b.seq);

  for (const snapshot of pending) {
    if (!options.isOnline()) {
      result.stoppedOnTransport = true;
      break;
    }

    try {
      await execute(snapshot);
      store.set(settleIntent(store.get(), snapshot.key, snapshot.seq));
      result.sent.push(snapshot);
    } catch (error) {
      if (options.isTransport(error)) {
        store.set(
          store.get().map((intent) =>
            intent.key === snapshot.key && intent.seq === snapshot.seq
              ? { ...intent, attempts: intent.attempts + 1 }
              : intent,
          ),
        );
        result.stoppedOnTransport = true;
        break;
      }

      /* A newer tap for the same target is still queued: that tap wins, so this
         refusal must not roll the screen back under the user's latest choice. */
      const newerPending = store
        .get()
        .some((intent) => intent.key === snapshot.key && intent.seq !== snapshot.seq);
      store.set(settleIntent(store.get(), snapshot.key, snapshot.seq));
      result.refused.push({
        intent: snapshot,
        error: options.errorMessage(error),
        rollback: !newerPending,
      });
    }
  }

  return result;
}
