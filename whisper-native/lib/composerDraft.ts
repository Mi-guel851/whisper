import AsyncStorage from "@react-native-async-storage/async-storage";

import {
  type ComposerDraft,
  draftKey,
  isDraftWorthSaving,
  parseComposerDraft,
} from "./composerDraftCore";

/** Reads this account's draft. A read failure or corrupt value is no draft. */
export async function loadComposerDraft(userId: string): Promise<ComposerDraft | null> {
  try {
    const raw = await AsyncStorage.getItem(draftKey(userId));
    return raw ? parseComposerDraft(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Saves the draft, or removes it when the text is empty. Failure is silent: the composer keeps the text in memory. */
export async function saveComposerDraft(userId: string, draft: ComposerDraft): Promise<void> {
  try {
    if (!isDraftWorthSaving(draft.body)) {
      await AsyncStorage.removeItem(draftKey(userId));
      return;
    }
    await AsyncStorage.setItem(draftKey(userId), JSON.stringify(draft));
  } catch {
    /* Not persisted this time. */
  }
}

export async function clearComposerDraft(userId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(draftKey(userId));
  } catch {
    /* Nothing to clear if storage is unavailable. */
  }
}
