import * as SQLite from "expo-sqlite";

import { createMessageStore } from "./messageStoreCore";

/**
 * A row-level cache, not the source of truth for messages. The outbox and the
 * server remain authoritative; unavailable/old native modules fall back to
 * the existing MMKV blob and network. SQLite's async APIs keep database open,
 * reads, transactions and writes off the JS thread. The core serializes all
 * operations so a queued save cannot overtake a newer edit or deletion.
 */
const store = createMessageStore(() => SQLite.openDatabaseAsync("whisper.db"));

export const { saveTranscript, loadTranscriptBefore, removeTranscriptMessages, reconcileCachedRange, clearTranscript } = store;
/** Preserve the current native 300-row hydration budget. */
export const loadTranscript = (conversationId: string, limit = 300) =>
  store.loadTranscript(conversationId, limit);
