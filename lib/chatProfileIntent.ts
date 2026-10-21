/* A profile tool is a user's tap, not a URL command. Keep return actions
 * conversation- and account-scoped, short-lived, and one-use. In particular,
 * an external /chat/...?... link must never start a voice call. */
export type ChatProfileIntent = "search" | "pin" | "privacy" | "call";

/** In-memory navigation hint, not an identity/authorization cache. The chat
 * already verified this member. Only a public peer id travels to the next
 * screen: NEVER put a revealed display name, private profile or action here.
 * A direct link still has to load its membership from Supabase. */
const PREVIEW_TTL_MS = 30_000;
let preview: { conversationId: string; userId: string; peerId: string; at: number } | null = null;

export function rememberChatProfilePreview(conversationId: string, userId: string, peerId: string): void {
  preview = conversationId && userId && peerId ? { conversationId, userId, peerId, at: Date.now() } : null;
}

export function peekChatProfilePreview(conversationId: string, userId: string): string | null {
  const current = preview;
  if (!current || current.conversationId !== conversationId || current.userId !== userId ||
      Date.now() - current.at > PREVIEW_TTL_MS || Date.now() < current.at) return null;
  return current.peerId;
}

const INTENT_TTL_MS = 45_000;
let pending: { conversationId: string; userId: string; intent: ChatProfileIntent; at: number } | null = null;
// Did this tab enter the profile by pushing from this very conversation? Only
// then can the Back control use browser history; a deep link needs a fallback.
let entry: { conversationId: string; userId: string; at: number } | null = null;

export function markChatProfileEntry(conversationId: string, userId: string): void {
  if (conversationId && userId) entry = { conversationId, userId, at: Date.now() };
}

export function takeChatProfileEntry(conversationId: string, userId: string): boolean {
  const previous = entry;
  entry = null;
  return Boolean(previous && previous.conversationId === conversationId && previous.userId === userId && Date.now() - previous.at < 1_800_000);
}

export function queueChatProfileIntent(conversationId: string, userId: string, intent: ChatProfileIntent): void {
  pending = { conversationId, userId, intent, at: Date.now() };
}

export function peekChatProfileIntent(conversationId: string, userId: string): ChatProfileIntent | null {
  if (!pending) return null;
  if (pending.conversationId !== conversationId || pending.userId !== userId || Date.now() - pending.at > INTENT_TTL_MS) {
    pending = null;
    return null;
  }
  return pending.intent;
}

export function takeChatProfileIntent(conversationId: string, userId: string): ChatProfileIntent | null {
  const intent = peekChatProfileIntent(conversationId, userId);
  pending = null;
  return intent;
}
