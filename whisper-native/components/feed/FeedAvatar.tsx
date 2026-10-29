import { LoadingImage } from "@/components/LoadingImage";
import React from "react";
import { View } from "react-native";

import { generatedAvatarUrl } from "@/lib/identity";

import { CssLinearGradient } from "./cssPaint";
import { GRADIENT_COLORS } from "@/lib/theme";
import { snapBorder, type DrawerTokens } from "./drawerTokens";

/** The ring: `.feed-avatar-ring { padding: 1.5px }`. A padding, so not snapped. */
const RING = 1.5;

/** The gap: `.feed-avatar-img { border: 1.5px solid var(--theme-card) }`, snapped like any border. */
const GAP = snapBorder(1.5);

/**
 * A port of the web `components/feed/FeedAvatar.tsx`, as the drawer (48px)
 * and the drawer button (32px) show it: the user's generated face — the same
 * DiceBear style and seed the site picks for them, never an uploaded
 * picture — inside a 1.5px ring of the accent gradient (140deg), a 1.5px gap
 * in the card colour, and `--elev-1` underneath.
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
    <View style={{ width: size, height: size }} testID={testID}>
      {/* The account trigger's avatar has a flat native blue-to-purple ring. */}
      <CssLinearGradient
        angle={140}
        radius={size / 2}
        stops={[
          { offset: 0, color: GRADIENT_COLORS[0] },
          { offset: 0.5, color: GRADIENT_COLORS[1] },
          { offset: 1, color: GRADIENT_COLORS[1] },
        ]}
      />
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
          uri={generatedAvatarUrl(userId ?? "anonymous")}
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
