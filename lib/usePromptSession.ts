"use client";
import { useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { getCachedSession, onSessionChange, peekSession } from "@/lib/supabase/session";

/** Shared cache, not a second auth owner. Refreshes keep the same login id. */
export function usePromptSession() {
  const [session, setSession] = useState<Session | null | undefined>(() => peekSession());
  useEffect(() => {
    let alive = true;
    let notified = false;
    const off = onSessionChange(next => { notified = true; if (alive) setSession(next); });
    void getCachedSession().then(next => { if (alive && !notified) setSession(next); });
    return () => { alive = false; off(); };
  }, []);
  return session;
}
