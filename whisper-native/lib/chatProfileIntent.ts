/** One-shot actions for the already-mounted conversation below a routed profile.
 * The native stack keeps that screen (and its draft, transcript, gates and call
 * session) alive. On return it consumes the action on focus. Never persist an
 * intent or infer a peer from a route param; the conversation rechecks its gates. */
export type ChatProfileIntent = "search" | "pin" | "call";

/** Only the public peer id already established by this conversation crosses
 * the navigation boundary. This short-lived in-memory hint is NOT membership
 * proof or a second identity store. Never carry a revealed name or private
 * status; the routed page still checks the conversation under caller RLS. */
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

const pending = new Map<string, { userId: string; action: ChatProfileIntent; at: number }>();

export function queueChatProfileIntent(conversationId: string, userId: string, action: ChatProfileIntent) {
  if (conversationId && userId) pending.set(conversationId, { userId, action, at: Date.now() });
}

export function takeChatProfileIntent(conversationId: string, userId: string): ChatProfileIntent | null {
  const value = pending.get(conversationId);
  pending.delete(conversationId);
  // A later account or abandoned navigation must not trigger an old call.
  return value && value.userId === userId && Date.now() - value.at < 30_000 ? value.action : null;
}
