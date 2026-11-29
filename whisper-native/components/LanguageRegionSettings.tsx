import { PopupTextInput } from "@/components/PopupTextInput";
import React, { useEffect, useState } from "react";
import { Text, TextInput, View } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { Sheet } from "@/components/Sheet";
import { CountryPickerSheet } from "@/components/ui/CountryPickerSheet";
import { localePreferences, useLocalePreferences } from "@/lib/localePreferences";
import { LANGUAGE_OPTIONS, languageName, type LocalePreferences } from "../../shared/localePreferences";
import { COLORS, GRADIENT_COLORS, useStyles } from "@/lib/theme";
import { countryNameFromCode } from "@/lib/countries";
export function LanguageRegionSettings() {
 const state=useLocalePreferences(),key=JSON.stringify([state.owner,state.preferences]);
 const [draft,setDraft]=useState<LocalePreferences>(state.preferences),[picker,setPicker]=useState<'reply'|'reading'|null>(null),[country,setCountry]=useState(false),[search,setSearch]=useState(''),[saved,setSaved]=useState(false);
 useEffect(()=>{setDraft(localePreferences.getSnapshot().preferences);setSaved(false);},[key]);
 const styles=useStyles(()=>({label:{color:COLORS.text,fontSize:14,fontWeight:'600' as const},detail:{color:COLORS.muted,fontSize:12,lineHeight:18},row:{paddingVertical:12,minHeight:44},card:{padding:16,gap:10}}));
 const change=(next:Partial<LocalePreferences>)=>{setSaved(false);setDraft(p=>({...p,...next}));};
 useEffect(()=>{if(state.owner)void localePreferences.connect(state.owner);},[state.owner]);
 const options=[...LANGUAGE_OPTIONS.map(([tag,label])=>({tag:tag as string,label:label as string})),...state.languages.filter(tag=>!LANGUAGE_OPTIONS.some(([known])=>known.toLowerCase()===tag.toLowerCase())).map(tag=>({tag,label:languageName(tag)}))].filter(o=>`${o.label} ${o.tag}`.toLowerCase().includes(search.toLowerCase()));
 return <View style={styles.card}>
  <Text style={styles.label}>Language &amp; feed region</Text><Text style={styles.detail}>Choose languages independently of your country. Your account country and prices won’t change.</Text>
  <Pressable style={styles.row} accessibilityRole="button" onPress={()=>{setSearch('');setPicker('reply');}}><Text style={styles.label}>Translation &amp; AI language</Text><Text style={styles.detail}>{draft.reply_locale?languageName(draft.reply_locale):'Follow device'}</Text></Pressable>
  <Pressable style={styles.row} accessibilityRole="button" onPress={()=>{setSearch('');setPicker('reading');}}><Text style={styles.label}>Languages you read</Text><Text style={styles.detail}>{draft.content_languages.length?draft.content_languages.map(languageName).join(', '):'Follow device languages'}</Text></Pressable>
  <Text style={styles.label}>Feed region</Text>
  {(['profile','worldwide','custom'] as const).map(mode=><Pressable key={mode} style={styles.row} accessibilityRole="radio" accessibilityState={{checked:draft.region_mode===mode}} onPress={()=>mode==='custom'?setCountry(true):change({region_mode:mode,feed_country:null})}><Text style={styles.label}>{draft.region_mode===mode?'✓  ':''}{mode==='profile'?'Use my registered country':mode==='worldwide'?'Worldwide':draft.feed_country?countryNameFromCode(draft.feed_country):'Choose a region'}</Text></Pressable>)}
  <Text style={styles.detail}>A gentle For You preference, not a country-only feed. Global posts stay eligible. Anonymous authors’ countries aren’t used for local boosts. Interface text currently falls back to English.</Text>
  {state.error&&<Text accessibilityRole="alert" style={styles.detail}>{state.error}</Text>}{saved&&<Text accessibilityLiveRegion="polite" style={styles.detail}>Preferences saved.</Text>}
  <Pressable accessibilityRole="button" disabled={!state.owner||!state.ready||state.saving} onPress={()=>{void localePreferences.save(draft).then(setSaved);}} style={{borderRadius:18,overflow:'hidden',opacity:state.saving?.6:1}}><LinearGradient colors={GRADIENT_COLORS} start={{x:0,y:.5}} end={{x:1,y:.5}} style={{padding:14,alignItems:'center'}}><Text style={{color:COLORS.contrast,fontWeight:'700'}}>{state.saving?'Saving…':'Save language & region'}</Text></LinearGradient></Pressable>
  <Sheet visible={picker!==null} onClose={()=>setPicker(null)} title={picker==='reading'?'Languages you read (up to five)':'Translation & AI language'} scroll>
   <PopupTextInput accessibilityLabel="Search languages" value={search} onChangeText={setSearch} placeholder="Search languages" placeholderTextColor={COLORS.muted} style={{color:COLORS.text,padding:12,minHeight:44}}/>
   <Pressable style={styles.row} accessibilityRole="button" onPress={()=>{change(picker==='reading'?{content_languages:[]}:{reply_locale:null});if(picker==='reply')setPicker(null);}}><Text style={styles.label}>Follow device</Text></Pressable>
   {options.map(({tag,label})=>{const selected=picker==='reading'?draft.content_languages.includes(tag):draft.reply_locale===tag;return <Pressable key={tag} style={styles.row} accessibilityRole="checkbox" accessibilityState={{checked:selected}} disabled={picker==='reading'&&!selected&&draft.content_languages.length>=5} onPress={()=>{if(picker==='reply'){change({reply_locale:tag});setPicker(null);}else change({content_languages:selected?draft.content_languages.filter(l=>l!==tag):[...draft.content_languages,tag]});}}><Text style={styles.label}>{selected?'✓  ':''}{label}</Text></Pressable>;})}
  </Sheet>
  <CountryPickerSheet visible={country} selectedCode={draft.feed_country??''} title="Preferred feed region" onClose={()=>setCountry(false)} onSelect={country=>{change({region_mode:'custom',feed_country:country.code});setCountry(false);}}/>
 </View>;
}
