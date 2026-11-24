"use client";

import { useEffect } from "react";
import { supabase } from "@/lib/supabase/client";
import { preferredLanguageFromNavigator } from "@/shared/language";

const SESSION_KEY = "whisper:lang-pref-synced";

/**
 * Backfills profiles.preferred_language for existing users so feed ranking can
 * apply language affinity (industry standard: personalize by content language,
 * never hard-filter). Runs once per browser session; no-op when already set.
 */
export default function LanguagePreferenceSync() {
  useEffect(() => {
    let cancelled = false;
    async function sync() {
      try {
        if (typeof window !== "undefined" && sessionStorage.getItem(SESSION_KEY)) return;
        const lang = preferredLanguageFromNavigator();
        if (!lang) return;
        const { data: { session } } = await supabase.auth.getSession();
        if (!session || cancelled) return;
        const { data } = await supabase
          .from("profiles")
          .select("preferred_language")
          .eq("id", session.user.id)
          .maybeSingle();
        if (cancelled) return;
        if (!data?.preferred_language) {
          await supabase
            .from("profiles")
            .update({ preferred_language: lang })
            .eq("id", session.user.id)
            .is("preferred_language", null);
        }
        if (typeof window !== "undefined") sessionStorage.setItem(SESSION_KEY, "1");
      } catch {
        // Non-critical: ranking stays neutral without a preference.
      }
    }
    void sync();
    return () => { cancelled = true; };
  }, []);

  return null;
}
