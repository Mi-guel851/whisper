/**
 * NOTO ANIMATED EMOJI — the asset contract, shared by web and native.
 *
 * WHAT THIS IS FOR (2026-11-18, "the emoji animations look lame and weak; make
 * them RCS-grade").
 *
 * The bespoke engine in `shared/animatedEmoji.ts` animates a curated registry of
 * emoji with authored keyframes and hand-drawn SVG particles. It is cheap and it
 * never leaves the device — but it is an *impression* of an emoji moving, not
 * the emoji moving. Google Messages plays Noto's own animated artwork, and that
 * is what this file points at.
 *
 * WHY WEBP AND NOT LOTTIE
 *
 * The obvious port is `lottie-react-native` + a disk cache of `lottie.json`
 * files. It is the wrong trade here, for three reasons that all point the same
 * way:
 *
 *  1. **Lottie is a native module.** It cannot arrive over the air. Every phone
 *     running today would need a fresh APK before a single emoji animated — and
 *     this app has just spent a day proving how easily a bundle fails to land.
 *  2. **Animated WebP costs the JS thread nothing.** The decoder lives in the
 *     platform image pipeline (Glide on Android, the compositor on the web):
 *     frames are produced off the JS thread entirely, which is the actual
 *     requirement behind "zero JS-thread blocking" — and it is *more* true than
 *     a Lottie view, whose JSON still has to be parsed and driven by a native
 *     player.
 *  3. **The caches are already built.** `expo-image` keeps a disk cache keyed by
 *     URL with `cachePolicy="disk"`; a browser keeps its own. Noto's animated
 *     set is the same artwork Google ships, so the look is exactly RCS without
 *     bundling 3,000 illustrations into the binary.
 *
 * The fallback is the still glyph, always: an emoji that cannot be fetched is
 * rendered as text by the caller, in a box of the same size, so nothing shifts.
 *
 * This module is pure — no fetch, no filesystem, no React — so both renderers
 * (`components/chat/AnimatedEmoji.tsx` on web,
 * `whisper-native/components/chat/AnimatedEmoji.tsx` in the app) agree on the
 * address and the duration without either owning the rules.
 */

/** Noto's animated-emoji host. Google's own CDN for the RCS artwork. */
export const NOTO_EMOJI_BASE = "https://fonts.gstatic.com/s/e/notoemoji/latest";

/** The raster size these files are published at, in px. */
export type NotoEmojiSize = 512 | 256;

/**
 * How long one animated emoji may hold the screen, in ms.
 *
 * Noto's WebPs loop forever, which is right for a sticker and wrong for a chat
 * transcript: a hundred historical rows each decoding frames is exactly the
 * GPU spike the shared controller exists to prevent. A bounded play window means
 * the animation reads as an *arrival* — the emoji performs once, then settles
 * into the still glyph — and a row that scrolls back into view is still.
 */
export const NOTO_EMOJI_PLAY_MS = 3000;

/**
 * THE FILENAME RULE.
 *
 * Noto names a file by its code points: lowercase hex, joined with `_`, with
 * the presentation selectors dropped. So:
 *
 *   😂              → 1f602
 *   ❤️               → 2764          (U+2764 U+FE0F: the selector is not part of the name)
 *   👨‍👩‍👧‍👦          → 1f468_200d_1f469_200d_1f467_200d_1f466
 *   👍🏽             → 1f44d_1f3fd   (skin tone is kept — it is a different picture)
 *
 * `FE0E` (text presentation) is stripped for the same reason as `FE0F`: neither
 * selector selects a picture, so neither can be part of a picture's filename.
 * Every other code point — ZWJ, keycap, tag characters — is kept, because it
 * changes which glyph is drawn.
 */
export function emojiToNotoHex(emoji: string): string | null {
  const value = (emoji ?? "").trim();
  if (!value) return null;
  const parts: string[] = [];
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint === undefined) continue;
    const hex = codePoint.toString(16).toLowerCase();
    if (hex === "fe0f" || hex === "fe0e") continue;
    parts.push(hex);
  }
  /* A string made only of selectors names nothing. */
  return parts.length > 0 ? parts.join("_") : null;
}

/** The animated WebP for one emoji, or `null` when it has no code points. */
export function notoEmojiUrl(emoji: string, size: NotoEmojiSize = 512): string | null {
  const hex = emojiToNotoHex(emoji);
  return hex ? `${NOTO_EMOJI_BASE}/${hex}/${size}.webp` : null;
}

/**
 * The same clip as an animated GIF — and WHY NATIVE ASKS FOR THIS ONE.
 *
 * Animated WebP decoding is not part of every native image pipeline: on
 * Android it needs the extra `webpdecoder` Glide component, and on iOS the
 * WebP *coder* is a separate SDWebImage pod. When it is missing you do not get
 * an error — you get the first frame, forever, which reads exactly like "the
 * animation is not working".
 *
 * Animated GIF has been in Fresco, Glide and SDWebImage since forever, with no
 * extra dependency on any of them, so the native renderer asks for the GIF and
 * the web renderer keeps the smaller WebP (every browser we target animates it).
 * Google publishes all three formats for this reason; the gallery page at
 * googlefonts.github.io/noto-emoji-animation offers the same choice.
 */
export function notoEmojiGifUrl(emoji: string, size: NotoEmojiSize = 512): string | null {
  const hex = emojiToNotoHex(emoji);
  return hex ? `${NOTO_EMOJI_BASE}/${hex}/${size}.gif` : null;
}

/**
 * The same emoji as Lottie, for a caller that already has a player.
 *
 * Nothing in this app uses it today (see the header), and that is deliberate —
 * it exists so the address lives in one place if a future shell ever ships a
 * native player that can take it.
 */
export function notoEmojiLottieUrl(emoji: string): string | null {
  const hex = emojiToNotoHex(emoji);
  return hex ? `${NOTO_EMOJI_BASE}/${hex}/lottie.json` : null;
}

/* ------------------------------------------------------------------------ */
/* What counts as "one emoji"                                                */
/* ------------------------------------------------------------------------ */

/*
 * Deliberately the same shape as the row policy in the bespoke engine
 * (`shared/animatedEmoji.ts`), minus the registry check: Noto has artwork for
 * every emoji, so "is this a single emoji" no longer means "is this one of the
 * forty we drew". Property escapes make the definition exact; an engine without
 * them falls back to the bounded ranges, which recognises slightly less instead
 * of throwing at import.
 */
const fallbackRanges = "[\\u{1F000}-\\u{1F3FA}\\u{1F400}-\\u{1FAFF}\\u2600-\\u27BF\\u2300-\\u23FF]";
let pictograph = fallbackRanges;
let modifierBase = fallbackRanges;
try {
  new RegExp("\\p{Extended_Pictographic}", "u");
  new RegExp("\\p{Emoji_Modifier_Base}", "u");
  pictograph = "\\p{Extended_Pictographic}";
  modifierBase = "\\p{Emoji_Modifier_Base}";
} catch {
  /* Older JS engines keep the bounded fallback. */
}
const emojiUnit = `(?:${modifierBase}\\uFE0F?[\\u{1F3FB}-\\u{1F3FF}]|${pictograph}\\uFE0F?)`;
const emojiCluster = `\\u{1F3F4}[\\u{E0061}-\\u{E007A}]{2,8}\\u{E007F}|[\\u{1F1E6}-\\u{1F1FF}]{2}|[0-9#*]\\uFE0F?\\u20E3|${emojiUnit}(?:\\u200D${emojiUnit})*`;
const EMOJI_RUN = new RegExp(emojiCluster, "gu");
const MAY_CONTAIN_EMOJI = /[\u2300-\u27BF\u{1F000}-\u{1FAFF}\uFE0F\u20E3\u{E0061}-\u{E007E}]/u;
const MAX_SINGLE_EMOJI_TEXT = 64;

/**
 * True when the message is exactly one emoji and nothing else.
 *
 * "One emoji" includes a skin tone, a gender sign, a keycap, a flag or a whole
 * ZWJ family, because the cluster pattern treats each of those as one unit.
 * Leading and trailing whitespace is ignored; any other character — a full
 * stop, a caption, a second emoji — makes it `false`, which is what keeps
 * animated artwork out of ordinary bubbles.
 */
export function isSingleEmojiMessage(text: string | null | undefined): boolean {
  if (!text) return false;
  const compact = text.replace(/\s/g, "");
  if (!compact || compact.length > MAX_SINGLE_EMOJI_TEXT) return false;
  if (!MAY_CONTAIN_EMOJI.test(compact)) return false;
  const runs = compact.match(EMOJI_RUN);
  return Boolean(runs && runs.length === 1 && runs[0] === compact);
}

/**
 * The one emoji a message represents, if it is a single-emoji message.
 *
 * Returned exactly as it was sent — the payload is never normalised for the
 * reader — with only the surrounding whitespace trimmed.
 */
export function singleEmojiOf(text: string | null | undefined): string | null {
  if (!isSingleEmojiMessage(text)) return null;
  return (text ?? "").trim();
}

/**
 * Every glyph of an EMOJI-ONLY message, or an empty list.
 *
 * The Noto set is the animation: unlike the bespoke engine, this does not ask
 * whether we happen to have authored kinematics for a glyph — 😭, 🫠 and 🥹 all
 * animate because Google drew them. What it does ask is that the bubble really
 * is emoji and nothing else, because that is the RCS rule (a caption is a
 * caption) and because a paragraph of text with four emoji in it must never
 * become four decoders.
 *
 * `MAX_EMOJI_RUNS` is deliberately small: an emoji message in a chat is one to
 * three glyphs; past that it is decoration, and it renders as text.
 */
export const MAX_EMOJI_RUNS = 3;

export function emojiOnlyRuns(text: string | null | undefined): string[] {
  if (!text) return [];
  const compact = text.replace(/\s/g, "");
  if (!compact || compact.length > MAX_SINGLE_EMOJI_TEXT) return [];
  if (!MAY_CONTAIN_EMOJI.test(compact)) return [];
  const runs = compact.match(EMOJI_RUN);
  if (!runs || runs.join("") !== compact) return [];
  if (runs.length > MAX_EMOJI_RUNS) return [];
  return runs;
}
