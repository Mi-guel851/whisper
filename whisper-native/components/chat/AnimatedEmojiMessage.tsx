import { memo, useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Text, View } from "react-native";
import LottieView from "lottie-react-native";
import { chatEmojiSequences } from "../../../shared/chatEmoji";
import { emojiArtwork } from "../../../shared/lottieEmoji";
import { nativeEmojiSource } from "../../lib/nativeEmojiSource";
import { emojiPlaybackAllowed, emojiPlaybackBudget, subscribeEmojiPlayback } from "../../lib/emojiPlayback";
import { ChatEmojiContext } from "./EmojiPulse";
import { ChatMediaScopeContext } from "./MediaScope";

type Props = { text: string | null; messageKey: string; visibilityKey?: string; glyphSize?: number; glyphLineHeight?: number; color?: string; animate?: boolean };
/** Actual vector artwork plays in the native renderer. No JS frame updates,
 * glyph shaking, looping, or persistent offscreen player instances. */
function Glyph({ emoji, identity, visibilityKey, size, height, color, animate }: {
  emoji: string; identity: string; visibilityKey: string; size: number; height: number; color?: string; animate: boolean;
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
  return <View accessible accessibilityLabel={emoji} pointerEvents="none" style={{ width: size + 2, height, alignItems: "center", justifyContent: "center" }}>
    <Text accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={{ fontSize: size, lineHeight: height, color, opacity: ready ? 0 : 1 }}>{emoji}</Text>
    {session && artwork ? <LottieView
      ref={player} source={nativeEmojiSource(artwork.id)} autoPlay={false} loop={false}
      cacheComposition={false} renderMode="AUTOMATIC"
      style={{ position: "absolute", width: size, height: size }}
      onAnimationLoaded={session.loaded}
      onAnimationFinish={session.stop}
      onAnimationFailure={session.stop}
    /> : null}
  </View>;
}
export default memo(function AnimatedEmojiMessage({ text, messageKey, visibilityKey = messageKey, glyphSize = 52, glyphLineHeight = 72, color, animate = true }: Props) {
  const emojis = chatEmojiSequences(text);
  if (!emojis.length) return <Text style={{ color, fontSize: glyphSize, lineHeight: glyphLineHeight }}>{text}</Text>;
  return <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap" }}>
    {emojis.map((emoji, index) => <Glyph key={`${emoji}:${index}`} emoji={emoji} identity={`${messageKey}:${index}:${emoji}`} visibilityKey={visibilityKey} size={glyphSize} height={glyphLineHeight} color={color} animate={animate} />)}
  </View>;
});
