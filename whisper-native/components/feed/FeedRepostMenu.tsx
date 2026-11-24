import React from "react";
import { Sheet } from "@/components/Sheet";
import { Text } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { BrandIonicons as Ionicons } from "@/components/BrandIcon";
import { COLORS } from "@/lib/theme";

export function FeedActionRow({icon,label,onPress}:{icon:keyof typeof Ionicons.glyphMap;label:string;onPress:()=>void}) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={({pressed})=>({flexDirection:"row",alignItems:"center",gap:20,minHeight:64,paddingHorizontal:6,opacity:pressed?0.55:1})}>
    <Ionicons name={icon} size={25} color={COLORS.text}/><Text style={{color:COLORS.text,fontSize:18}}>{label}</Text>
  </Pressable>;
}

export function FeedRepostMenu({ visible, reposted, onClose, onRepost, onQuote, onInteractions }: {
  visible: boolean; reposted: boolean; onClose: () => void;
  onRepost: () => void; onQuote: () => void; onInteractions: () => void;
}) {
  const pending = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => () => { if (pending.current) clearTimeout(pending.current); }, []);
  const run = (action: () => void, defer=true) => {
    if(pending.current)return;
    onClose();
    if(defer)pending.current=setTimeout(()=>{pending.current=null;action();},140);
    else action();
  };
  return <Sheet visible={visible} onClose={onClose} variant="sheet" showClose={false} showHandle>
    <FeedActionRow icon="repeat-outline" label={reposted ? "Undo repost" : "Repost"} onPress={() => run(onRepost,false)} />
    <FeedActionRow icon="create-outline" label="Quote" onPress={() => run(onQuote)} />
    <FeedActionRow icon="stats-chart-outline" label="View post interactions" onPress={() => run(onInteractions)} />
  </Sheet>;
}
