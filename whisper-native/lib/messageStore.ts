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

export const { saveTranscript, removeTranscriptMessages, reconcileCachedRange, clearTranscript } = store;
/** The transcript cache now hydrates 300 rows without changing the call shape
    every conversation screen and source-contract test already uses. */
export const loadTranscript = (conversationId: string, limit = 300) =>
  store.loadTranscript(conversationId, limit);
