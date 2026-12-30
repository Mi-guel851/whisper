import { withAccountDb } from "./localFirst/database";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { useCallback, useEffect, useMemo, useState } from "react";

type StoredChatListState = {
  pinned: string[];
  forcedUnread: string[];
  archived: string[];
};

const EMPTY: StoredChatListState = { pinned: [], forcedUnread: [], archived: [] };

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

    void withAccountDb(userId,async db=>{
      const rows=await db.getAllAsync<{conversation_id:string;pinned:number;forced_unread:number;archived:number}>("SELECT * FROM conversation_preferences");
      if(rows.length)return JSON.stringify({pinned:rows.filter(r=>r.pinned).map(r=>r.conversation_id),forcedUnread:rows.filter(r=>r.forced_unread).map(r=>r.conversation_id),archived:rows.filter(r=>r.archived).map(r=>r.conversation_id)});
      return AsyncStorage.getItem(storageKey(userId));
    }).then((raw) => {
      if (!alive || !raw) return;
      try {
        const parsed = JSON.parse(raw) as Partial<StoredChatListState>;
        setState({
          archived:Array.isArray(parsed.archived)?parsed.archived:[],
          pinned: Array.isArray(parsed.pinned) ? parsed.pinned.filter((id): id is string => typeof id === "string") : [],
          forcedUnread: Array.isArray(parsed.forcedUnread)
            ? parsed.forcedUnread.filter((id): id is string => typeof id === "string")
            : [],
        });
      } catch {
        /* A corrupt local preference should not make the inbox unusable. */
      }
    }).catch(()=>{});

    return () => {
      alive = false;
    };
  }, [userId]);

  const commit = useCallback(
    (update: (current: StoredChatListState) => StoredChatListState) => {
      setState((current) => {
        const next = update(current);
        /* No-op updates (e.g. clearUnread on a chat that was never forced
           unread — every ordinary tap) must not re-render the inbox or
           queue a DB write ahead of navigation. */
        if (next === current) return current;
        if(userId)void withAccountDb(userId,async db=>{await db.withTransactionAsync(async()=>{const all=new Set([...current.pinned,...current.forcedUnread,...current.archived,...next.pinned,...next.forcedUnread,...next.archived]);for(const id of all)await db.runAsync("INSERT INTO conversation_preferences(conversation_id,pinned,archived,forced_unread) VALUES(?,?,?,?) ON CONFLICT(conversation_id) DO UPDATE SET pinned=excluded.pinned,archived=excluded.archived,forced_unread=excluded.forced_unread",[id,next.pinned.includes(id)?1:0,next.archived.includes(id)?1:0,next.forcedUnread.includes(id)?1:0]);})}).catch(()=>{});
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
    commit((current) => current.forcedUnread.includes(conversationId)
      ? { ...current, forcedUnread: current.forcedUnread.filter((id) => id !== conversationId) }
      : current);
  }, [commit]);

  const toggleArchived=useCallback((id:string)=>commit(current=>({...current,archived:current.archived.includes(id)?current.archived.filter(value=>value!==id):[...current.archived,id]})),[commit]);
  return {
    archived:useMemo(()=>new Set(state.archived),[state.archived]),
    toggleArchived,
    pinned: useMemo(() => new Set(state.pinned), [state.pinned]),
    forcedUnread: useMemo(() => new Set(state.forcedUnread), [state.forcedUnread]),
    togglePinned,
    markUnread,
    clearUnread,
  };
}
