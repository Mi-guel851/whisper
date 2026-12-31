"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

type SenderGate = "checking" | "ready" | "self" | "unavailable";

export type PublicWhisperSender = {
  state: SenderGate;
  /** The viewer's OWN username when signed in (for "share your link"), else null. */
  ownUsername: string | null;
};

/** Compare against the viewer's OWN username; never look up the recipient's ID. */
export function usePublicWhisperSender(username: string): PublicWhisperSender {
  const target = username.trim().toLowerCase();
  const [gate, setGate] = useState<{ target: string; state: SenderGate; ownUsername: string | null }>({ target, state: "checking", ownUsername: null });
  useEffect(() => {
    let alive = true;
    let generation = 0;
    async function refresh() {
      const request = ++generation;
      setGate({ target, state: "checking", ownUsername: null });
      const current = () => alive && request === generation;
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!current()) return;
        if (error) throw error;
        if (!session) { setGate({ target, state: "ready", ownUsername: null }); return; }
        const { data: profile, error: profileError } = await supabase.from("profiles")
          .select("username").eq("id", session.user.id).maybeSingle();
        if (!current()) return;
        if (profileError) throw profileError;
        setGate({ target, state: profile?.username?.toLowerCase() === target ? "self" : "ready", ownUsername: profile?.username ?? null });
      } catch { if (current()) setGate({ target, state: "unavailable", ownUsername: null }); }
    }
    void refresh();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      generation += 1;
      if (alive) setGate({ target, state: "checking", ownUsername: null });
      // Supabase auth callbacks hold a lock: defer client reads until it releases.
      queueMicrotask(() => { if (alive) void refresh(); });
    });
    const onReconnect = () => { void refresh(); };
    if (typeof window !== "undefined") window.addEventListener("online", onReconnect);
    return () => {
      alive = false; generation += 1; subscription.unsubscribe();
      if (typeof window !== "undefined") window.removeEventListener("online", onReconnect);
    };
  }, [target]);
  return gate.target === target ? { state: gate.state, ownUsername: gate.ownUsername } : { state: "checking", ownUsername: null };
}
