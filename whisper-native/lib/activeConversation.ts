/**
 * The conversations on screen, innermost last.
 *
 * Two things read this. The foreground notification handler does not announce a
 * message for the chat the user is already looking at (its bubble is on screen),
 * and opening a chat clears that chat's device notifications.
 *
 * It is a stack, not a single slot. Chat screens stack in the router, and when
 * the inner one unmounts it must remove only its own entry; a single slot would
 * clear the chat that is still visible underneath.
 */

type Entry = { id: string; token: symbol };

const stack: Entry[] = [];

/** Marks a conversation as on screen. The returned function removes this entry only. */
export function enterConversation(conversationId: string): () => void {
  const entry: Entry = { id: conversationId, token: Symbol(conversationId) };
  stack.push(entry);
  return () => {
    const index = stack.findIndex((candidate) => candidate.token === entry.token);
    if (index >= 0) stack.splice(index, 1);
  };
}

/** The conversation the user is looking at right now, or null. */
export function activeConversationId(): string | null {
  return stack.length > 0 ? stack[stack.length - 1].id : null;
}
