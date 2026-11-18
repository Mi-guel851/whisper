/** Google Noto Animated Emoji, CC BY 4.0. See emoji-lottie/NOTICE.md.
 * Match complete sequences only: never replace a skin tone or ZWJ sequence
 * with unrelated artwork. JSON is loaded only after acquiring a player slot. */
export const LOTTIE_EMOJI = [
  { id: "1f389", emoji: "🎉", durationMs: 1533 },
  { id: "1f44d", emoji: "👍", durationMs: 1200 },
  { id: "1f44f", emoji: "👏", durationMs: 733 },
  { id: "1f494", emoji: "💔", durationMs: 3300 },
  { id: "1f49c", emoji: "💜", durationMs: 1833 },
  { id: "1f4af", emoji: "💯", durationMs: 2250 },
  { id: "1f525", emoji: "🔥", durationMs: 1083 },
  { id: "1f602", emoji: "😂", durationMs: 1967 },
  { id: "1f604", emoji: "😄", durationMs: 2333 },
  { id: "1f609", emoji: "😉", durationMs: 2500 },
  { id: "1f60d", emoji: "😍", durationMs: 1717 },
  { id: "1f60e", emoji: "😎", durationMs: 2417 },
  { id: "1f618", emoji: "😘", durationMs: 1750 },
  { id: "1f621", emoji: "😡", durationMs: 3000 },
  { id: "1f622", emoji: "😢", durationMs: 1833 },
  { id: "1f62d", emoji: "😭", durationMs: 2000 },
  { id: "1f62e", emoji: "😮", durationMs: 2533 },
  { id: "1f631", emoji: "😱", durationMs: 1700 },
  { id: "1f633", emoji: "😳", durationMs: 2000 },
  { id: "1f64f", emoji: "🙏", durationMs: 2000 },
  { id: "1f923", emoji: "🤣", durationMs: 1000 },
  { id: "1f970", emoji: "🥰", durationMs: 1633 },
  { id: "1f973", emoji: "🥳", durationMs: 1800 },
  { id: "2764_fe0f", emoji: "❤️", durationMs: 1833 },
 ] as const;
export type EmojiArtwork = (typeof LOTTIE_EMOJI)[number];
const lookup = new Map<string, EmojiArtwork>(LOTTIE_EMOJI.map(a => [a.emoji.replace(/\uFE0F/g, ""), a]));
export function emojiArtwork(emoji: string): EmojiArtwork | undefined {
  return lookup.get(emoji.replace(/\uFE0F/g, ""));
}
