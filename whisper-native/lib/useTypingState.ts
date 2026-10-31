import { useEffect, useState } from "react";
import { typingManager, type TypingState } from "./typing";
export function useTypingState(conversationId: string, owner: string) {
  const [state, setState] = useState<TypingState>({ typing: false, recording: false });
  useEffect(() => typingManager.subscribe(conversationId, owner, setState), [conversationId, owner]);
  return state;
}
