"use client";
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase/client";

type SenderGate = "checking" | "ready" | "self" | "unavailable";

/** Compare against the viewer's OWN username; never look up the recipient's ID. */
export function usePublicWhisperSender(username: string): SenderGate {
  const target = username.trim().toLowerCase();
  const [gate, setGate] = useState<{ target: string; state: SenderGate }>({ target, state: "checking" });
  useEffect(() => {
    let alive = true;
    let generation = 0;
    async function refresh() {
      const request = ++generation;
      setGate({ target, state: "checking" });
      const current = () => alive && request === generation;
      try {
        const { data: { session }, error } = await supabase.auth.getSession();
        if (!current()) return;
        if (error) throw error;
        if (!session) { setGate({ target, state: "ready" }); return; }
        const { data: profile, error: profileError } = await supabase.from("profiles")
          .select("username").eq("id", session.user.id).maybeSingle();
        if (!current()) return;
        if (profileError) throw profileError;
        setGate({ target, state: profile?.username?.toLowerCase() === target ? "self" : "ready" });
      } catch { if (current()) setGate({ target, state: "unavailable" }); }
    }
    void refresh();
    const { data: { subscription } } = supabase.auth.onAuthStateChange(() => {
      generation += 1;
      if (alive) setGate({ target, state: "checking" });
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
  return gate.target === target ? gate.state : "checking";
}
