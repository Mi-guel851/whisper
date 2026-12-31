import { Image } from "expo-image";
import { LinearGradient } from "expo-linear-gradient";
import React, { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { SHARE_WORDMARK_ASPECT, SHARE_WORDMARK_PATH, SHARE_WORDMARK_VIEWBOX, SHARE_WORDMARK_WIDTH } from "../../shared/shareWordmark";

/** A bounded, static native image blur. No live backdrop capture or JS frame
 * loop. The same composition is used for the preview and captured JPEG. */
export function ProfileShareStory({ width, avatarUrl, onReady }: { width: number; avatarUrl?: string | null; onReady: () => void }) {
  const u = (n: number) => n * width / 1080;
  const [loaded, setLoaded] = useState({ source: avatarUrl, background: false, face: false, failed: false });
  const current = loaded.source === avatarUrl ? loaded : { source: avatarUrl, background: false, face: false, failed: false };
  const mark = (key: "background" | "face" | "failed") => setLoaded(old => ({ ...(old.source === avatarUrl ? old : { source: avatarUrl, background: false, face: false, failed: false }), [key]: true }));
  useEffect(() => { if (!avatarUrl || current.failed || (current.background && current.face)) onReady(); }, [avatarUrl, current.failed, current.background, current.face, onReady]);
  return (
    <View style={{ width, height: width * 16 / 9, overflow: "hidden", borderRadius: u(36), backgroundColor: "#282135" }}>
      <LinearGradient colors={["#152c43", "#38234e", "#11111d"]} style={StyleSheet.absoluteFill} />
      {avatarUrl && !current.failed ? <Image source={{ uri: avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={u(70)} cachePolicy="memory-disk" onLoad={() => mark("background")} onError={() => mark("failed")} /> : null}
      <LinearGradient colors={["rgba(0,0,0,0.12)", "rgba(0,0,0,0.25)", "rgba(0,0,0,0.64)"]} style={StyleSheet.absoluteFill} />
      <View style={{ position: "absolute", top: "16%", width: "100%", alignItems: "center" }}>
        <View style={{ width: u(218), height: u(218), borderRadius: u(109), borderWidth: u(7), borderColor: "white", overflow: "hidden", backgroundColor: "#342652", alignItems: "center", justifyContent: "center" }}>
          {avatarUrl && !current.failed ? <Image source={{ uri: avatarUrl }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" onLoad={() => mark("face")} onError={() => mark("failed")} accessibilityLabel="Your selected profile photo" /> : <Text style={{ fontSize: u(110) }}>👻</Text>}
        </View>
        <Text style={{ marginTop: u(80), fontSize: u(85), lineHeight: u(87), letterSpacing: u(-3), fontWeight: "900", color: "white", textAlign: "center" }}>{"send me\nanonymous\nmessages!"}</Text>
      </View>
      <View style={{ position: "absolute", top: "74%", width: "100%", flexDirection: "row", justifyContent: "center", gap: u(42) }}>
        {[-22, 0, 22].map((angle, i) => <View key={angle} style={{ transform: [{ rotate: `${angle}deg` }], marginTop: u(i === 1 ? -40 : 0) }}><Svg width={u(142)} height={u(i === 1 ? 190 : 155)} viewBox="0 0 100 140"><Path d="M50 10 Q47 64 50 116 M21 86 L50 120 L80 85" fill="none" stroke="white" strokeWidth={11} strokeLinecap="round" strokeLinejoin="round" /></Svg></View>)}
      </View>
      {/* Brand wordmark as SVG geometry (shared/shareWordmark.ts):
          same-frame paint, no decode, capture matches preview. */}
      <View style={{ position: "absolute", bottom: "8%", width: "100%", alignItems: "center" }}>
        <Svg accessibilityLabel="Whisper" viewBox={SHARE_WORDMARK_VIEWBOX} width={u(SHARE_WORDMARK_WIDTH)} height={u(SHARE_WORDMARK_WIDTH * SHARE_WORDMARK_ASPECT)}>
          <Path d={SHARE_WORDMARK_PATH} fill="#ffffff" fillRule="evenodd" />
        </Svg>
      </View>
    </View>
  );
}
