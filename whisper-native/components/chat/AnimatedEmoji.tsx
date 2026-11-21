import { Image } from "expo-image";
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";

import { emojiFrame, emojiMaxBox } from "@/lib/emojiFit";
import { hapticsEnabled, vibrate } from "@/lib/haptics";
import { fluentEmojiUrl } from "../../../shared/fluentEmoji";
import { NOTO_EMOJI_PLAY_MS, emojiToNotoHex, notoEmojiGifUrl } from "../../../shared/notoEmoji";
import { isAnimatedEmojisEnabled } from "@/lib/animatedEmojiPreference";

/**
 * `<AnimatedEmoji />` — Noto's animated artwork on the native side.
 *
 * WHY `expo-image` AND NOT A LOTTIE VIEW
 *
 * An animated WebP decoded by the platform image pipeline (Glide on Android)
 * produces its frames on a decoding thread, not on the JS thread, and `expo-image`
 * already keeps a **disk cache keyed by URL** (`cachePolicy="disk"`) — the file
 * that was fetched once is played from disk afterwards, offline included. A
 * Lottie view would have meant a new native module (an APK, not an OTA), a JSON
 * parse per mount, and a hand-written cache manager to get back to where
 * `expo-image` already is. `shared/notoEmoji.ts` documents the trade in full.
 *
 * WHAT THE CALLER CAN RELY ON
 *
 *  - The still glyph and the artwork share one square, so swapping between them
 *    never shifts layout. That square follows the system font scale and is
 *    larger than the em size, so a high-DPI or large-font face is not shaved.
 *    Artwork that is loading, missing (404) or refused by the preference leaves
 *    exactly the emoji that was sent, in that same square.
 *  - Playback is bounded by `NOTO_EMOJI_PLAY_MS`. Noto loops forever; a recycled
 *    list holding dozens of these would decode dozens of loops. The emoji
 *    performs once and settles — the RCS arrival, at a price the phone can pay.
 *  - A 404 is remembered for the session (`failedHexes`), so a missing file is
 *    never requested again — not on scroll, not on re-mount.
 *  - `React.memo` with explicit prop comparison: the transcript re-renders on
 *    every keystroke, and an emoji whose props did not change must not restart.
 */

/** Hex codes that answered with an error this session. Never requested twice. */
const failedHexes = new Set<string>();

let playToken = 0;

type Props = {
  /** The emoji as sent — the still glyph is never normalized. */
  emoji: string;
  size: number;
  /** Play on mount. Historical rows pass `false` and stay still. */
  autoPlay?: boolean;
  /** Loop while mounted. For the reaction strip only — never a message row. */
  loop?: boolean;
  /** Tap replays the arrival. Unnecessary (and off) for the looping strip. */
  enableTapToReplay?: boolean;
  /** Announced to a screen reader. Omitted → decorative. */
  label?: string;
  style?: object;
};

function AnimatedEmojiImpl({
  emoji,
  size,
  autoPlay = true,
  loop = false,
  enableTapToReplay = true,
  label,
  style,
}: Props) {
  const hex = useMemo(() => emojiToNotoHex(emoji), [emoji]);
  const url = useMemo(() => notoEmojiGifUrl(emoji, 256), [emoji]);
  const [failed, setFailed] = useState(() => (hex ? failedHexes.has(hex) : true));
  const [playing, setPlaying] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [token, setToken] = useState(0);
  const endTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* A recycled row is a new emoji: drop the previous artwork rather than let it
     show under the new glyph for a frame. */
  useEffect(() => {
    setFailed(hex ? failedHexes.has(hex) : true);
    setLoaded(false);
  }, [hex]);

  const clearTimer = useCallback(() => {
    if (endTimer.current) {
      clearTimeout(endTimer.current);
      endTimer.current = null;
    }
  }, []);

  const start = useCallback(() => {
    if (!url || failed || !isAnimatedEmojisEnabled()) return;
    playToken += 1;
    setToken(playToken);
    setLoaded(false);
    setPlaying(true);
    clearTimer();
    if (!loop) {
      /* The only timer in this component, and its job is to *give the slot
         back*, not to drive a frame. */
      endTimer.current = setTimeout(() => {
        endTimer.current = null;
        setPlaying(false);
      }, NOTO_EMOJI_PLAY_MS);
    }
  }, [clearTimer, failed, loop, url]);

  useEffect(() => {
    if (!autoPlay) return;
    start();
    return clearTimer;
  }, [autoPlay, clearTimer, start]);

  useEffect(() => () => {
    clearTimer();
  }, [clearTimer]);

  const replay = useCallback(() => {
    if (!enableTapToReplay) return;
    clearTimer();
    setPlaying(false);
    /* Re-mounting the image with a new token is the replay: `start` bumps it. */
    start();
    if (hapticsEnabled()) vibrate("tap");
  }, [clearTimer, enableTapToReplay, start]);

  const { fontScale, width } = useWindowDimensions();
  const frame = emojiFrame(size, fontScale, emojiMaxBox(width));
  const box = { width: frame.box, height: frame.box };
  const artBox = {
    position: "absolute" as const,
    width: frame.fontSize,
    height: frame.fontSize,
    left: (frame.box - frame.fontSize) / 2,
    top: (frame.box - frame.fontSize) / 2,
  };
  const showArtwork = playing && !failed && Boolean(url);
  const gloss = fluentEmojiUrl(emoji);

  const content = (
    <View
      style={[styles.box, box, style]}
      accessibilityRole={label ? "image" : undefined}
      accessibilityLabel={label}
      accessibilityElementsHidden={!label}
      importantForAccessibility={label ? "yes" : "no-hide-descendants"}
    >
      <Text
        style={[
          styles.glyph,
          { width: frame.box, height: frame.box, fontSize: frame.fontSize, lineHeight: frame.lineHeight, opacity: (showArtwork && loaded) || gloss ? 0 : 1 },
        ]}
        allowFontScaling={false}
      >
        {emoji}
      </Text>
      {gloss ? (
        <Image source={{ uri: gloss }} style={artBox} contentFit="contain" cachePolicy="disk" recyclingKey={gloss} />
      ) : null}
      {showArtwork && url ? (
        <Image
          key={token}
          source={{ uri: url }}
          style={artBox}
          contentFit="contain"
          cachePolicy="disk"
          transition={0}
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (hex) failedHexes.add(hex);
            setFailed(true);
            setPlaying(false);
          }}
        />
      ) : null}
    </View>
  );

  if (!enableTapToReplay || loop) return content;

  return (
    <Pressable
      onPress={replay}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label ?? `${emoji}, play animation`}
      style={box}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { alignItems: "center", justifyContent: "center", overflow: "visible" },
  glyph: { textAlign: "center", textAlignVertical: "center", includeFontPadding: false },
});

const AnimatedEmoji = memo(AnimatedEmojiImpl, (prev, next) => (
  prev.emoji === next.emoji
  && prev.size === next.size
  && prev.autoPlay === next.autoPlay
  && prev.loop === next.loop
  && prev.enableTapToReplay === next.enableTapToReplay
  && prev.label === next.label
));

export default AnimatedEmoji;
