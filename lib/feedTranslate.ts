import { getCachedSession } from "@/lib/supabase/session";
import { localePreferences } from "@/lib/localePreferences";
import { detectLanguage } from "@/shared/language";
import { readableLanguage } from "@/shared/localePreferences";
import { createPublicTranslationCache } from "@/shared/publicPostTranslation";
export type TranslateResult={ok:boolean;text:string;detected:string|null};
export const translateTargetLang=()=>localePreferences.getSnapshot().locale;
/** ASCII is not a language detector: Spanish/French can be entirely ASCII. */
export function translationWorthwhile(body:string,target=translateTargetLang(),detectedLanguage?:string|null){
 if(!body.trim())return false;const detected=detectedLanguage||detectLanguage(body);return !detected||!readableLanguage(detected,[target]);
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
