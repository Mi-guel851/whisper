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
    return sanitizeChatDraft(await AsyncStorage.getItem(chatDraftKey(userId, conversationId)));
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
    const key = chatDraftKey(userId, conversationId);
    const value = sanitizeChatDraft(text);
    if (!value) {
      await AsyncStorage.removeItem(key);
      return;
    }
    await AsyncStorage.setItem(key, value);
  } catch {
    /* The in-memory draft is still correct for this visit. */
  }
}
