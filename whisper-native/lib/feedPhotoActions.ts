import * as FS from "expo-file-system/legacy";
import * as Clipboard from "expo-clipboard";
import * as Sharing from "expo-sharing";
import { Asset, requestPermissionsAsync } from "./safeMediaLibrary";
import { publicFeedPhotoUrl } from "./feed";
import { authRequest, supabase } from "./supabase";

/** This public GET refuses view-once/hidden/expired/blocked media. Never take
 * an arbitrary remote URL or a local path from a deep link. */
export async function downloadPublicFeedPhoto(postId: string,index=0) {
  if (!/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(postId) || !Number.isInteger(index) || index<0 || index>3) throw new Error("Invalid photo.");
  if (!FS.cacheDirectory) throw new Error("Photo storage is unavailable.");
  const dir = `${FS.cacheDirectory}feed-exports/`; await FS.makeDirectoryAsync(dir,{intermediates:true});
  // Keep share files briefly for the recipient app, with a bounded cache.
  const names = await FS.readDirectoryAsync(dir);
  names.sort((a,b)=>Number(b.split("-")[0])-Number(a.split("-")[0]));
  for (const [position,name] of names.entries()) if (position>=23 || Number(name.split("-")[0]) < Date.now()-15*60*1000) await FS.deleteAsync(dir+name,{idempotent:true}).catch(()=>{});
  const local = dir+`${Date.now()}-${postId}-${index}`;
  const {data:session}=await authRequest("getSession/feed-photo",()=>supabase.auth.getSession());
  const token=session.session?.access_token;
  const response = await FS.downloadAsync(publicFeedPhotoUrl(postId,index),local,token?{headers:{Authorization:`Bearer ${token}`}}:{});
  if (response.status!==200) { await FS.deleteAsync(local,{idempotent:true}); throw new Error("This photo is no longer available."); }
  const mime = Object.entries(response.headers??{}).find(([key])=>key.toLowerCase()==="content-type")?.[1]?.split(";")[0]?.trim().toLowerCase().replace("image/jpg","image/jpeg");
  const formats: Record<string,string> = {"image/jpeg":"jpg","image/png":"png","image/webp":"webp","image/gif":"gif","image/avif":"avif","image/heic":"heic","image/heif":"heif"};
  const extension = mime ? formats[mime] : null;
  const info = await FS.getInfoAsync(local);
  if (!extension || !info.exists || ("size" in info && info.size>8*1024*1024)) {
    await FS.deleteAsync(local,{idempotent:true}); throw new Error("This photo could not be opened.");
  }
  const uri = `${local}.${extension}`; await FS.moveAsync({from:local,to:uri});
  return {uri,mimeType:mime!,fileName:`whisper-photo.${extension}`};
}
export async function performFeedPhotoAction(kind:"copy"|"save"|"share",postId:string,index:number) {
  if (kind==="save") { const permission=await requestPermissionsAsync(true); if(!permission.granted) throw new Error("Allow photo access to save this photo."); }
  if (kind==="share" && !await Sharing.isAvailableAsync()) throw new Error("Photo sharing is unavailable on this device.");
  const photo=await downloadPublicFeedPhoto(postId,index);
  if (kind==="share") await Sharing.shareAsync(photo.uri,{mimeType:photo.mimeType,dialogTitle:"Share photo"});
  else if(kind==="save") await Asset.create(photo.uri);
  else {
    const image=await import("expo-image-manipulator");
    const converted=await image.manipulateAsync(photo.uri,[{resize:{width:1600}}],{format:image.SaveFormat.PNG});
    try { await Clipboard.setImageAsync(await FS.readAsStringAsync(converted.uri,{encoding:FS.EncodingType.Base64})); }
    finally { await FS.deleteAsync(converted.uri,{idempotent:true}); }
  }
}
