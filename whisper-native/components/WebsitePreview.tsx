import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Linking, Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { firstTextLink, webLink } from '../../shared/textLinks';
import { requestWebsitePreview, type WebsitePreview as Preview } from '../../shared/websitePreview';
import { supabase, withAuthTimeout } from '@/lib/supabase';
import { COLORS } from '@/lib/theme';
// Keep the chat's lightweight preview control independent of feed ranking/data code.
const previewEndpoint = () => `${(process.env.EXPO_PUBLIC_API_BASE_URL || "https://whisper-anonymous.vercel.app").replace(/\/$/, "")}/api/link-preview`;
export default memo(function WebsitePreview({text,color=COLORS.text}:{text:string;color?:string}) {
  const url=useMemo(()=>firstTextLink(text),[text]);
  return url ? <PreviewButton key={url} url={url} color={color} /> : null;
});
function PreviewButton({url,color}:{url:string;color:string}) {
  const controller=useRef<AbortController | null>(null);
  const timeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [state,setState]=useState<'idle'|'loading'|'ready'|'failed'>('idle');
  const [data,setData]=useState<Preview | null>(null);
  useEffect(()=>()=>{const abort=controller.current;controller.current=null;abort?.abort();if(timeout.current)clearTimeout(timeout.current);},[]);
  async function load(){
    controller.current?.abort();if(timeout.current)clearTimeout(timeout.current);const abort=new AbortController();controller.current=abort;
    const timer=setTimeout(()=>{abort.abort();if(controller.current===abort)setState('failed');},12000);timeout.current=timer;setState('loading');
    try{
      const {data:{session}}=await withAuthTimeout("getSession", () => supabase.auth.getSession());
      const result=await requestWebsitePreview(url!,previewEndpoint(),session?.access_token ?? '',abort.signal);
      if(!abort.signal.aborted){setData(result);setState(result?'ready':'failed');}
    }catch{if(!abort.signal.aborted)setState('failed');}
    finally{clearTimeout(timer);if(abort.signal.aborted&&controller.current===abort)setState('failed');}
  }
  return <View style={{marginVertical:4}}>
    {state==='ready'&&data&&webLink(data.url)? <Pressable accessibilityRole="link" onPress={event=>{event.stopPropagation();void Linking.openURL(data.url).catch(()=>Alert.alert('Unable to open link','Please try again.'));}} style={{padding:8,borderWidth:1,borderColor:color,borderRadius:12}}>
      <Text style={{color,fontSize:11}}>{data.hostname}</Text><Text style={{color,fontWeight:'600',fontSize:14}}>{data.title}</Text>{data.description?<Text style={{color,fontSize:12}} numberOfLines={3}>{data.description}</Text>:null}
    </Pressable>:<Pressable accessibilityRole="button" accessibilityLabel={`Preview link to ${new URL(url).hostname}`} disabled={state==='loading'} onPress={event=>{event.stopPropagation();void load();}} hitSlop={6}>
      <Text style={{color,fontSize:12,textDecorationLine:state==='idle'?'underline':'none'}}>{state==='loading'?'Loading preview…':state==='failed'?'Preview unavailable · Retry':'Preview link'}</Text>
    </Pressable>}
  </View>;
}
