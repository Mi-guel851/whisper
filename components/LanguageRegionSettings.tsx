"use client";
import { useEffect, useState } from "react";
import { Languages } from "lucide-react";
import { LANGUAGE_OPTIONS, languageName, type LocalePreferences } from "@/shared/localePreferences";
import { localePreferences, useLocalePreferences } from "@/lib/localePreferences";
import { COUNTRIES } from "@/lib/countries";
import Button from "@/components/Button";
export default function LanguageRegionSettings() {
 const state=useLocalePreferences(), key=JSON.stringify([state.owner,state.preferences]);
 const [edit,setEdit]=useState<{key:string;value:LocalePreferences}|null>(null), [savedFor,setSavedFor]=useState<string|null>(null);
 const draft=edit?.key===key?edit.value:state.preferences;
 useEffect(()=>{if(state.owner)void localePreferences.connect(state.owner);},[state.owner]);
 const options=[...LANGUAGE_OPTIONS.map(([tag,label])=>({tag:tag as string,label:label as string})), ...state.languages.filter(tag=>!LANGUAGE_OPTIONS.some(([known])=>known.toLowerCase()===tag.toLowerCase())).map(tag=>({tag,label:languageName(tag)}))];
 const change=(next:Partial<LocalePreferences>)=>{setSavedFor(null);setEdit({key,value:{...draft,...next}});};
 return <section className="py-4 space-y-4" aria-labelledby="language-region-title">
  <h3 id="language-region-title" className="flex items-center gap-2 font-semibold"><Languages size={18}/>Language &amp; feed region</h3>
  <p className="text-sm theme-text-muted">Language and country are separate. These choices personalize translations, AI replies and For You—not your account country or prices.</p>
  <label className="block text-sm">Translation &amp; AI language
   <select className="mt-2 block w-full rounded-xl p-3 theme-input" value={draft.reply_locale??""} onChange={e=>change({reply_locale:e.target.value||null})}>
    <option value="">Follow device</option>{options.map(({tag,label})=><option value={tag} key={tag} lang={tag}>{label}</option>)}
   </select>
  </label>
  <fieldset><legend className="text-sm">Languages you read (up to five)</legend>
   <label className="mt-2 flex gap-2 text-sm"><input type="checkbox" checked={draft.content_languages.length===0} onChange={()=>change({content_languages:[]})}/>Follow device languages</label>
   <div className="mt-2 grid grid-cols-2 gap-2 max-h-48 overflow-y-auto rounded-xl p-2" role="group" aria-label="Reading languages">{options.map(({tag,label})=><label className="flex items-center gap-2 text-sm" key={tag}><input type="checkbox" checked={draft.content_languages.includes(tag)} disabled={!draft.content_languages.includes(tag)&&draft.content_languages.length>=5} onChange={()=>change({content_languages:draft.content_languages.includes(tag)?draft.content_languages.filter(l=>l!==tag):[...draft.content_languages,tag]})}/><span lang={tag} dir="auto">{label}</span></label>)}</div>
  </fieldset>
  <label className="block text-sm">Feed region
   <select className="mt-2 block w-full rounded-xl p-3 theme-input" value={draft.region_mode} onChange={e=>change({region_mode:e.target.value as LocalePreferences['region_mode'],feed_country:null})}>
    <option value="profile">Use my registered country</option><option value="worldwide">Worldwide</option><option value="custom">Choose a region</option>
   </select>
  </label>
  {draft.region_mode==='custom'&&<label className="block text-sm">Preferred region<select className="mt-2 block w-full rounded-xl p-3 theme-input" value={draft.feed_country??""} onChange={e=>change({feed_country:e.target.value||null})}><option value="">Choose a country</option>{COUNTRIES.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>}
  <p className="text-xs theme-text-muted">A gentle preference, not a country-only feed. Global posts remain eligible; anonymous authors’ countries aren’t used for local boosts. Interface text currently falls back to English.</p>
  {state.error&&<p role="alert" className="text-sm">{state.error}</p>}{savedFor===state.owner&&savedFor!==null&&<p role="status" className="text-sm">Preferences saved.</p>}
  <Button disabled={!state.owner||!state.ready||state.saving||(draft.region_mode==='custom'&&!draft.feed_country)} onClick={()=>{void localePreferences.save(draft).then(ok=>setSavedFor(ok?state.owner:null));}}>{state.saving?'Saving…':'Save language & region'}</Button>
 </section>;
}
