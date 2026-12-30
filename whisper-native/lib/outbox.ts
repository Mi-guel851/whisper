import { beginObserveTiming, recordObserveEvent } from "./observeBridge";
import { useEffect, useState } from "react";
import { AppState } from "react-native";
import {
  beginSync,
  endSync,
  isOnline,
  isTransportError,
  onForeground,
  onReconnect,
  checkConnectionNow,
  reportUnreachable,
} from "./net";
import { readOutboxRows, writeOutboxRow, deleteOutboxRow, acknowledgeOutboxRow } from "./localFirst/outboxStore";
import { localAccount, onLocalAccountChange } from "./localFirst/account";
import type { LocalImage } from "./uploads";
import type { VoiceRecording } from "./types";
export type OutboxEntry = {
  id: string;
  conversationId: string;
  senderId: string;
  content: string;
  replyToId: string | null;
  createdAt: number;
  attempts: number;
  error?: string | null;
  nextAttemptAt?: number;
  retryOnReconnect?: boolean;
  state?: "pending" | "waiting" | "uploading" | "sending" | "failed";
  kind?: "text" | "voice" | "photo" | "sticker" | "reaction" | "read" | "whisper-read";
  recording?: VoiceRecording;
  image?: LocalImage;
  quality?: "standard" | "hd";
  uploadedPhoto?: import("./uploads").UploadedAsset;
  mediaUrl?: string;
  mediaWidth?: number | null;
  mediaHeight?: number | null;
  viewOnce?: boolean;
  voiceCommitAttempted?: boolean;
  targetId?: string;
  emoji?: string | null;
  stagingId?: string;
};
export type OutboxSender = (
  entry: OutboxEntry
) => Promise<{ ok: true; messageId: string } | { ok: false; error: string; retryable?: boolean }>;
let entries: OutboxEntry[] = [];
// Visible immediately, but never eligible to transmit until the durable write succeeds.
const enqueuing = new Map<string, { row: OutboxEntry; task: Promise<void> }>();
const deleting = new Map<string, Promise<void>>();
const deleteKey = (row: Pick<OutboxEntry, "senderId" | "id">) => `${row.senderId}:${row.id}`;
let outboxAccount: string | null = null;
let loadedFor: string | null = null;
let loading: Promise<void> | null = null;
let flushing = false;
let resuming = false;
let reconnectRequested = false;
let running = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastError: string | null = null;
const listeners = new Set<() => void>(),
  senders: OutboxSender[] = [];
const backgroundSenders = new WeakSet<OutboxSender>();
const emit = () => {
  for (const listener of listeners) listener();
};
function currentOwner() {
  const owner = outboxAccount ?? localAccount();
  return owner && owner === localAccount() ? owner : null;
}
export function setOutboxAccount(owner: string | null) {
  if (owner === outboxAccount) return;
  outboxAccount = owner;
  entries = [];
  enqueuing.clear();
  loadedFor = null;
  loading = null;
  emit();
  if (owner)
    void loadOutbox()
      .then(kickOutbox)
      .catch(() => {});
}
onLocalAccountChange(() => {
  if (localAccount() !== outboxAccount) setOutboxAccount(localAccount());
  if (!localAccount() && timer) {
    clearTimeout(timer);
    timer = null;
  }
});
export async function loadOutbox() {
  const owner = currentOwner();
  if (!owner) return;
  if (loadedFor === owner) return;
  if (loading) return loading;
  const task = readOutboxRows(owner).then((rows) => {
    if (currentOwner() !== owner) return;
    const merged = new Map(rows.map(row => [row.id, row]));
    for (const pending of enqueuing.values()) if (pending.row.senderId === owner && !merged.has(pending.row.id)) merged.set(pending.row.id, pending.row);
    entries = [...merged.values()].sort((a, b) => a.createdAt - b.createdAt);
    loadedFor = owner;
    emit();
  });
  loading = task;
  try {
    await task;
  } finally {
    if (loading === task) loading = null;
  }
}
const EMPTY_OUTBOX: OutboxEntry[] = [];
export const getOutbox = () => (currentOwner() ? entries : EMPTY_OUTBOX);
export const outboxFor = (id: string) => getOutbox().filter((row) => row.conversationId === id);
export const isQueued = (id: string) => getOutbox().some((row) => row.id === id);
export const getLastOutboxError = () => lastError;
export function subscribeOutbox(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function useOutbox() {
  const [version, setVersion] = useState(0);
  useEffect(() => {
    void loadOutbox().catch(() => {});
    return subscribeOutbox(() => setVersion((v) => v + 1));
  }, []);
  void version;
  return getOutbox();
}
export function enqueue(
  entry: Omit<OutboxEntry, "attempts" | "createdAt"> & { createdAt?: number }
): Promise<void> {
  if (entry.senderId !== currentOwner()) return Promise.reject(new Error("Sign in to queue this message."));
  const existing = enqueuing.get(entry.id);
  if (existing) return existing.task;
  if (entries.some(old => old.id === entry.id)) return Promise.resolve();
  const row: OutboxEntry = { ...entry, createdAt: entry.createdAt ?? Date.now(), attempts: 0, error: null, state: "pending", nextAttemptAt: 0 };
  const pending = { row, task: Promise.resolve() };
  pending.task = Promise.resolve().then(async () => {
    await loadOutbox();
    if (currentOwner() !== row.senderId || enqueuing.get(row.id) !== pending) throw new Error("Account changed before saving this message.");
    if (entries.find(item => item.id === row.id) !== row) return;
    await writeOutboxRow(row.senderId, row);
  }).catch(error => {
    if (currentOwner() === row.senderId && enqueuing.get(row.id) === pending) { entries = entries.filter(item => item !== row); emit(); }
    throw error;
  }).finally(() => {
    if (enqueuing.get(row.id) === pending) { enqueuing.delete(row.id); kickOutbox(); }
  });
  enqueuing.set(row.id, pending);
  entries = [...entries, row].sort((a, b) => a.createdAt - b.createdAt);
  emit();
  return pending.task;
}
export async function dequeue(id: string) {
  const owner = currentOwner(); if (!owner) return;
  const key = `${owner}:${id}`;
  const existing = deleting.get(key); if (existing) return existing;
  const task = Promise.resolve().then(async () => {
    // A user may remove the immediately visible bubble before its write finishes.
    await enqueuing.get(id)?.task.catch(() => {});
    if (currentOwner() !== owner) return;
    const row = entries.find(e => e.id === id); if (!row) return;
    await deleteOutboxRow(owner, id);
    if (currentOwner() !== owner) return;
    entries = entries.filter(e => e.id !== id); emit();
  }).finally(() => { if (deleting.get(key) === task) deleting.delete(key); kickOutbox(); });
  deleting.set(key, task);
  return task;
}
export async function clearConversationOutbox(id: string) {
  await loadOutbox();
  for (const row of outboxFor(id)) await dequeue(row.id);
}
export async function clearOutbox() {
  await loadOutbox();
  for (const row of getOutbox()) await dequeue(row.id);
}
async function update(row: OutboxEntry) {
  await writeOutboxRow(row.senderId, row);
  if (currentOwner() !== row.senderId) return;
  entries = entries.map((e) => (e.id === row.id ? row : e));
  emit();
}
export async function patchOutboxEntry(id:string,patch:Partial<OutboxEntry>){const row=getOutbox().find(entry=>entry.id===id);if(!row)return false;await update({...row,...patch,id:row.id,senderId:row.senderId,conversationId:row.conversationId});return true}
export async function retryOutboxEntry(id: string) {
  await loadOutbox();
  const row = getOutbox().find((e) => e.id === id);
  if (!row) return false;
  await update({ ...row, error: null, attempts: 0, nextAttemptAt: 0, state: "pending" });
  kickOutbox();
  return true;
}
export function retryDelay(attempt: number, random = Math.random) {
  return Math.round(Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6)) * (0.75 + random() * 0.5));
}
function schedule() {
  if (!running || timer || !currentOwner() || !isOnline() || AppState.currentState !== "active")
    return;
  const next = getOutbox()
    .filter((e) => !e.error && !enqueuing.has(e.id) && !deleting.has(deleteKey(e)))
    .reduce((time, e) => Math.min(time, e.nextAttemptAt ?? 0), Infinity);
  if (!Number.isFinite(next)) return;
  timer = setTimeout(() => {
    timer = null;
    kickOutbox();
  }, Math.max(50, next - Date.now()));
}
export async function flushOutbox(send: OutboxSender) {
  if (
    flushing || resuming ||
    !isOnline() ||
    !currentOwner() ||
    (AppState.currentState !== "active" && !backgroundSenders.has(send))
  )
    return { sent: 0, failed: 0 };
  await loadOutbox();
  if (flushing) return { sent: 0, failed: 0 };
  const observed = beginObserveTiming();
  flushing = true;
  beginSync();
  const owner = currentOwner();
  let sent = 0,
    failed = 0;
  const waitingConversations=new Set<string>();
  try {
    for (const entry of [...getOutbox()]) {
      if (currentOwner() !== owner || !isOnline()) break;
      /* A failed head blocks its own conversation (FIFO: later entries must
         not overtake it), never the whole queue. */
      if (entry.error) { waitingConversations.add(entry.conversationId); continue; }
      if (enqueuing.has(entry.id) || deleting.has(deleteKey(entry))) { waitingConversations.add(entry.conversationId); continue; }
      if(waitingConversations.has(entry.conversationId))continue;
      if ((entry.nextAttemptAt ?? 0) > Date.now()) {waitingConversations.add(entry.conversationId);continue;}
      await update({
        ...entry,
        state: entry.kind === "photo" || entry.kind === "voice" ? "uploading" : "sending",
      });
      let result: Awaited<ReturnType<OutboxSender>>;
      try {
        result = await send(entry);
      } catch (error) {
        result = {
          ok: false,
          error: isTransportError(error)
            ? "Network send interrupted."
            : error instanceof Error
            ? error.message
            : "Unable to send this message.",
          retryable: isTransportError(error),
        };
      }
      if (currentOwner() !== owner) break;
      if (result.ok) {
        await acknowledgeOutboxRow(entry.senderId,entry.id,result.messageId);
        entries=entries.filter(row=>row.id!==entry.id);emit();
        sent++;
        lastError = null;
        continue;
      }
      lastError = result.error;
      /* Transport failures are not the message's fault and must not exhaust
         the 8-attempt cap: a long offline stretch would otherwise turn
         queued messages permanently "failed". Only server-answered
         retryable failures count toward the cap. */
      const transport = !isOnline() || isTransportError(result.error);
      const attempts = transport ? entry.attempts : entry.attempts + 1;
      const retryable =
        result.retryable ??
        (transport ||
          /network|fetch|timeout|offline|temporarily|503|502|429|socket/i.test(result.error));
      if (retryable && (transport || attempts < 8)) {
        await update({
          ...entry,
          attempts,
          state: "waiting",
          retryOnReconnect: transport,
          nextAttemptAt: Date.now() + retryDelay(attempts + 1),
          error: null,
        });
        if (transport) {
          reportUnreachable(new TypeError("Network send interrupted."));
          /* The transport is down for everyone: stop, preserving order. */
          break;
        }
        /* A server-answered retryable failure (429/503/…) blocks only its
           own conversation; other conversations keep sending. */
        waitingConversations.add(entry.conversationId);
        continue;
      }
      failed++;
      waitingConversations.add(entry.conversationId);
      await update({ ...entry, attempts, state: "failed", error: result.error, nextAttemptAt: 0 });
    }
  } finally {
    flushing = false;
    endSync();
    recordObserveEvent(
      "whisper.outbox",
      failed ? "rejected" : lastError ? "interrupted" : "completed",
      observed
    );
    if (reconnectRequested) void resumeWaitingOutbox().catch(() => {});
    else schedule();
  }
  return { sent, failed };
}
export function registerOutboxSender(
  sender: OutboxSender,
  options?: { allowBackground?: boolean }
) {
  if (options?.allowBackground) backgroundSenders.add(sender);
  senders.push(sender);
  if (running) kickOutbox();
  return () => {
    const i = senders.lastIndexOf(sender);
    if (i >= 0) senders.splice(i, 1);
  };
}
export function kickOutbox() {
  const sender = senders.at(-1);
  if (
    sender &&
    currentOwner() &&
    isOnline() &&
    (AppState.currentState === "active" || backgroundSenders.has(sender))
  )
    void flushOutbox(sender).catch(() => {
      lastError = "Could not access your pending messages. Please retry.";
    });
}
export async function resumeWaitingOutbox() {
  if (!isOnline()) return;
  if (flushing || resuming) { reconnectRequested = true; return; }
  resuming = true;
  reconnectRequested = false;
  try {
    await loadOutbox();
    const owner = currentOwner();
    for (const row of getOutbox()) {
      if (currentOwner() !== owner) return;
      /* Connectivity is new evidence: a row that was waiting on it starts
         its attempt budget fresh, so offline time can never strand it. */
      if (!row.error && row.state === "waiting" && row.retryOnReconnect !== false && !enqueuing.has(row.id)) await update({ ...row, nextAttemptAt: 0, attempts: 0 });
    }
  } finally { resuming = false; kickOutbox(); }
}
export function startOutbox() {
  if (running) return () => {};
  running = true;
  const reconnect = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    // Connectivity is new evidence; an old transport backoff must not delay it.
    void resumeWaitingOutbox().catch(() => { lastError = "Could not resume your pending messages."; });
  };
  const stops = [
    onReconnect(reconnect),
    onForeground(() => {
      void resumeWaitingOutbox().catch(() => {});
      void checkConnectionNow();
    }),
  ];
  const app = AppState.addEventListener("change", (state) => {
    if (state === "active") void resumeWaitingOutbox().catch(() => {});
  });
  kickOutbox();
  return () => {
    running = false;
    for (const stop of stops) stop();
    app.remove();
    if (timer) clearTimeout(timer);
    timer = null;
  };
}
