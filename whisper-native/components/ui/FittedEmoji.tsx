import { Platform, Text, useWindowDimensions, type StyleProp, type TextStyle } from "react-native";

import { emojiFrame, emojiMaxBox } from "@/lib/emojiFit";

/**
 * One emoji, in a square that follows the system font scale and never clips
 * the glyph. `maxBox` caps it so a chip, a grid cell or a narrow phone still
 * holds the whole face. The scale is applied here — do not also leave font
 * scaling on, or the ink grows out of the square a second time.
 */
export function FittedEmoji({
  emoji,
  size,
  maxBox,
  color,
  style,
}: {
  emoji: string;
  size: number;
  maxBox?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
}) {
  const { fontScale, width } = useWindowDimensions();
  const limit = maxBox ?? emojiMaxBox(width);
  const frame = emojiFrame(size, fontScale, limit);
  return (
    <Text
      allowFontScaling={false}
      style={[
        style,
        {
          width: frame.box,
          height: frame.box,
          fontSize: frame.fontSize,
          lineHeight: frame.lineHeight,
          textAlign: "center",
          textAlignVertical: "center",
          includeFontPadding: false,
          fontFamily: Platform.OS === "android" ? "sans-serif" : undefined,
          color,
        },
      ]}
    >
      {emoji}
    </Text>
  );
}
