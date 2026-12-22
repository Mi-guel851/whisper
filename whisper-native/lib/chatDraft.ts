import { withAccountDb } from "./localFirst/database";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { chatDraftKey, sanitizeChatDraft } from "./chatDraftCore";

/** Account-isolated SQLite drafts; legacy reads never hold the database queue. */
export async function loadChatDraft(
  userId: string | null | undefined,
  conversationId: string | null | undefined
): Promise<string> {
  if (!userId || !conversationId) return "";
  try {
    const row = await withAccountDb(userId, db => db.getFirstAsync<{ body: string }>(
      "SELECT body FROM drafts WHERE conversation_id=?", [conversationId]
    ));
    if (row) return sanitizeChatDraft(row.body);

    // AsyncStorage can be slow/unavailable. It must not hold the account's
    // serialized connection while inbox/transcript reads are queued behind it.
    const key = chatDraftKey(userId, conversationId);
    const legacy = sanitizeChatDraft(await AsyncStorage.getItem(key));
    const restored = await withAccountDb(userId, async db => {
      // A keystroke can save a newer draft during the legacy read. Never
      // overwrite it with migration data (including an empty legacy value).
      await db.runAsync("INSERT OR IGNORE INTO drafts(conversation_id,body,updated_at) VALUES(?,?,?)", [conversationId, legacy, Date.now()]);
      const saved = await db.getFirstAsync<{ body: string }>("SELECT body FROM drafts WHERE conversation_id=?", [conversationId]);
      return sanitizeChatDraft(saved?.body);
    });
    // Only remove the plaintext predecessor after a successful durable import.
    void AsyncStorage.removeItem(key).catch(() => console.warn("[draft] Could not remove the migrated draft."));
    return restored;
  } catch {
    console.warn("[draft] Saved draft unavailable; keeping the current composer.");
    return "";
  }
}

export async function saveChatDraft(
  userId: string | null | undefined,
  conversationId: string | null | undefined,
  text: string
): Promise<void> {
  if (!userId || !conversationId) return;
  try {
    const value = sanitizeChatDraft(text);
    await withAccountDb(userId, async db => {
      await db.runAsync("INSERT OR REPLACE INTO drafts(conversation_id,body,updated_at) VALUES(?,?,?)", [conversationId, value, Date.now()]);
    });
  } catch {
    console.warn("[draft] Could not save the draft; the composer remains available.");
  }
}
