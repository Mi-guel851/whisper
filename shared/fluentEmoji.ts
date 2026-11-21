/**
 * Glossy emoji artwork for the picker and for emoji-only messages.
 *
 * WhatsApp's picker is not a font. It is a drawn set: rounded, shaded, the
 * same face on every phone. Android's emoji font is the flat set the picker
 * was showing, because both clients painted the glyph with `<Text>` / a text
 * node and let the device font win.
 *
 * This module points at Microsoft's Fluent 3D set (MIT), which is the glossy
 * drawn style — not WhatsApp's art and not Apple's. `fluentEmojiMap.json` is
 * generated from that repo's metadata: one key per glyph, including skin
 * tones, value is the path under `assets/`. Flags, keycaps and multi-person
 * families have no 3D file there; those keep the device glyph.
 *
 * The images are not bundled. A phone fetches a face the first time it is
 * shown and the image cache keeps it. A missing file, or a glyph with no
 * entry, paints the ordinary glyph in the same box so the layout never moves.
 */

import map from "./fluentEmojiMap.json";

const FLUENT_EMOJI_BASE =
  "https://cdn.jsdelivr.net/gh/microsoft/fluentui-emoji@main/assets";

const paths = map as Record<string, string>;

/** Code points with variation selectors removed, lower-case hex, no separators. */
export function emojiArtworkKey(emoji: string): string {
  const value = emoji ?? "";
  let key = "";
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) continue;
    if (codePoint === 0xfe0f || codePoint === 0xfe0e) continue;
    key += codePoint.toString(16);
  }
  return key;
}

/** The glossy PNG for one emoji, or null when this set has no 3D art for it. */
export function fluentEmojiUrl(emoji: string): string | null {
  const path = paths[emojiArtworkKey(emoji)];
  return path ? `${FLUENT_EMOJI_BASE}/${path}` : null;
}
