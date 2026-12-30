import { LoadingImage } from "@/components/LoadingImage";
import React from "react";
import { View } from "react-native";

import { generatedAvatarUrl } from "@/lib/identity";

import { snapBorder, type DrawerTokens } from "./drawerTokens";

/** The gap: `.feed-avatar-ring { padding: 1.5px }`. A padding, so not snapped. */
const RING = 1.5;

/** The gap: `.feed-avatar-img { border: 1.5px solid var(--theme-card) }`, snapped like any border. */
const GAP = snapBorder(1.5);

/**
 * A port of the web `components/feed/FeedAvatar.tsx`, as the drawer (48px)
 * and the drawer button (32px) show it: the user's generated face — the same
 * DiceBear style and seed the site picks for them, never an uploaded picture.
 *
 * NO GRADIENT RING (2026-12-28), matching the web's `.feed-avatar-ring`: the
 * 1.5px band is still reserved (a story ring will live there) but it is painted
 * in the card colour, so the face reads as a face rather than as a decorated
 * chip. Nothing moves: the geometry is unchanged.
 */
export function FeedAvatar({
  userId,
  size,
  tokens,
  testID,
}: {
  userId: string | null;
  size: number;
  tokens: DrawerTokens;
  testID?: string;
}) {
  const inner = size - 2 * RING;
  const face = inner - 2 * GAP;
  return (
    <View style={{ width: size, height: size, backgroundColor: tokens.card, borderRadius: size / 2 }} testID={testID}>
      <View
        style={{
          position: "absolute",
          left: RING,
          top: RING,
          width: inner,
          height: inner,
          borderRadius: inner / 2,
          backgroundColor: tokens.card,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <LoadingImage
          uri={generatedAvatarUrl(userId ?? "anonymous", size)}
          style={{ width: face, height: face, borderRadius: face / 2 }}
          contentFit="cover"
          /* Same idiom as components/Avatar.tsx. No cachePolicy here on
             purpose: expo-image's default IS memory-disk, and the one place
             that deviates (the view-once photo viewer, memory-only) does so
             for privacy — protected photos never touch the disk cache. */
          transition={180}
          accessible={false}
        />
      </View>
    </View>
  );
}
