import { Image } from "expo-image";
import { useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";

import {
  blurredAvatarSource,
  PROFILE_COVER_BLUR_RADIUS,
  PROFILE_COVER_PHOTO_OPACITY,
} from "../../../shared/profileCoverBlur";
import { BRAND_GRADIENT, GLASS, PALETTE_ID } from "@/lib/theme";

/** Static counterpart of the web profile-cover background; no animated blur.
 *  When the owner has an avatar, a tiny Cloudinary thumbnail is blurred once
 *  at decode time by expo-image (`blurRadius`) — a single native image pass,
 *  never a live BlurView sampling the scene on every frame. The brand gradient
 *  stays underneath as the fallback and the tint. */
export function ProfileCoverArtwork({ avatarUrl }: { avatarUrl?: string | null }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, "");
  const light = GLASS.tint === "light";
  const mono = PALETTE_ID === "mono";
  const colors = mono ? ["#16181c", "#0a0a0a", "#000000"]
    : light ? ["#f0fcfe", "#e4e9fe", "#ebe3fe"] : ["#0e1833", "#2b1b51", "#0c1f2f"];
  const source = blurredAvatarSource(avatarUrl);
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" accessibilityElementsHidden>
      <Svg width="100%" height="100%" style={StyleSheet.absoluteFill} pointerEvents="none" accessible={false}>
        <Defs>
          <LinearGradient id={`${id}base`} x1="0" y1="0" x2="100%" y2="60%">
            <Stop offset="0" stopColor={colors[0]} /><Stop offset="0.54" stopColor={colors[1]} /><Stop offset="1" stopColor={colors[2]} />
          </LinearGradient>
          {[["purple", "50%", "112%", BRAND_GRADIENT[2]], ["cyan", "88%", "4%", BRAND_GRADIENT[0]], ["blue", "10%", "6%", BRAND_GRADIENT[1]]].map(([key, cx, cy, color]) =>
            <RadialGradient key={key} id={`${id}${key}`} cx={cx} cy={cy} rx="55%" ry="100%">
              <Stop offset="0" stopColor={color} stopOpacity={light ? 0.2 : 0.3} /><Stop offset="1" stopColor={color} stopOpacity={0} />
            </RadialGradient>)}
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${id}base)`} />
        {!mono ? ["purple", "cyan", "blue"].map(key => <Rect key={key} width="100%" height="100%" fill={`url(#${id}${key})`} />) : null}
      </Svg>
      {source ? (
        <>
          <Image
            source={{ uri: source }}
            blurRadius={PROFILE_COVER_BLUR_RADIUS}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={null}
            style={[StyleSheet.absoluteFill, { opacity: PROFILE_COVER_PHOTO_OPACITY }]}
            accessible={false}
          />
          <View style={[StyleSheet.absoluteFill, { backgroundColor: light ? "rgba(240,246,255,0.22)" : "rgba(6,8,16,0.34)" }]} />
        </>
      ) : null}
    </View>
  );
}
