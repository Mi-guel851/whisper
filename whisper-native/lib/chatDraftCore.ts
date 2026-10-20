/**
 * CHAT DRAFTS — pure contract.
 *
 * The web app keeps a half-written DM in the composer while the page is open
 * and loses it on navigation. On a phone that is much more visible: Android
 * Back, the Home gesture, a call arriving, or the process being reclaimed all
 * unmount the chat. "I typed a paragraph and it vanished" is not a messaging
 * app.
 *
 * This module owns the rules, `lib/chatDraft.ts` owns AsyncStorage, and the
 * conversation screen wires the two. Drafts are keyed by BOTH the account and
 * the conversation:
 *
 *   - by account, so one person's half-written message is never restored for
 *     the next person who signs in on the device;
 *   - by conversation, so a draft follows its thread and cannot appear in
 *     another one.
 *
 * The 5,000-character ceiling is the `direct_messages` check constraint
 * (`char_length(content) <= 5000`). A stored draft longer than that could
 * never be sent, so it is not restored.
 */

export const CHAT_DRAFT_MAX_CHARS = 5000;

export function chatDraftKey(userId: string, conversationId: string): string {
  return `whisper:chat-draft:v1:${userId}:${conversationId}`;
}

/**
 * The text worth storing, or `""` when there is nothing to keep.
 *
 * Whitespace-only input is not a draft — it is an empty composer that happens
 * to contain a space. A legacy oversized value is truncated rather than thrown
 * away, so an edit can still be recovered.
 */
export function sanitizeChatDraft(raw: unknown): string {
  if (typeof raw !== "string") return "";
  if (!raw.trim()) return "";
  return raw.length > CHAT_DRAFT_MAX_CHARS ? raw.slice(0, CHAT_DRAFT_MAX_CHARS) : raw;
}
