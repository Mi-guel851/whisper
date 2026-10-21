/** One-shot actions for the already-mounted conversation below a routed profile.
 * The native stack keeps that screen (and its draft, transcript, gates and call
 * session) alive. On return it consumes the action on focus. Never persist an
 * intent or infer a peer from a route param; the conversation rechecks its gates. */
export type ChatProfileIntent = "search" | "pin" | "call";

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
