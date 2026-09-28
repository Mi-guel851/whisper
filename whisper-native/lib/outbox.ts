import AsyncStorage from "@react-native-async-storage/async-storage";
import { useEffect, useState } from "react";

import { beginSync, endSync, isOnline, isTransportError, onReconnect } from "./net";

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
};

const STORAGE_KEY = "whisper-outbox-v1";

let entries: OutboxEntry[] = [];
let loaded = false;
let flushing = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

async function persist() {
  try {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch (error) {
    console.warn("[outbox] persist failed:", error);
  }
}

export async function loadOutbox(): Promise<void> {
  if (loaded) return;
  loaded = true;
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as OutboxEntry[];
      if (Array.isArray(parsed)) entries = parsed;
    }
  } catch {}
  emit();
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
  const row: OutboxEntry = { ...entry, createdAt: entry.createdAt ?? Date.now(), attempts: 0 };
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

  flushing = true;
  beginSync();
  let sent = 0;
  let failed = 0;

  try {
    for (const entry of entries) {
      if (!isOnline()) break;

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
        lastError = result.error;
        break;
      }

      // A real refusal. Count it, keep the row visible with Retry, move on.
      failed += 1;
      lastError = result.error;
      await dequeue(entry.id);
    }
  } finally {
    flushing = false;
    endSync();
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

export function startOutbox(): () => void {
  void loadOutbox();
  return onReconnect(() => {
    const sender = activeSender();
    if (!sender) return;
    void flushOutbox(sender);
  });
}

/** Drains the queue now, if anything is waiting and a sender is registered. */
export function kickOutbox() {
  const sender = activeSender();
  if (!sender) return;
  void flushOutbox(sender);
}
