"use client";
import styles from "./LanguageRegionSettings.module.css";
import { useEffect, useState } from "react";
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
 return <section className={styles.form} aria-label="Language and feed preferences">
  <label className={styles.field}>Translation &amp; AI language
   <select className={styles.select} value={draft.reply_locale??""} onChange={e=>change({reply_locale:e.target.value||null})}>
    <option value="">Follow device</option>{options.map(({tag,label})=><option value={tag} key={tag} lang={tag}>{label}</option>)}
   </select>
  </label>
  <fieldset className={styles.reading}><legend className={styles.legend}>Languages you read (up to five)</legend>
   <label className={styles.choice}><input type="checkbox" checked={draft.content_languages.length===0} onChange={()=>change({content_languages:[]})}/>Follow device languages</label>
   <div className={styles.options} role="group" aria-label="Reading languages">{options.map(({tag,label})=><label className={styles.choice} key={tag}><input type="checkbox" checked={draft.content_languages.includes(tag)} disabled={!draft.content_languages.includes(tag)&&draft.content_languages.length>=5} onChange={()=>change({content_languages:draft.content_languages.includes(tag)?draft.content_languages.filter(l=>l!==tag):[...draft.content_languages,tag]})}/><span lang={tag} dir="auto">{label}</span></label>)}</div>
  </fieldset>
  <label className={styles.field}>Feed region
   <select className={styles.select} value={draft.region_mode} onChange={e=>change({region_mode:e.target.value as LocalePreferences['region_mode'],feed_country:null})}>
    <option value="profile">Use my registered country</option><option value="worldwide">Worldwide</option><option value="custom">Choose a region</option>
   </select>
  </label>
  {draft.region_mode==='custom'&&<label className={styles.field}>Preferred region<select className={styles.select} value={draft.feed_country??""} onChange={e=>change({feed_country:e.target.value||null})}><option value="">Choose a country</option>{COUNTRIES.map(c=><option key={c.code} value={c.code}>{c.name}</option>)}</select></label>}
  <p className={styles.note}>Your feed stays global. These preferences don’t change your account country or prices. App menus currently use English.</p>
  <div className={styles.footer}>
  {state.error&&<p role="alert" className={styles.status}>{state.error}</p>}{savedFor===state.owner&&savedFor!==null&&<p role="status" className={styles.status}>Preferences saved.</p>}
  <Button disabled={!state.owner||!state.ready||state.saving||(draft.region_mode==='custom'&&!draft.feed_country)} onClick={()=>{void localePreferences.save(draft).then(ok=>setSavedFor(ok?state.owner:null));}}>{state.saving?'Saving…':'Save language & region'}</Button>
 </div>
 </section>;
}
