import type * as SQLite from "expo-sqlite";
import type { DirectMessage } from "./types";
import { createMessageStore } from "./messageStoreCore";
let sqlite: typeof SQLite | null = null;
try { sqlite = require("expo-sqlite") as typeof SQLite; } catch {}
const stores = new Map<string, ReturnType<typeof createMessageStore>>();
function owned(owner: string | null) {
  if (!owner || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(owner)) return null;
  const key = owner.toLowerCase();
  let store = stores.get(key);
  if (!store) { store = createMessageStore(() => { if (!sqlite) throw new Error("Native SQLite unavailable"); return sqlite.openDatabaseAsync(`whisper-chat-${key}.db`); }); stores.set(key, store); }
  return store;
}
export const saveTranscript = (owner: string | null, id: string, rows: readonly DirectMessage[]) => owned(owner)?.saveTranscript(id, rows) ?? Promise.resolve();
export const loadTranscript = (owner: string | null, id: string, limit = 300) => owned(owner)?.loadTranscript(id, limit) ?? Promise.resolve(null);
export const loadTranscriptBefore = (owner: string | null, ...args: Parameters<ReturnType<typeof createMessageStore>["loadTranscriptBefore"]>) => owned(owner)?.loadTranscriptBefore(...args) ?? Promise.resolve([]);
export const removeTranscriptMessages = (owner: string | null, ...args: Parameters<ReturnType<typeof createMessageStore>["removeTranscriptMessages"]>) => owned(owner)?.removeTranscriptMessages(...args) ?? Promise.resolve();
export const reconcileCachedRange = (owner: string | null, ...args: Parameters<ReturnType<typeof createMessageStore>["reconcileCachedRange"]>) => owned(owner)?.reconcileCachedRange(...args) ?? Promise.resolve();
export const clearTranscript = (owner: string | null, id?: string) => owned(owner)?.clearTranscript(id) ?? Promise.resolve();
