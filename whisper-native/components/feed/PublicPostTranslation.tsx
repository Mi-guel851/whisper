import React, { useRef, useState } from "react";
import { Text, View } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { BrandIonicons as Icon } from "@/components/BrandIcon";
import { COLORS, useStyles } from "@/lib/theme";
import { useLocalePreferences } from "@/lib/localePreferences";
import { translatePublicPost } from "@/lib/feedTranslation";
import { detectLanguage } from "../../../shared/language";
import { readableLanguage } from "../../../shared/localePreferences";
export function PublicPostTranslation({postId,body,detectedLanguage}:{postId:string;body:string;detectedLanguage?:string|null}){
 const {locale,owner}=useLocalePreferences(),key=JSON.stringify([owner,postId,body,locale]);
 const latest=useRef(key);latest.current=key;
 const [state,setState]=useState({key,text:'',pending:false,failed:false,shown:false});
 const current=state.key===key?state:{key,text:'',pending:false,failed:false,shown:false};
 const styles=useStyles(()=>({label:{color:COLORS.muted,fontSize:12,fontWeight:'600' as const},text:{color:COLORS.text,fontSize:14,lineHeight:21,writingDirection:'auto' as const,textAlign:'auto' as const}}));
 const detected=React.useMemo(()=>detectedLanguage||detectLanguage(body),[detectedLanguage,body]);if(!body.trim()||(detected&&readableLanguage(detected,[locale])))return null;
 const translate=async()=>{if(current.pending)return;if(current.text){setState({...current,shown:!current.shown});return;}setState({...current,pending:true,failed:false});try{const text=await translatePublicPost(postId,body,locale);if(latest.current===key)setState({key,text,pending:false,failed:false,shown:true});}catch{if(latest.current===key)setState({...current,pending:false,failed:true});}};
 return <View style={{marginTop:8,gap:6}}>
  <Pressable accessibilityRole="button" accessibilityLabel="Translate post" disabled={current.pending} onPress={()=>{void translate();}} style={{flexDirection:'row',alignItems:'center',gap:5,minHeight:32}}><Icon name="language-outline" size={15} color={COLORS.muted}/><Text style={styles.label}>{current.pending?'Translating…':current.failed?'Translation unavailable · Try again':current.shown?'Hide translation':'Translate post'}</Text></Pressable>
  {current.shown&&<Text style={styles.text}>{current.text}</Text>}
 </View>;
}
