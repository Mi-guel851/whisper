import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { supabase } from "./supabase";

export type ChatNameVisibility = "inherit" | "reveal" | "hide";
export type ChatIdentity = {
  conversation_id: string;
  peer_id: string;
  peer_anon_name: string;
  peer_display_name: string | null;
  my_visibility: ChatNameVisibility;
  my_global_reveal: boolean;
};

const EMPTY_IDENTITIES: Record<string, ChatIdentity> = {};

/** No offline cache for real peer names: revocation must win over stale data. */
export function useChatIdentities(conversationIds: string[], myId: string | null | undefined) {
  // Tag every reply with its auth owner and request set. A session or inbox
  // switch cannot render the previous user's revealed peer name for a frame.
  const [snapshot, setSnapshot] = useState<{ owner: string; key: string; rows: Record<string, ChatIdentity> } | null>(null);
  const generation = useRef(0);
  const key = conversationIds.filter(Boolean).join(",");
  const ids = useMemo(() => key.split(",").filter(Boolean), [key]);

  const refresh = useCallback(async () => {
    const run = ++generation.current;
    setSnapshot(null);
    if (!myId || !ids.length) return;
    const result: Record<string, ChatIdentity> = {};
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await supabase.rpc("chat_identities_for", {
        p_conversation_ids: ids.slice(i, i + 100),
      });
      if (error || run !== generation.current) return;
      for (const row of (data ?? []) as ChatIdentity[]) result[row.conversation_id] = row;
    }
    if (run === generation.current) setSnapshot({ owner: myId, key, rows: result });
  }, [ids, myId, key]);

  useEffect(() => {
    let active = true;
    // Render hidden until an owner-scoped RPC succeeds. Queue the initial read
    // outside React's effect; invalidations still hide synchronously.
    queueMicrotask(() => { if (active) void refresh(); });
    if (!myId || !ids.length) return () => { active = false; generation.current += 1; };
    const channel = supabase.channel(`chat-names-${myId}-${Date.now()}-${Math.random()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_name_versions" },
        () => { void refresh(); })
      .subscribe((status) => { if (status === "SUBSCRIBED") void refresh(); });
    const onActive = AppState.addEventListener("change", (state) => {
      if (state === "active") void refresh();
    });
    return () => { active = false; generation.current += 1; onActive.remove(); void supabase.removeChannel(channel); };
  }, [ids, myId, refresh]);

  return { rows: snapshot !== null && snapshot.owner === myId && snapshot.key === key ? snapshot.rows : EMPTY_IDENTITIES, refresh };
}

export async function getMyDisplayName(): Promise<string | null> {
  const { data, error } = await supabase.rpc("my_display_name");
  if (error) throw error;
  return typeof data === "string" ? data : null;
}

export async function setMyDisplayName(name: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("set_my_display_name", { p_name: name });
  if (error) throw error;
  return typeof data === "string" ? data : null;
}

export async function setGlobalNameReveal(reveal: boolean): Promise<void> {
  const { error } = await supabase.rpc("set_global_name_reveal", { p_reveal: reveal });
  if (error) throw error;
}

export async function setChatNameVisibility(conversationId: string, visibility: ChatNameVisibility): Promise<void> {
  const { error } = await supabase.rpc("set_chat_name_visibility", {
    p_conversation_id: conversationId, p_visibility: visibility,
  });
  if (error) throw error;
}
