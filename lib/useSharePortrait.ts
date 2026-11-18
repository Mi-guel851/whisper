"use client";
import { useEffect, useState } from "react";

/** Pre-rasterize a tiny blurred backdrop once, not a CSS blur over a moving
 * screen. Data URLs also make html2canvas's export match the visible preview. */
export function useSharePortrait(url: string | null | undefined) {
  const [photo, setPhoto] = useState<{ source: string; portrait: string; background: string } | null>(null);
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    if (!url) return;
    let alive = true;
    const image = new Image(); image.crossOrigin = "anonymous";
    image.onload = () => {
      if (!alive || !image.naturalWidth || !image.naturalHeight) return;
      try {
        const draw = (width: number, height: number, blur: number) => {
          const canvas = document.createElement("canvas"); canvas.width = width; canvas.height = height;
          const ctx = canvas.getContext("2d"); if (!ctx) throw Error("Canvas unavailable");
          ctx.fillStyle = "#282135"; ctx.fillRect(0, 0, width, height);
          ctx.filter = blur ? `blur(${blur}px)` : "none";
          const scale = Math.max((width + blur * 4) / image.naturalWidth, (height + blur * 4) / image.naturalHeight);
          const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
          ctx.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
          return canvas.toDataURL("image/jpeg", .88);
        };
        const portrait = draw(224, 224, 0), background = draw(240, 427, 18);
        if (alive) { setPhoto({ source: url, portrait, background }); setSettled(url); }
      } catch { if (alive) { setPhoto(null); setSettled(url); } }
    };
    image.onerror = () => { if (alive) { setPhoto(null); setSettled(url); } };
    image.src = url;
    return () => { alive = false; image.onload = image.onerror = null; image.src = ""; };
  }, [url]);
  const active = photo && photo.source === url ? photo : null;
  return { portrait: active?.portrait ?? null, background: active?.background ?? null, ready: !url || settled === url };
}
