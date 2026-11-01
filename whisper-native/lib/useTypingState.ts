import { useEffect, useState } from "react";
import { typingManager, type TypingState } from "./typing";
export function useTypingState(conversationId: string, owner: string) {
  const key = `${owner}:${conversationId}`;
  const [current, setCurrent] = useState<{ key: string; state: TypingState }>({ key, state: { typing: false, recording: false } });
  useEffect(() => typingManager.subscribe(conversationId, owner, state => setCurrent({ key, state })), [conversationId, owner, key]);
  return current.key === key ? current.state : { typing: false, recording: false };
}
