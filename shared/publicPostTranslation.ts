import { canonicalLocale } from "./localePreferences";
/** Bounded, account-scoped cache; edits and language changes cannot reuse stale text. */
export function createPublicTranslationCache(request:(postId:string,language:string)=>Promise<string>, now=Date.now){
 const cache=new Map<string,{text:string;until:number}>(),pending=new Map<string,Promise<string>>();
 return (owner:string,postId:string,body:string,language:string)=>{
  const locale=canonicalLocale(language);if(!locale)return Promise.reject(new Error('Choose a valid language.'));
  const key=JSON.stringify([owner,postId,body,locale]);const hit=cache.get(key);if(hit&&hit.until>now())return Promise.resolve(hit.text);
  const running=pending.get(key);if(running)return running;
  const promise=Promise.resolve().then(()=>request(postId,locale)).then(text=>{if(!text.trim())throw new Error('Translation unavailable.');cache.set(key,{text,until:now()+15*60_000});while(cache.size>128)cache.delete(cache.keys().next().value!);return text;}).finally(()=>pending.delete(key));
  pending.set(key,promise);return promise;
 };
}
