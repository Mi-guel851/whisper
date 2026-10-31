"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "@/lib/supabase/client";

export type ChatNameVisibility = "inherit" | "reveal" | "hide";
export type ChatIdentity = {
  conversation_id: string;
  peer_id: string;
  peer_anon_name: string;
  /**
   * Always null. Chat anonymity is global: the server never hands a
   * participant a peer's real display name. Kept in the shape so an older
   * client reading the column gets null instead of a row-shape error.
   */
  peer_display_name: string | null;
  my_visibility: ChatNameVisibility;
  my_global_reveal: boolean;
};

const EMPTY_IDENTITIES: Record<string, ChatIdentity> = {};

/** The database alone decides which actual display names this participant can
 * see. Never read profiles.display_name, guess from usernames or persist names
 * in inbox/offline caches. A failed read must hide, not keep a stale reveal. */
export function useChatIdentities(conversationIds: string[], myId: string | null | undefined) {
  // Tag every reply with its auth owner and request set. A session or inbox
  // switch cannot render the previous user's revealed peer name for a frame.
  const [snapshot, setSnapshot] = useState<{ owner: string; key: string; rows: Record<string, ChatIdentity> } | null>(null);
  const generation = useRef(0);
  const key = conversationIds.filter(Boolean).join(",");
  const ids = useMemo(() => key.split(",").filter(Boolean), [key]);

  const refresh = useCallback(async () => {
    const run = ++generation.current;
    // Hide stale real names *before* the request (reconnect, owner hides,
    // offline, account switch). An older response must not win a race.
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
    // First read is queued outside React's effect body; the rendered snapshot
    // starts hidden. Realtime/visibility callbacks still clear it immediately.
    queueMicrotask(() => { if (active) void refresh(); });
    if (!myId || !ids.length) return () => { active = false; generation.current += 1; setSnapshot(null); };
    const channel = supabase.channel(`chat-names-${myId}-${Date.now()}-${Math.random()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "chat_name_versions" },
        () => { void refresh(); })
      .subscribe((status) => { if (status === "SUBSCRIBED") void refresh(); });
    const onFocus = () => { void refresh(); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onFocus);
    return () => {
      active = false;
      generation.current += 1;
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onFocus);
      void supabase.removeChannel(channel);
    };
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

/* Chat name reveal was retired globally: a chat participant is always
   anonymous to the other participant. These helpers are kept only so that an
   old build fails loudly instead of silently persisting a preference the
   server ignores. New code must not call them. */

/** The owner-only preference for the PUBLIC link (outside visitors only). */
export async function setPublicLinkIdentityReveal(reveal: boolean): Promise<boolean> {
  const { data, error } = await supabase.rpc("set_my_public_link_identity_reveal", { p_reveal: reveal });
  if (error) throw error;
  return data === true;
}

export async function getPublicLinkIdentityReveal(): Promise<boolean> {
  const { data, error } = await supabase.rpc("my_public_link_identity_reveal");
  if (error) throw error;
  return data === true;
}
