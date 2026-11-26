import { authRequest, supabase } from "./supabase";
import { apiBase } from "./feed";
import { createPublicTranslationCache } from "../../shared/publicPostTranslation";
const translate=createPublicTranslationCache(async(postId,language)=>{
 const {data}=await authRequest("feedTranslation.getSession", () => supabase.auth.getSession());const token=data.session?.access_token;if(!token)throw new Error('Sign in to translate posts.');
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),25_000);
 try{
 const response=await fetch(`${apiBase()}/api/public-feed/translate`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify({postId,language}),signal:controller.signal});
 const result=await response.json();if(!response.ok||typeof result.text!=='string')throw new Error('Translation unavailable.');return result.text;
 }finally{clearTimeout(timer);}
});
export async function translatePublicPost(postId:string,body:string,language:string){
 const {data}=await authRequest("feedTranslation.getSession", () => supabase.auth.getSession());const owner=data.session?.user.id;if(!owner)throw new Error('Sign in to translate posts.');return translate(owner,postId,body,language);
}
