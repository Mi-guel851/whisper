import { kvGetAsync, kvSetAsync } from "./storage";
import { useEffect, useState } from "react";

import { beginSync, endSync, isOnline, isTransportError, onForeground, onReconnect } from "./net";
import { beginObserveTiming, recordObserveEvent } from "./observeBridge";

/**
 * THE OUTBOX — messages written while offline, sent when the connection returns.
 *
 * WHAT IT IS NOT
 *
 * It is not a second message store. The message the user typed is shown from
 * the normal transcript array with `pending: true` on it, exactly where it will
 * stay once the server confirms it — the outbox only owns the *retry*. That
 * keeps one source of truth for what is on screen, and means the reconciliation
 * below is a field update rather than a list splice.
 *
 * THE THREE STATES A ROW CAN BE IN
 *
 *   pending — queued or in flight. A clock glyph (the WhatsApp convention).
 *   sent    — the server returned a row; the local row is replaced by it.
 *   failed  — the server *answered* with a refusal (blocked, paywalled, RLS).
 *             Never dropped silently: the bubble keeps the text and offers
 *             Retry, because the alternative is losing something the user
 *             wrote.
 *
 * ORDERING
 *
 * Entries carry their creation time and are flushed oldest-first, so a
 * conversation read back after a reconnect is in the order it was written. Each
 * entry keeps its own client id, which is what the send callback returns and
 * what the screen uses to find the row to update — no positional matching, so a
 * realtime insert arriving from another device cannot shuffle the wrong row.
 */

export type OutboxEntry = {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  replyToId: string | null;
  createdAt: number;
  attempts: number;
  /**
   * The server's refusal for this entry, or absent/null while it is merely
   * queued. A refused entry is KEPT — it is not a retry candidate any more
   * (retrying a policy refusal forever is a loop, not a queue), but it stays
   * on the bubble with a Retry so the words are never silently lost.
   */
  error?: string | null;
};

const STORAGE_KEY = "whisper-outbox-v1";

let entries: OutboxEntry[] = [];
/* The account whose queued messages may be sent right now. Null while signed out
   or before the session is known, so nothing is sent until it is. */
let outboxAccount: string | null = null;
let loaded = false;
let flushing = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

async function persist() {
  try {
    await kvSetAsync(STORAGE_KEY, JSON.stringify(entries));
  } catch (error) {
    console.warn("[outbox] persist failed:", error);
  }
}

export async function loadOutbox(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await kvGetAsync(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as OutboxEntry[];
      if (Array.isArray(parsed)) entries = parsed;
    }
  } catch {}
  emit();
}

/** Set on sign-in, cleared on sign-out. Only this account's entries are sent. */
export function setOutboxAccount(userId: string | null): void {
  outboxAccount = userId;
}

export function getOutbox(): OutboxEntry[] {
  return entries;
}

export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The queue for one conversation, oldest first. */
export function outboxFor(conversationId: string): OutboxEntry[] {
  return entries.filter((entry) => entry.conversationId === conversationId);
}

export function isQueued(id: string): boolean {
  return entries.some((entry) => entry.id === id);
}

export async function enqueue(entry: Omit<OutboxEntry, "attempts" | "createdAt"> & { createdAt?: number }) {
  const row: OutboxEntry = { ...entry, createdAt: entry.createdAt ?? Date.now(), attempts: 0, error: null };
  entries = [...entries, row].sort((a, b) => a.createdAt - b.createdAt);
  await persist();
  emit();
}

export async function dequeue(id: string) {
  const next = entries.filter((entry) => entry.id !== id);
  if (next.length === entries.length) return;
  entries = next;
  await persist();
  emit();
}

export async function clearConversationOutbox(conversationId: string) {
  const next = entries.filter((entry) => entry.conversationId !== conversationId);
  if (next.length === entries.length) return;
  entries = next;
  await persist();
  emit();
}

/**
 * Puts a refused entry back in the queue.
 *
 * The user tapped Retry on the bubble, which is the only thing that may undo a
 * refusal — the flush itself never retries one, so a blocked or paywalled
 * message cannot spin against the server. Returns whether the entry existed.
 */
export async function retryOutboxEntry(id: string): Promise<boolean> {
  const index = entries.findIndex((entry) => entry.id === id);
  if (index < 0) return false;
  const next = [...entries];
  next[index] = { ...next[index], error: null, attempts: 0 };
  entries = next;
  await persist();
  emit();
  return true;
}

export async function clearOutbox() {
  entries = [];
  await persist();
  emit();
}

/**
 * Sends one queued message.
 *
 * The sender is injected rather than imported so this module has no dependency
 * on the message API and stays trivially testable — and so the conversation
 * screen's own `sendMessage` (with its reply threading and media handling) is
 * the only writer.
 */
export type OutboxSender = (entry: OutboxEntry) => Promise<{ ok: true; messageId: string } | { ok: false; error: string }>;

let lastError: string | null = null;

export function getLastOutboxError(): string | null {
  return lastError;
}

/**
 * Drains the queue, oldest first.
 *
 * A transport failure stops the flush and leaves the rest queued — trying the
 * following nine messages against a dead radio just burns battery and produces
 * nine identical failures. A server *refusal* is recorded and that entry is
 * dropped from the retry loop (the screen shows Retry on its bubble), because
 * retrying a policy refusal forever is not a queue, it is a loop.
 */
export async function flushOutbox(send: OutboxSender): Promise<{ sent: number; failed: number }> {
  if (flushing) return { sent: 0, failed: 0 };
  if (!isOnline()) return { sent: 0, failed: 0 };
  await loadOutbox();
  if (entries.length === 0) return { sent: 0, failed: 0 };

  const observeStartedAt = beginObserveTiming();
  flushing = true;
  beginSync();
  let sent = 0;
  let failed = 0;
  let interrupted = false;
  let finishedLoop = false;

  try {
    for (const entry of entries) {
      if (!isOnline()) {
        interrupted = true;
        break;
      }
      /* An entry is sent only by the account that wrote it. It is left queued,
         not refused: another account's session must never send it, and it must
         not be dropped as a refusal either, since it belongs to someone who may
         sign back in. */
      if (outboxAccount === null || entry.senderId !== outboxAccount) continue;

      /* A refused entry waits for the user, not for the next tick. It is never
         re-sent automatically; `retryOutboxEntry` is the only door back. */
      if (entry.error) continue;

      const result = await send(entry);
      if (result.ok) {
        sent += 1;
        await dequeue(entry.id);
        lastError = null;
        continue;
      }

      const transport = /network|fetch|timeout|offline|socket/i.test(result.error);
      if (transport) {
        // Still down. Leave this and everything after it queued.
        interrupted = true;
        lastError = result.error;
        break;
      }

      /* A real refusal. THE ENTRY STAYS. Dequeuing it here removed the only
         thing the transcript renders a queued message from, so a blocked or
         paywalled message vanished from the thread as if it had never been
         written — the exact silent loss the queue exists to prevent. Its error
         is persisted, both so the bubble can say "Not sent" and so a restart
         does not quietly try it again. */
      failed += 1;
      lastError = result.error;
      const index = entries.findIndex((row) => row.id === entry.id);
      if (index >= 0) {
        const next = [...entries];
        next[index] = { ...next[index], error: result.error, attempts: next[index].attempts + 1 };
        entries = next;
        await persist();
        emit();
      }
    }
    finishedLoop = true;
  } finally {
    flushing = false;
    endSync();
    recordObserveEvent(
      "whisper.outbox",
      interrupted || !finishedLoop ? "interrupted" : failed > 0 ? "rejected" : "completed",
      observeStartedAt
    );
  }

  return { sent, failed };
}

/** Re-renders the caller whenever the queue changes. */
export function useOutbox(): OutboxEntry[] {
  const [rows, setRows] = useState<OutboxEntry[]>(getOutbox);
  useEffect(() => {
    void loadOutbox();
    setRows(getOutbox());
    return subscribeOutbox(() => setRows(getOutbox()));
  }, []);
  return rows;
}

/**
 * THE SENDER STACK.
 *
 * WHY A STACK RATHER THAN ONE SLOT
 *
 * Two different things need to be the sender, and only one of them can win:
 *
 *   • the ROOT registers a plain sender at launch, so a message queued on the
 *     train is delivered while the user is somewhere else in the app — which is
 *     the entire point of "queued offline, delivered later";
 *   • a CONVERSATION registers a richer sender while it is open, because it can
 *     additionally drop the optimistic bubble and insert the server's row on the
 *     same frame, instead of waiting for the realtime echo.
 *
 * With a single slot, the conversation's cleanup on unmount reset the root's
 * registration to null and background delivery silently stopped. Last
 * registered wins; removal is by identity, so unmounting the thread restores the
 * root sender rather than clearing the registry.
 */
const senders: OutboxSender[] = [];

export function registerOutboxSender(sender: OutboxSender): () => void {
  senders.push(sender);
  return () => {
    const index = senders.lastIndexOf(sender);
    if (index >= 0) senders.splice(index, 1);
  };
}

function activeSender(): OutboxSender | null {
  return senders.length > 0 ? senders[senders.length - 1] : null;
}

/**
 * HOW LONG AFTER LAUNCH THE FIRST DRAIN MAY RUN.
 *
 * LAUNCH TRIAGE: this is AFTER-FIRST-FRAME work, not must-before-first-screen.
 * The queue belongs to a previous session and nobody is waiting on it, so it
 * must never compete with the launch — but it must also not wait for a
 * reconnect that will never come, which is what happened before: the network
 * layer opens a fresh session believing it is online, so a message queued
 * offline in the last session simply sat there until the radio dropped again.
 * 1.5s is past the launch floor's first frame and inside the splash floor the
 * product already has; the drain itself does nothing at all when the queue is
 * empty (`flushOutbox` returns before its first await).
 */
const FIRST_DRAIN_MS = 1_500;

/**
 * Starts the queue's three triggers: reconnecting after a drop, returning to
 * the foreground, and one deferred drain after a cold start.
 */
export function startOutbox(): () => void {
  void loadOutbox();
  const stopReconnect = onReconnect(() => {
    const sender = activeSender();
    if (!sender) return;
    void flushOutbox(sender);
  });
  /* A phone out of a pocket is not a reconnect: `onReconnect` deliberately
     stays quiet when the network never went down, so the resume path needs its
     own trigger. `kickOutbox` is a no-op when the queue is empty or we are
     offline, so this costs nothing on the resumes where there is no work. */
  const stopForeground = onForeground(() => kickOutbox());
  const firstDrain = setTimeout(() => kickOutbox(), FIRST_DRAIN_MS);
  return () => {
    stopReconnect();
    stopForeground();
    clearTimeout(firstDrain);
  };
}

/** Drains the queue now, if anything is waiting and a sender is registered. */
export function kickOutbox() {
  const sender = activeSender();
  if (!sender) return;
  void flushOutbox(sender);
}
