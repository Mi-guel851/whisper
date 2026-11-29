import { withAccountDb } from "./localFirst/database";
import AsyncStorage from "@react-native-async-storage/async-storage";

import { chatDraftKey, sanitizeChatDraft } from "./chatDraftCore";

/**
 * Persisted per-conversation message drafts.
 *
 * Reads and writes never throw: AsyncStorage can be unavailable during a
 * device-storage event, and a failed draft save must not stop a message being
 * typed or sent. The composer also keeps the live value in memory, so a write
 * failure only costs the draft at the next cold start.
 */

export async function loadChatDraft(
  userId: string | null | undefined,
  conversationId: string | null | undefined
): Promise<string> {
  if (!userId || !conversationId) return "";
  try {
    return await withAccountDb(userId,async db=>{
      const row=await db.getFirstAsync<{body:string}>("SELECT body FROM drafts WHERE conversation_id=?",[conversationId]);
      if(row)return sanitizeChatDraft(row.body);
      const old=sanitizeChatDraft(await AsyncStorage.getItem(chatDraftKey(userId,conversationId)));
      if(old)await db.runAsync("INSERT OR REPLACE INTO drafts(conversation_id,body,updated_at) VALUES(?,?,?)",[conversationId,old,Date.now()]);return old;
    });
  } catch {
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
    const value=sanitizeChatDraft(text);
    await withAccountDb(userId,async db=>{
      await db.runAsync("INSERT OR REPLACE INTO drafts(conversation_id,body,updated_at) VALUES(?,?,?)",[conversationId,value,Date.now()]);
    });
  } catch {
    /* The in-memory draft is still correct for this visit. */
  }
}
