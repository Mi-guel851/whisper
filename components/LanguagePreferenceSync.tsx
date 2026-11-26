"use client";
import { useEffect } from "react";
import { getCachedSession, onSessionChange } from "@/lib/supabase/session";
import { localePreferences } from "@/lib/localePreferences";
/** Account-scoped, retries on foreground/language change; explicit choices win. */
export default function LanguagePreferenceSync() {
 useEffect(() => {
  let alive = true, owner: string | null = null, revision = 0;
  const sync = () => { if (alive) void localePreferences.connect(owner); };
  const stop = onSessionChange(session => { revision++; owner = session?.user.id ?? null; sync(); });
  const initial = revision;
  void getCachedSession().then(session => { if(alive && initial === revision) { owner = session?.user.id ?? null; sync(); } });
  const focus = () => { if (document.visibilityState === "visible") sync(); };
  document.addEventListener("visibilitychange", focus); window.addEventListener("languagechange", sync);
  return () => { alive=false; stop(); document.removeEventListener("visibilitychange", focus); window.removeEventListener("languagechange", sync); };
 }, []);
 return null;
}
