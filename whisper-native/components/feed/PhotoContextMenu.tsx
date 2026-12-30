import { borderlessPopupStyle } from "@/lib/popupChrome";
import { MotionPresence } from "@/components/SpringModal";
import { PopupBackdrop } from "@/components/PopupBackdrop";
import React from "react";
import { Text, View, StyleSheet, useWindowDimensions } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { SpringModal as Modal } from "@/components/SpringModal";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Animated, { FadeInDown } from "react-native-reanimated";
import { router } from "expo-router";
import { FeedActionRow } from "./FeedRepostMenu";
import { COLORS,useStyles } from "@/lib/theme";
import { performFeedPhotoAction } from "@/lib/feedPhotoActions";
import { useToast } from "@/lib/toast";
import { safeErrorMessage } from "@/lib/errors";

export function PhotoContextMenu({visible,postId,index,uri,previewUri,onClose}:{visible:boolean;postId:string;index:number;uri:string;previewUri?:string;onClose:()=>void}) {
  const styles=useStyles(makeStyles);
  const {height}=useWindowDimensions(); const insets=useSafeAreaInsets(); const {showToast}=useToast(); const [busy,setBusy]=React.useState(false);
  const owner=React.useRef(postId);owner.current=postId;
  const busyRef=React.useRef(false);
  const run=async(kind:"copy"|"save"|"share")=>{
    if(busyRef.current)return;busyRef.current=true;setBusy(true);const id=postId;
    try{await performFeedPhotoAction(kind,id,index);if(owner.current===id){if(kind!=="share")showToast(kind==="copy"?"Photo copied.":"Photo saved.",{variant:"subtle"});onClose();}}
    catch(error){if(owner.current===id)showToast(safeErrorMessage(error,"Couldn't open this photo."),{variant:"error"});}
    finally{busyRef.current=false;setBusy(false);}
  };
  if(!visible)return <MotionPresence>{null}</MotionPresence>;
  return <MotionPresence>{<Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={()=>{if(!busy)onClose();}}>
    <View style={borderlessPopupStyle(styles.root)}>
        <PopupBackdrop active={visible} />
      <Pressable style={borderlessPopupStyle(StyleSheet.absoluteFill)} onPress={()=>{if(!busy)onClose();}} accessibilityLabel="Close photo menu" />
      <Animated.View pointerEvents="box-none" entering={FadeInDown.duration(140)} style={borderlessPopupStyle({paddingTop:insets.top+12,flex:1,justifyContent:"flex-end"})}>
        <Image source={{uri}} recyclingKey={uri} cachePolicy="memory-disk" placeholder={previewUri?{uri:previewUri}:undefined} placeholderContentFit="contain" contentFit="contain" transition={0} style={{height:Math.max(120,height-insets.top-insets.bottom-330),marginHorizontal:24,marginBottom:18,borderRadius:18}} />
        <View style={borderlessPopupStyle([styles.sheet,{paddingBottom:Math.max(18,insets.bottom)}])}>
          <View style={borderlessPopupStyle(styles.handle)}/>
          {busy?<Text style={{color:COLORS.muted,padding:12}}>Preparing photo…</Text>:<>
            <FeedActionRow icon="create-outline" label="Post photo" onPress={()=>{onClose();router.push({pathname:"/create-whisper",params:{photoPostId:postId,photoIndex:String(index)}});}} />
            <FeedActionRow icon="copy-outline" label="Copy photo" onPress={()=>void run("copy")} />
            <FeedActionRow icon="download-outline" label="Save photo" onPress={()=>void run("save")} />
            <FeedActionRow icon="share-social-outline" label="Share" onPress={()=>void run("share")} />
          </>}
        </View>
      </Animated.View>
    </View>
  </Modal>}</MotionPresence>;
}
const makeStyles=()=>StyleSheet.create({root:{flex:1,backgroundColor:"transparent"},sheet:{backgroundColor:COLORS.surface,borderTopLeftRadius:28,borderTopRightRadius:28,padding:18},handle:{width:38,height:4,borderRadius:3,backgroundColor:COLORS.subtle,alignSelf:"center",marginBottom:12}});
