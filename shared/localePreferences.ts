/** Language is independent of nationality. BCP-47 tags retain script/region. */
export type LocalePreferences = {
  reply_locale: string | null;
  content_languages: string[];
  region_mode: "profile" | "worldwide" | "custom";
  feed_country: string | null;
};
export const DEFAULT_LOCALE_PREFERENCES: LocalePreferences = { reply_locale: null, content_languages: [], region_mode: "profile", feed_country: null };
export function canonicalLocale(value: unknown): string | null {
 if (typeof value !== "string" || value.length > 64 || !/^[a-z]{2,3}(?:[-_][a-z0-9]{1,8})*$/i.test(value.trim())) return null;
 try { const tag=Intl.getCanonicalLocales(value.trim().replace(/_/g, "-"))[0]; return tag ? tag.split(/-[a-z0-9]-/i)[0] : null; } catch { return null; }
}
export function localeList(values: unknown): string[] {
 if (!Array.isArray(values)) return [];
 return [...new Set(values.map(canonicalLocale).filter((v): v is string => Boolean(v)))].slice(0, 5);
}
export function primaryLanguage(value: unknown): string | null { return canonicalLocale(value)?.split("-")[0].toLowerCase() ?? null; }
export function readableLanguage(post: unknown, languages: readonly string[]): boolean {
 const content = canonicalLocale(post); if (!content) return false;
 return languages.some(tag => {
  const locale = canonicalLocale(tag); if (!locale || primaryLanguage(locale) !== primaryLanguage(content)) return false;
  const script = (s: string) => s.split("-").find(part => /^[A-Z][a-z]{3}$/.test(part));
  return !script(content) || !script(locale) || script(content) === script(locale);
 });
}
export const LANGUAGE_OPTIONS = [
 ["en","English"],["es","Español"],["fr","Français"],["pt","Português"],["ar","العربية"],["zh-Hans","简体中文"],["zh-Hant","繁體中文"],["hi","हिन्दी"],["bn","বাংলা"],["de","Deutsch"],["it","Italiano"],["ja","日本語"],["ko","한국어"],["ru","Русский"],["uk","Українська"],["fa","فارسی"],["ur","اردو"],["he","עברית"],["tr","Türkçe"],["id","Bahasa Indonesia"],["ms","Bahasa Melayu"],["fil","Filipino"],["vi","Tiếng Việt"],["th","ไทย"],["sw","Kiswahili"],["yo","Yorùbá"],["ha","Hausa"],["ig","Igbo"],["am","አማርኛ"],["ta","தமிழ்"],["te","తెలుగు"],["ml","മലയാളം"],["kn","ಕನ್ನಡ"],["mr","मराठी"],["ne","नेपाली"],["gu","ગુજરાતી"],["pa","ਪੰਜਾਬੀ"],["nl","Nederlands"],["pl","Polski"],["ro","Română"],["el","Ελληνικά"],["sv","Svenska"],["da","Dansk"],["nb","Norsk bokmål"],["fi","Suomi"],["cs","Čeština"],["hu","Magyar"],["sr","Српски"],["hr","Hrvatski"],["bg","Български"],["sk","Slovenčina"],
] as const;
export function languageName(tag: string) { return LANGUAGE_OPTIONS.find(([code]) => code.toLowerCase() === tag.toLowerCase())?.[1] ?? tag; }
export type LocaleSnapshot = { owner: string | null; preferences: LocalePreferences; locale: string; languages: string[]; country: string | null; ready: boolean; saving: boolean; error: string | null; feedKey: string };
export function createLocaleStore(transport: {
 device: () => string[];
 get: (owner: string, locale: string, languages: string[]) => Promise<unknown>;
 save: (owner: string, preferences: LocalePreferences) => Promise<unknown>;
}) {
 const listeners = new Set<() => void>(); let version = 0;
 const device = () => localeList(transport.device());
 function snapshot(owner: string | null, preferences = DEFAULT_LOCALE_PREFERENCES, country: string | null = null, ready = false): LocaleSnapshot {
  const system = device(), locale = preferences.reply_locale ?? system[0] ?? "en";
  const languages = preferences.content_languages.length ? preferences.content_languages : system;
  return { owner, preferences, locale, languages, country, ready, saving: false, error: null, feedKey: JSON.stringify([owner,languages,preferences.region_mode,country]) };
 }
 let state = snapshot(null);
 const emit = (next: LocaleSnapshot) => { state = next; for (const listener of listeners) listener(); };
 function apply(raw: unknown, owner: string): LocaleSnapshot {
  const row = raw && typeof raw === "object" ? raw as Record<string,unknown> : {};
  const preferences: LocalePreferences = { reply_locale: canonicalLocale(row.reply_locale), content_languages: localeList(row.content_languages), region_mode: row.region_mode === "custom" || row.region_mode === "worldwide" ? row.region_mode : "profile", feed_country: typeof row.feed_country === "string" && /^[A-Z]{2}$/.test(row.feed_country) ? row.feed_country : null };
  return snapshot(owner, preferences, typeof row.effective_country === "string" ? row.effective_country : null, true);
 }
 return {
  subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
  getSnapshot: () => state,
  getDeviceLanguages: device,
  async connect(owner: string | null) {
   if(owner === state.owner && state.saving) return;
   const ticket = ++version;
   if (state.owner !== owner) emit(snapshot(owner));
   else {
    const next=snapshot(owner,state.preferences,state.country,state.ready);
    if(next.locale!==state.locale||JSON.stringify(next.languages)!==JSON.stringify(state.languages))emit({...next,error:state.error});
   }
   if (!owner) { emit(snapshot(null)); return; }
   try { const languages = device(); const raw = await transport.get(owner, languages[0] ?? "en", languages); if (ticket === version && state.owner === owner) emit(apply(raw, owner)); }
   catch { if (ticket === version) emit({ ...state, ready: true, error: "Language preferences couldn’t sync. Your device language is still available." }); }
  },
  async save(preferences: LocalePreferences) {
   if (!state.owner || state.saving) return false;
   const owner = state.owner, ticket = ++version; emit({ ...state, saving: true, error: null });
   try { const raw = await transport.save(owner, preferences); if (ticket !== version || state.owner !== owner) return false; emit(apply(raw, owner)); return true; }
   catch { if (ticket === version) emit({ ...state, saving: false, error: "Couldn’t save your language preferences. Please try again." }); return false; }
  },
 };
}

/** Background preference sync must never strand the settings save control. */
export async function localeRequest(run:(signal:AbortSignal)=>PromiseLike<{data:unknown;error:unknown}>){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),8000);
 try{const {data,error}=await run(controller.signal);if(error)throw error;return data;}finally{clearTimeout(timer);}
}
