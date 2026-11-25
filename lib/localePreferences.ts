"use client";
import { useSyncExternalStore } from "react";
import { supabase } from "@/lib/supabase/client";
import { createLocaleStore, localeRequest } from "@/shared/localePreferences";
export const localePreferences = createLocaleStore({
 device: () => typeof navigator === "undefined" ? [] : [...(navigator.languages ?? []), navigator.language],
 get: (owner, locale, languages) => localeRequest(signal=>supabase.rpc("locale_preferences_get", {p_owner:owner,p_locale:locale,p_languages:languages}).abortSignal(signal)),
 save: (owner,p) => localeRequest(signal=>supabase.rpc("locale_preferences_save", {p_owner:owner,p_locale:p.reply_locale,p_languages:p.content_languages,p_region_mode:p.region_mode,p_country:p.feed_country}).abortSignal(signal)),
});
const server = { ...localePreferences.getSnapshot(), locale: "en", languages: [] as string[] };
export const useLocalePreferences = () => useSyncExternalStore(localePreferences.subscribe, localePreferences.getSnapshot, () => server);
