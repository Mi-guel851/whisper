import React from "react";
import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle } from "react-native-svg";

import { LucideIcon } from "@/components/icons/Lucide";
import { vibrate } from "@/lib/haptics";
import { GRADIENT_COLORS, useStyles } from "@/lib/theme";

import { PressFeedback } from "./drawerPrimitives";
import { drawerTokens } from "./drawerTokens";
import { FeedAvatar } from "./FeedAvatar";

/**
 * The button that opens the feed drawer — a port of the account button in the
 * web `components/feed/FeedTopBar.tsx` (`.feed-topbar-account` in globals.css).
 *
 * The user's `FeedAvatar` at 32px, the same face the drawer opens on, with
 * the menu glyph riding its bottom-right corner, half off it, and — while the
 * drawer has something unseen (an unanswered question, a Whisper of the day)
 * — the pink dot on its top-right. The button is 44px square for the touch
 * minimum and pulled 6px left so the avatar itself sits on the gutter. It
 * shrinks to 0.92 while pressed, over the site's 170ms ease-out-quint.
 */
export function FeedDrawerButton({
  userId,
  hasDiscovery,
  onPress,
  style,
}: {
  userId: string | null;
  /** Draws the attention dot. */
  hasDiscovery: boolean;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles(makeStyles);
  const t = drawerTokens();
  return (
    <PressFeedback
      accessibilityRole="button"
      accessibilityLabel="Open menu"
      pressedScale={0.92}
      onPress={() => {
        vibrate("tap");
        onPress();
      }}
      style={[styles.button, style]}
      testID="drawerButton"
    >
      <View style={styles.avatar} testID="drawerButtonAvatar">
        <FeedAvatar userId={userId} size={32} tokens={t} />
        <View pointerEvents="none" style={styles.glyphSlot}>
          {/* The ring's edge falls on a half pixel (a 17px disc round a 14px one), so it is drawn, not laid out. */}
          <Svg width={GLYPH_SLOT} height={GLYPH_SLOT} style={StyleSheet.absoluteFill}>
            <Circle cx={GLYPH_SLOT / 2} cy={GLYPH_SLOT / 2} r={GLYPH / 2 + GLYPH_RING} fill={t.themeSurface} />
          </Svg>
          <View style={styles.glyph} testID="drawerButtonGlyph">
            <LucideIcon name="menu" size={9} strokeWidth={3.5} color={t.themeSurface} />
          </View>
        </View>
        {hasDiscovery ? (
          <View pointerEvents="none" style={styles.dotRing}>
            <View style={styles.dot} testID="drawerButtonDot" />
          </View>
        ) : null}
      </View>
    </PressFeedback>
  );
}

/**
 * The web rings the glyph and the dot with a spread `box-shadow` in
 * `--theme-surface` — painted outside the element, taking no space — so here
 * each ring is a disc that much larger, centred on the same point.
 */
const GLYPH = 14;
const GLYPH_RING = 1.5;
/** The whole-pixel square the glyph's ring is drawn in. */
const GLYPH_SLOT = GLYPH + 4;
const DOT = 8;
const DOT_RING = 2;

const makeStyles = () => {
  const t = drawerTokens();
  return StyleSheet.create({
    // `.feed-topbar-account`: 2.75rem square, `margin-inline-start: -0.375rem`.
    button: {
      width: 44,
      height: 44,
      marginLeft: -6,
      borderRadius: 22,
      alignItems: "center",
      justifyContent: "center",
    },
    // `.feed-topbar-account-avatar`: the badge anchor, sized to the avatar.
    avatar: { width: 32, height: 32 },
    // `.feed-topbar-account-glyph`: 0.875rem at −2px/−2px, ringed 1.5px.
    glyphSlot: {
      position: "absolute",
      right: -2 - (GLYPH_SLOT - GLYPH) / 2,
      bottom: -2 - (GLYPH_SLOT - GLYPH) / 2,
      width: GLYPH_SLOT,
      height: GLYPH_SLOT,
      alignItems: "center",
      justifyContent: "center",
    },
    glyph: {
      width: GLYPH,
      height: GLYPH,
      borderRadius: GLYPH / 2,
      backgroundColor: t.text,
      alignItems: "center",
      justifyContent: "center",
    },
    // `.feed-topbar-dot`: 0.5rem at −1px/−1px, ringed 2px.
    dotRing: {
      position: "absolute",
      top: -1 - DOT_RING,
      right: -1 - DOT_RING,
      width: DOT + 2 * DOT_RING,
      height: DOT + 2 * DOT_RING,
      borderRadius: DOT / 2 + DOT_RING,
      backgroundColor: t.themeSurface,
      alignItems: "center",
      justifyContent: "center",
    },
    dot: { width: DOT, height: DOT, borderRadius: DOT / 2, backgroundColor: GRADIENT_COLORS[0] },
  });
};
