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
let outboxAccount: string | null = null;
let loadedFor: string | null = null;
let loading: Promise<void> | null = null;
let flushing = false;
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
    entries = rows;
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
export async function enqueue(
  entry: Omit<OutboxEntry, "attempts" | "createdAt"> & { createdAt?: number }
) {
  await loadOutbox();
  if (entry.senderId !== currentOwner()) throw new Error("Sign in to queue this message.");
  const row: OutboxEntry = {
    ...entry,
    createdAt: entry.createdAt ?? Date.now(),
    attempts: 0,
    error: null,
    state: "pending",
    nextAttemptAt: 0,
  };
  // A duplicate Android notification action reuses the existing durable entry.
  if (entries.some((old) => old.id === row.id)) return;
  await writeOutboxRow(row.senderId, row);
  if (currentOwner() !== row.senderId) return;
  entries = [...entries, row].sort((a, b) => a.createdAt - b.createdAt);
  emit();
  kickOutbox();
}
export async function dequeue(id: string) {
  const row = entries.find((e) => e.id === id);
  if (!row || row.senderId !== currentOwner()) return;
  await deleteOutboxRow(row.senderId, id);
  if (currentOwner() !== row.senderId) return;
  entries = entries.filter((e) => e.id !== id);
  emit();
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
    .filter((e) => !e.error)
    .reduce((time, e) => Math.min(time, e.nextAttemptAt ?? 0), Infinity);
  if (!Number.isFinite(next)) return;
  timer = setTimeout(() => {
    timer = null;
    kickOutbox();
  }, Math.max(50, next - Date.now()));
}
export async function flushOutbox(send: OutboxSender) {
  if (
    flushing ||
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
      if (entry.error) continue;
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
      const attempts = entry.attempts + 1;
      const retryable =
        result.retryable ??
        (!isOnline() ||
          isTransportError(result.error) ||
          /network|fetch|timeout|offline|temporarily|503|502|429|socket/i.test(result.error));
      if (retryable && attempts < 8) {
        await update({
          ...entry,
          attempts,
          state: "waiting",
          nextAttemptAt: Date.now() + retryDelay(attempts),
          error: null,
        });
        if (isTransportError(result.error))
          reportUnreachable(new TypeError("Network send interrupted."));
        break;
      }
      failed++;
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
    schedule();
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
export function startOutbox() {
  if (running) return () => {};
  running = true;
  const reconnect = () => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    kickOutbox();
  };
  const stops = [
    onReconnect(reconnect),
    onForeground(() => {
      kickOutbox();
      void checkConnectionNow();
    }),
  ];
  const app = AppState.addEventListener("change", (state) => {
    if (state === "active") kickOutbox();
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
