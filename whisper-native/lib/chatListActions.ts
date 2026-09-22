import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useState } from "react";

type StoredChatListState = {
  pinned: string[];
  forcedUnread: string[];
};

const EMPTY: StoredChatListState = { pinned: [], forcedUnread: [] };

function storageKey(userId: string) {
  return `whisper-chat-list-actions:${userId}`;
}

/**
 * Local inbox affordances from the web ChatRow menu.
 *
 * Pinning and an intentional "mark unread" are client-list state, not message
 * state. Keeping them per account in AsyncStorage means a reload does not erase
 * the decision, while the conversation screen remains the source of truth for
 * real read receipts. The native menu can therefore be used offline without
 * pretending it changed a server message.
 */
export function useChatListActions(userId?: string | null) {
  const [state, setState] = useState<StoredChatListState>(EMPTY);

  useEffect(() => {
    let alive = true;
    setState(EMPTY);
    if (!userId) return () => {
      alive = false;
    };

    void AsyncStorage.getItem(storageKey(userId)).then((raw) => {
      if (!alive || !raw) return;
      try {
        const parsed = JSON.parse(raw) as Partial<StoredChatListState>;
        setState({
          pinned: Array.isArray(parsed.pinned) ? parsed.pinned.filter((id): id is string => typeof id === "string") : [],
          forcedUnread: Array.isArray(parsed.forcedUnread)
            ? parsed.forcedUnread.filter((id): id is string => typeof id === "string")
            : [],
        });
      } catch {
        /* A corrupt local preference should not make the inbox unusable. */
      }
    });

    return () => {
      alive = false;
    };
  }, [userId]);

  const commit = useCallback(
    (update: (current: StoredChatListState) => StoredChatListState) => {
      setState((current) => {
        const next = update(current);
        if (userId) void AsyncStorage.setItem(storageKey(userId), JSON.stringify(next)).catch(() => {});
        return next;
      });
    },
    [userId]
  );

  const togglePinned = useCallback((conversationId: string) => {
    commit((current) => ({
      ...current,
      pinned: current.pinned.includes(conversationId)
        ? current.pinned.filter((id) => id !== conversationId)
        : [conversationId, ...current.pinned],
    }));
  }, [commit]);

  const markUnread = useCallback((conversationId: string) => {
    commit((current) => ({
      ...current,
      forcedUnread: current.forcedUnread.includes(conversationId)
        ? current.forcedUnread
        : [...current.forcedUnread, conversationId],
    }));
  }, [commit]);

  const clearUnread = useCallback((conversationId: string) => {
    commit((current) => ({
      ...current,
      forcedUnread: current.forcedUnread.filter((id) => id !== conversationId),
    }));
  }, [commit]);

  return {
    pinned: useMemo(() => new Set(state.pinned), [state.pinned]),
    forcedUnread: useMemo(() => new Set(state.forcedUnread), [state.forcedUnread]),
    togglePinned,
    markUnread,
    clearUnread,
  };
}
