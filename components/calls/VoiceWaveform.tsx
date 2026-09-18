"use client";

import { useEffect, useRef } from "react";

type VoiceWaveformProps = {
  analyser: AnalyserNode | null;
  active: boolean;
  bars?: number;
  color?: string;
};

/**
 * A small, glowing voice waveform visualization driven by the live
 * AnalyserNode on the local mic stream. Pure canvas; no audio data leaves
 * the device. The bar count defaults to 24, which is what the call sheet
 * wants. When `analyser` is null (call still connecting), a subtle idle
 * pulse renders instead so the slot is never empty.
 */
export default function VoiceWaveform({
  analyser,
  active,
  bars = 24,
  color = "#25d366",
}: VoiceWaveformProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const idlePhaseRef = useRef(0);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const dpr = typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1;
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const dataArray = analyser ? new Uint8Array(analyser.frequencyBinCount) : null;

    const draw = () => {
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const cx = w / 2;
      const cy = h / 2;
      const barW = Math.max(2, Math.floor(w / (bars * 1.6)));
      const gap = Math.max(1, Math.floor(barW * 0.5));
      const totalW = bars * (barW + gap) - gap;
      const startX = cx - totalW / 2;

      let levels: number[];
      if (analyser && dataArray && active) {
        analyser.getByteFrequencyData(dataArray);
        // Downsample frequency bins into bars. Bias toward lower-mid freqs
        // (that's where voice energy lives).
        levels = new Array(bars).fill(0);
        const usable = Math.floor(dataArray.length * 0.6);
        const step = Math.max(1, Math.floor(usable / bars));
        for (let i = 0; i < bars; i++) {
          let sum = 0;
          for (let j = 0; j < step; j++) {
            sum += dataArray[i * step + j] ?? 0;
          }
          // Normalize 0-255 -> 0-1, with a floor so silence is barely visible,
          // not invisible.
          const avg = sum / step / 255;
          levels[i] = Math.min(1, 0.18 + avg * 1.4);
        }
      } else {
        // Idle: slow breathing sine so the UI feels alive.
        idlePhaseRef.current += 0.04;
        const t = idlePhaseRef.current;
        levels = new Array(bars).fill(0).map((_, i) => {
          const x = (i / (bars - 1) - 0.5) * 2;
          const envelope = Math.max(0, 1 - x * x);
          return 0.16 + 0.14 * envelope * (0.5 + 0.5 * Math.sin(t + i * 0.35));
        });
      }

      for (let i = 0; i < bars; i++) {
        const level = levels[i] ?? 0.1;
        const bh = Math.max(2, Math.floor(h * 0.25 + level * h * 0.7));
        const x = startX + i * (barW + gap);
        const y = cy - bh / 2;
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.4 + level * 0.55;
        const r = Math.min(barW / 2, 3);
        roundRect(ctx, x, y, barW, bh, r);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      rafRef.current = requestAnimationFrame(draw);
    };

    rafRef.current = requestAnimationFrame(draw);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      ro.disconnect();
    };
  }, [analyser, active, bars, color]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      style={{ width: "100%", height: "100%", display: "block" }}
    />
  );
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}
