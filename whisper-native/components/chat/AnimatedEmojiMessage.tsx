import { memo, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Text, View, useWindowDimensions } from "react-native";
import { Image } from "expo-image";
import LottieView from "lottie-react-native";
import { chatEmojiSequences } from "../../../shared/chatEmoji";
import { fluentEmojiUrl } from "../../../shared/fluentEmoji";
import { emojiArtwork } from "../../../shared/lottieEmoji";
import { nativeEmojiSource } from "../../lib/nativeEmojiSource";
import { emojiFrame, emojiMaxBox, emojiSafeLineHeight, type EmojiFrame } from "../../lib/emojiFit";
import { emojiPlaybackAllowed, emojiPlaybackBudget, subscribeEmojiPlayback } from "../../lib/emojiPlayback";
import { ChatEmojiContext } from "./EmojiPulse";
import { ChatMediaScopeContext } from "./MediaScope";

type Props = { text: string | null; messageKey: string; visibilityKey?: string; glyphSize?: number; glyphLineHeight?: number; color?: string; animate?: boolean };

function frameFor(size: number, line: number, fontScale: number, maxBox?: number): EmojiFrame {
  const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
  const frame = emojiFrame(size, scale, maxBox);
  const asked = Math.ceil(Math.max(line, size) * scale);
  if (asked <= frame.box) return frame;
  const box = maxBox ? Math.min(maxBox, asked) : asked;
  return { fontSize: Math.min(frame.fontSize, Math.max(1, box - 2)), lineHeight: box, box };
}

/** Actual vector artwork plays in the native renderer. No JS frame updates,
 * glyph shaking, looping, or persistent offscreen player instances. */
function Glyph({ emoji, identity, visibilityKey, frame, color, animate }: {
  emoji: string; identity: string; visibilityKey: string; frame: EmojiFrame; color?: string; animate: boolean;
}) {
  const { visibility, active } = useContext(ChatEmojiContext);
  const scope = useContext(ChatMediaScopeContext);
  const subscribe = useCallback((listener: () => void) => visibility.subscribe(visibilityKey, listener), [visibility, visibilityKey]);
  const visible = useSyncExternalStore(subscribe, () => visibility.has(visibilityKey), () => false);
  const allowed = useSyncExternalStore(subscribeEmojiPlayback, emojiPlaybackAllowed, () => false);
  const artwork = emojiArtwork(emoji);
  const player = useRef<LottieView>(null);
  const [session, setSession] = useState<{ loaded: () => void; stop: () => void } | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!artwork || !animate || !active || !visible || !allowed || (scope && !scope.isActive())) return;
    let closed = false;
    let release: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (closed) return;
      closed = true; clearTimeout(timer);
      player.current?.reset();
      setSession(null); setReady(false); release?.();
    };
    release = emojiPlaybackBudget.claim(identity, stop);
    if (!release) return;
    setReady(false);
    setSession({ stop, loaded: () => {
      if (closed) return;
      if (!emojiPlaybackAllowed() || (scope && !scope.isActive())) { stop(); return; }
      setReady(true); player.current?.play();
    } });
    timer = setTimeout(stop, artwork.durationMs + 3000);
    // Stop the native resource directly even if React freezes a retained route.
    const unsubscribe = scope?.subscribe(stop);
    return () => { unsubscribe?.(); stop(); };
  }, [artwork, animate, active, visible, allowed, identity, scope]);
  const art = (frame.box - frame.fontSize) / 2;
  const gloss = fluentEmojiUrl(emoji);
  const [glossFailed, setGlossFailed] = useState(false);
  return <View accessible accessibilityLabel={emoji} pointerEvents="none" style={{ width: frame.box, height: frame.box, alignItems: "center", justifyContent: "center", overflow: "visible" }}>
    {/* The Text IS the square. A shrink-wrapped glyph is clipped to its advance
        width on Android, which is how a larger font or a high-DPI face loses
        its edges. Scaling is already in `frame` — leave font scaling off. */}
    <Text
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      allowFontScaling={false}
      style={{ width: frame.box, height: frame.box, fontSize: frame.fontSize, lineHeight: frame.lineHeight, textAlign: "center", textAlignVertical: "center", includeFontPadding: false, color, opacity: ready || (gloss && !glossFailed) ? 0 : 1 }}
    >{emoji}</Text>
    {gloss && !glossFailed ? (
      <Image source={{ uri: gloss }} cachePolicy="disk" contentFit="contain" recyclingKey={gloss} onError={() => setGlossFailed(true)} style={{ position: "absolute", width: frame.fontSize, height: frame.fontSize, left: art, top: art }} />
    ) : null}
    {session && artwork ? <LottieView
      ref={player} source={nativeEmojiSource(artwork.id)} autoPlay={false} loop={false}
      cacheComposition={false} renderMode="AUTOMATIC"
      style={{ position: "absolute", width: frame.fontSize, height: frame.fontSize, left: art, top: art }}
      onAnimationLoaded={session.loaded}
      onAnimationFinish={session.stop}
      onAnimationFailure={session.stop}
    /> : null}
  </View>;
}
export default memo(function AnimatedEmojiMessage({ text, messageKey, visibilityKey = messageKey, glyphSize = 52, glyphLineHeight = 72, color, animate = true }: Props) {
  const { fontScale, width } = useWindowDimensions();
  const maxBox = emojiMaxBox(width);
  const emojis = chatEmojiSequences(text);
  if (!emojis.length) {
    const scale = Number.isFinite(fontScale) && fontScale > 0 ? fontScale : 1;
    const fontSize = glyphSize * scale;
    return <Text allowFontScaling={false} style={{ color, fontSize, lineHeight: emojiSafeLineHeight(fontSize) }}>{text}</Text>;
  }
  const frame = frameFor(glyphSize, glyphLineHeight, fontScale, maxBox);
  return <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", maxWidth: maxBox ?? "100%" }}>
    {emojis.map((emoji, index) => <Glyph key={`${emoji}:${index}`} emoji={emoji} identity={`${messageKey}:${index}:${emoji}`} visibilityKey={visibilityKey} frame={frame} color={color} animate={animate} />)}
  </View>;
});
