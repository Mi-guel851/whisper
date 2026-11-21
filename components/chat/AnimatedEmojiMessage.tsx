"use client";
import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AnimationItem } from "lottie-web";
import { chatEmojiSequences } from "../../shared/chatEmoji";
import { fluentEmojiUrl } from "../../shared/fluentEmoji";
import { emojiArtwork } from "../../shared/lottieEmoji";
import { emojiPlaybackAllowed, emojiPlaybackBudget, loadEmojiArtwork, subscribeEmojiPlayback, watchEmoji } from "../../lib/emojiPlayback";

function Glyph({ emoji, identity, size }: { emoji: string; identity: string; size: number }) {
  const element = useRef<HTMLSpanElement>(null);
  const container = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const allowed = useSyncExternalStore(subscribeEmojiPlayback, emojiPlaybackAllowed, () => false);
  const artwork = emojiArtwork(emoji);
  useEffect(() => {
    if (!artwork || !element.current) return;
    return watchEmoji(element.current, setVisible);
  }, [artwork]);
  useEffect(() => {
    if (!artwork || !visible || !allowed || !container.current) return;
    const target = container.current;
    const abort = new AbortController();
    let player: AnimationItem | undefined;
    let closed = false;
    let release: (() => void) | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      if (closed) return;
      closed = true; clearTimeout(timer); abort.abort();
      player?.destroy(); setReady(false); release?.();
    };
    release = emojiPlaybackBudget.claim(identity, stop);
    if (!release) return;
    timer = setTimeout(stop, artwork.durationMs + 3000);
    // Player code and vector JSON are both lazy. No animation frame updates React.
    void Promise.all([import("lottie-web"), loadEmojiArtwork(artwork.id, abort.signal)]).then(([module, data]) => {
      if (closed) return;
      player = module.default.loadAnimation({ container: target, renderer: "svg", loop: false, autoplay: false, animationData: data, rendererSettings: { progressiveLoad: true, hideOnTransparent: true } });
      player.setSubframe(false);
      player.addEventListener("DOMLoaded", () => { if (closed) return; setReady(true); player?.play(); });
      player.addEventListener("complete", stop);
      player.addEventListener("data_failed", stop);
      player.addEventListener("error", stop);
    }).catch(stop);
    return stop;
  }, [artwork, visible, allowed, identity]);
  const gloss = fluentEmojiUrl(emoji);
  const [glossFailed, setGlossFailed] = useState(false);
  return <span ref={element} role="img" aria-label={emoji} style={{ display: "inline-flex", position: "relative", alignItems: "center", justifyContent: "center", width: size + 2, height: size * 1.38, verticalAlign: "middle", pointerEvents: "none" }}>
    <span aria-hidden="true" style={{ fontSize: size, lineHeight: 1.38, opacity: ready || (gloss && !glossFailed) ? 0 : 1 }}>{emoji}</span>
    {gloss && !glossFailed ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={gloss} alt="" draggable={false} style={{ position: "absolute", width: size, height: size, objectFit: "contain" }} onError={() => setGlossFailed(true)} />
    ) : null}
    <span aria-hidden="true" ref={container} style={{ position: "absolute", width: size, height: size, opacity: ready ? 1 : 0 }} />
  </span>;
}
export default memo(function AnimatedEmojiMessage({ text, messageKey, className = "", size = 52 }: { text: string; messageKey: string; className?: string; size?: number }) {
  const emojis = chatEmojiSequences(text);
  if (!emojis.length) return <span className={className}>{text}</span>;
  return <span className={className} style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center" }}>
    {emojis.map((emoji, index) => <Glyph key={`${emoji}:${index}`} emoji={emoji} identity={`${messageKey}:${index}:${emoji}`} size={size} />)}
  </span>;
});
