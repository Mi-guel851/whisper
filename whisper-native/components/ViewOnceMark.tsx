import { VIEW_ONCE_NUMERAL_PATH, VIEW_ONCE_RING_DASH } from "../../shared/viewOncePresentation";
import React from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";

/**
 * THE VIEW ONCE MARK — one glyph, everywhere the mode is represented.
 *
 * The visual language is WhatsApp's single-view indicator, as requested: a
 * numeral 1 inside a circular outline. The proportions follow the reference
 * (numeral ≈ 55% of the ring's diameter, ring stroke ≈ 7.5% of diameter) so
 * it reads at 12 px in a chat list and at 20 px on a bubble; the colours are
 * Whisper's — the caller passes the bubble's ink, so the mark belongs to
 * this app and merely speaks the familiar dialect.
 *
 * Drawn as vector paths, not a font glyph and not an emoji: the numeral is a
 * path, so it renders identically on every Android font stack, rasterises
 * once, and costs no text layout in a scrolling row. One component, so the
 * conversation bubble, the voice player, the composer previews and the
 * inbox list can never drift into four near-miss versions of the same sign.
 *
 * `opened` is the consumed state: the ring stays, the numeral leaves — the
 * "already seen" hollow circle the reference uses — drawn at reduced
 * strength by the caller via `color`/`opacity`.
 */
export function ViewOnceMark({
  size = 18,
  color,
  opened = false,
  opacity = 1,
  style,
}: {
  /** Diameter in dp. Legible from 12 (list) to 22 (bubble hero). */
  size?: number;
  /** Ring + numeral ink — pass the surrounding text's colour. */
  color: string;
  /** Consumed: hollow ring, no numeral. */
  opened?: boolean;
  opacity?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      style={[{ width: size, height: size, opacity }, style]}
      accessible={false}
      importantForAccessibility="no"
      pointerEvents="none"
    >
      <Svg width={size} height={size} viewBox="0 0 24 24">
        <Circle
          cx={12}
          cy={12}
          r={9.1}
          fill="none"
          stroke={color}
          strokeWidth={1.8}
          strokeDasharray={VIEW_ONCE_RING_DASH}
          strokeLinecap="round"
        />
        {opened ? null : (
          /* A bold grotesque "1": flagged stem with a foot serif, sized to
             ~52% of the ring diameter and optically centred (the glyph's
             visual weight sits left of the stem, so it nudges right). */
          <Path
            d={VIEW_ONCE_NUMERAL_PATH}
            fill={color}
          />
        )}
      </Svg>
    </View>
  );
}
