"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { createEmojiMotionBudget } from "@/shared/chatEmoji";
const claim = createEmojiMotionBudget();
const watches = new Map<Element, (visible: boolean) => void>();
let observer: IntersectionObserver | null = null;
function watch(element: Element, callback: (visible: boolean) => void) {
  if (typeof IntersectionObserver === "undefined") return () => {};
  if (!observer) observer = new IntersectionObserver(entries => {
    for (const entry of entries) watches.get(entry.target)?.(entry.isIntersecting && entry.intersectionRatio >= .6);
  }, { threshold: [.0, .6] });
  watches.set(element, callback); observer.observe(element);
  return () => { watches.delete(element); observer?.unobserve(element); if (!watches.size) { observer?.disconnect(); observer = null; } };
}
/** WAAPI transforms run on the browser compositor; there is no frame loop or
 * transcript state update. A single observer serves all mounted emoji rows. */
export default function EmojiPulse({ id, signature = "", children, className = "" }: { id: string; signature?: string; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const element = ref.current; if (!element) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    let animation: Animation | null = null, release: (() => void) | null = null;
    const stop = () => { animation?.cancel(); animation = null; release?.(); release = null; };
    const animate = (visible: boolean) => {
      if (!visible || reduced.matches || document.visibilityState !== "visible") { stop(); return; }
      if (typeof element.animate !== "function") return;
      const lease = claim(signature ? `${id}:reaction:${signature}` : `${id}:emoji`); if (!lease) return;
      release = lease;
      animation = element.animate([
        { transform: "translateY(0) rotate(0deg) scale(1)" },
        { transform: "translateY(-3px) rotate(5deg) scale(1.10)", offset: .24 },
        { transform: "translateY(1px) rotate(-2deg) scale(1.04)", offset: .52 },
        { transform: "translateY(0) rotate(0deg) scale(1)" },
      ], { duration: 680, easing: "ease-in-out", iterations: 1 });
      void animation.finished.then(lease, lease);
    };
    const dispose = watch(element, animate);
    const hidden = () => { if (document.visibilityState !== "visible" || reduced.matches) stop(); };
    document.addEventListener("visibilitychange", hidden); reduced.addEventListener?.("change", hidden);
    return () => { dispose(); stop(); document.removeEventListener("visibilitychange", hidden); reduced.removeEventListener?.("change", hidden); };
  }, [id, signature]);
  return <span ref={ref} className={`inline-block ${className}`}>{children}</span>;
}
