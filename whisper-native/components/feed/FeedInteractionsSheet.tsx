import { borderlessPopupStyle } from "@/lib/popupChrome";
import React from "react";
import { Text, View, ScrollView } from "react-native";
import { SpringPressable as Pressable } from "@/components/SpringPressable";
import { Sheet } from "@/components/Sheet";
import { supabase } from "@/lib/supabase";
import { ensureAnonNames, useAnonName } from "@/lib/identity";
import { COLORS } from "@/lib/theme";
import type { FeedPost } from "@/lib/types";
import { fetchPublicPostsByIds } from "@/lib/feed";
import { router } from "expo-router";
import { SkeletonAvatar, SkeletonBox, SkeletonPulseProvider } from "@/components/skeleton/primitives";

function Person({ id }: { id: string }) {
  const name = useAnonName(id);
  return <Text style={{color:COLORS.text,paddingVertical:12}}>{name}</Text>;
}
export function FeedInteractionsSheet({ post, onClose }: { post: FeedPost | null; onClose: () => void }) {
  const [tab,setTab] = React.useState<"likes"|"reposts"|"quotes">("likes");
  const [rows,setRows] = React.useState<Array<{user_id?:string;id?:string;body?:string}>>([]);
  const [status,setStatus] = React.useState("Loading…");
  const id = post?.id;
  React.useEffect(() => {
    let active = true; setRows([]); setStatus("Loading…");
    if (!id) return;
    const query = tab === "quotes"
      ? supabase.from("public_feed_posts").select("id").eq("quote_post_id",id).eq("hidden",false).gt("expires_at",new Date().toISOString())
      : supabase.from(tab === "likes" ? "public_feed_likes" : "public_feed_reposts").select("user_id").eq("post_id",id);
    void query.order("created_at",{ascending:false}).limit(30).then(async result => {
      if (!active) return;
      if (result.error) { setStatus("Couldn't load interactions. Try again."); return; }
      const next = tab==="quotes" ? await fetchPublicPostsByIds((result.data??[]).map(row=>(row as {id:string}).id)) : result.data ?? [];
      if(!active)return;setRows(next); setStatus(next.length ? "Recent public interactions" : "No interactions yet");
      void ensureAnonNames(next.map(row => "user_id" in row ? row.user_id : null).filter((value):value is string => Boolean(value)));
    }).then(undefined,()=>{if(active)setStatus("Couldn't load interactions. Try again.");});
    return () => { active=false; };
  },[id,tab]);
  return <Sheet visible={Boolean(post)} onClose={onClose} title="Post interactions" variant="sheet" showHandle>
    <View style={borderlessPopupStyle({flexDirection:"row",gap:20,paddingVertical:10})}>{(["likes","reposts","quotes"] as const).map(key =>
      <Pressable key={key} onPress={()=>setTab(key)} accessibilityRole="tab" accessibilityState={{selected:tab===key}}>
        <Text style={{color:tab===key?COLORS.cyan:COLORS.muted}}>{key[0].toUpperCase()+key.slice(1)}</Text>
      </Pressable>)}</View>
    {/* While the fetch is in flight the rows shimmer in the person-row
        rhythm they will settle into (face + name bar, 12px vertical pad),
        and the status line keeps the settled caption's slot empty rather
        than narrating "Loading…" over the placeholders. */}
    {status !== "Loading…" ? <Text style={{color:COLORS.muted}}>{status}</Text> : null}
    <ScrollView style={borderlessPopupStyle({maxHeight:320})}>{status === "Loading…" ? (
      <SkeletonPulseProvider>
        <View accessibilityLabel="Loading interactions">
          {[0,1,2,3].map(row => (
            <View key={row} style={{flexDirection:"row",alignItems:"center",gap:12,paddingVertical:12}}>
              <SkeletonAvatar size={36} />
              <SkeletonBox width={row % 2 ? 118 : 146} height={12} radius={6} />
            </View>
          ))}
        </View>
      </SkeletonPulseProvider>
    ) : rows.map((row,index) => row.user_id
      ? <Person key={row.user_id} id={row.user_id} />
      : <Pressable key={row.id??index} onPress={()=>{onClose(); if(row.id) router.push({pathname:"/whisper-detail",params:{postId:row.id}});}}>
          <Text numberOfLines={3} style={{color:COLORS.text,paddingVertical:12}}>{row.body}</Text>
        </Pressable>)}</ScrollView>
  </Sheet>;
}
