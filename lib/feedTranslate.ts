import { getCachedSession } from "@/lib/supabase/session";
import { localePreferences } from "@/lib/localePreferences";
import { shouldOfferTranslation } from "@/shared/language";
import { createPublicTranslationCache } from "@/shared/publicPostTranslation";
export type TranslateResult={ok:boolean;text:string;detected:string|null};
export const translateTargetLang=()=>localePreferences.getSnapshot().locale;
/**
 * Should the feed offer a translation here?
 *
 * X-style: only when the post is confidently in a language the reader does not
 * read, or written in a script their languages do not use. The old rule
 * returned `true` whenever detection failed, which put a "Translate post"
 * control under every short English post — the button that made translation
 * feel like noise instead of a feature.
 *
 * The policy itself lives in `shared/language.ts` so the native feed applies
 * the identical rule (whisper-native/components/feed/PublicPostTranslation.tsx).
 */
export function translationWorthwhile(body:string,target=translateTargetLang(),detectedLanguage?:string|null,languages?:readonly string[]|null){
 const snapshot=localePreferences.getSnapshot();
 const viewer=languages&&languages.length?languages:snapshot.languages.length?snapshot.languages:[target];
 return shouldOfferTranslation(body,detectedLanguage,viewer);
}
const translate=createPublicTranslationCache(async(postId,language)=>{
 const session=await getCachedSession();if(!session)throw new Error('Sign in to translate posts.');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25_000);
 try{
 const response=await fetch('/api/public-feed/translate',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${session.access_token}`},body:JSON.stringify({postId,language}),signal:controller.signal});
 const result=await response.json();if(!response.ok||typeof result.text!=='string')throw new Error(result.error||'Translation unavailable.');return result.text;
 }finally{clearTimeout(timer);}
});
export async function translateFeedPost(postId:string,body:string,lang=translateTargetLang()):Promise<TranslateResult>{
 try{const session=await getCachedSession();if(!session)throw new Error('Sign in required.');return{ok:true,text:await translate(session.user.id,postId,body,lang),detected:null};}
 catch{return{ok:false,text:'',detected:null};}
}
