import React, { useCallback, useId, useState } from "react";
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import Svg, { ClipPath, Defs, G, LinearGradient, RadialGradient, Rect, Stop } from "react-native-svg";

import type { CssShadow } from "./drawerTokens";

/**
 * CSS paint, reproduced in react-native-svg for the feed drawer port.
 *
 * Three things the web drawer draws that React Native has no style for:
 *
 * - `linear-gradient(<angle>deg, …)`. CSS angles are measured in the box's own
 *   pixel space, with the gradient line sized so the corners land exactly on
 *   the first and last stops. A unit-square start/end pair only matches that on
 *   a square box; on a 176×41 pill it tilts the bands visibly. So the gradient
 *   is laid out in `userSpaceOnUse` from the measured box.
 * - `box-shadow`. The app scrubs platform shadows everywhere (`useStyles` in
 *   lib/theme.ts — iOS blooms a layer shadow into a halo), so these are not
 *   platform shadows: each layer is painted as SVG gradients carrying the
 *   Gaussian falloff a browser uses (σ = blur ÷ 2), under an opaque surface,
 *   the way the browser paints them.
 * - `inset 0 1px 0` rims (`--elev-rim`), as a one-sided border.
 */

/** A document-unique SVG id. Ids are global on the web renderer and a repeat would repaint the wrong gradient. */
export function useSvgId(prefix: string): string {
  return `${prefix}${useId().replace(/[^A-Za-z0-9_-]/g, "")}`;
}

export type BoxSize = { width: number; height: number };

/** The laid-out size of a view, updated only when it actually changes. */
export function useBoxSize(): [BoxSize | null, (event: LayoutChangeEvent) => void] {
  const [size, setSize] = useState<BoxSize | null>(null);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setSize((previous) =>
      previous && previous.width === width && previous.height === height ? previous : { width, height },
    );
  }, []);
  return [size, onLayout];
}

/**
 * The gradient line of CSS `linear-gradient(<angle>deg)` over a `width`×`height`
 * box: through the centre, pointing along the angle (0deg = up, clockwise),
 * long enough that the corners project onto 0% and 100%.
 */
export function cssGradientLine(angleDeg: number, width: number, height: number) {
  const radians = (angleDeg * Math.PI) / 180;
  const dx = Math.sin(radians);
  const dy = -Math.cos(radians);
  const half = (Math.abs(width * dx) + Math.abs(height * dy)) / 2;
  const cx = width / 2;
  const cy = height / 2;
  return { x1: cx - dx * half, y1: cy - dy * half, x2: cx + dx * half, y2: cy + dy * half };
}

export type GradientStop = { offset: number; color: string; opacity?: number };

/**
 * An absolutely positioned CSS `linear-gradient(<angle>deg, stops…)` filling
 * its parent. `radius` rounds the painted shape itself (`"pill"` = half the
 * height), which keeps the edge anti-aliased by SVG instead of relying on the
 * parent's clip.
 *
 * `tileInset` reproduces a background under a transparent border of that
 * width. CSS lays the gradient out on the padding box (`background-origin`)
 * and repeats it under the border (`background-repeat`), so the 1px ring along
 * the top edge shows the tile's bottom rows, and so on round the edge.
 */
export function CssLinearGradient({
  angle,
  stops,
  radius = 0,
  tileInset = 0,
  style,
}: {
  angle: number;
  stops: GradientStop[];
  radius?: number | "pill";
  tileInset?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const [size, onLayout] = useBoxSize();
  const id = useSvgId("lg");
  const renderStops = () =>
    stops.map((stop, index) => (
      <Stop key={index} offset={stop.offset} stopColor={stop.color} stopOpacity={stop.opacity ?? 1} />
    ));

  let body: React.ReactNode = null;
  if (size) {
    const { width: w, height: h } = size;
    const r = radius === "pill" ? h / 2 : Math.min(radius, w / 2, h / 2);
    const inset = Math.min(tileInset, w / 2, h / 2);
    if (inset > 0) {
      const tileW = w - 2 * inset;
      const tileH = h - 2 * inset;
      const line = cssGradientLine(angle, tileW, tileH);
      // The eight neighbours first, reaching 1px under the centre tile so its
      // anti-aliased edge blends onto the right colour rather than a seam.
      const tiles: { key: string; x: number; y: number; w: number; h: number; ox: number; oy: number }[] = [];
      for (const j of [-1, 0, 1]) {
        for (const i of [-1, 0, 1]) {
          if (i === 0 && j === 0) continue;
          const ox = inset + i * tileW;
          const oy = inset + j * tileH;
          const grow = 1;
          tiles.push({
            key: `${i}${j}`,
            x: ox - (i === 1 ? grow : 0),
            y: oy - (j === 1 ? grow : 0),
            w: tileW + (i === 0 ? 0 : grow),
            h: tileH + (j === 0 ? 0 : grow),
            ox,
            oy,
          });
        }
      }
      tiles.push({ key: "00", x: inset, y: inset, w: tileW, h: tileH, ox: inset, oy: inset });
      body = (
        <Svg width={w} height={h}>
          <Defs>
            <ClipPath id={`${id}clip`}>
              <Rect x={0} y={0} width={w} height={h} rx={r} ry={r} />
            </ClipPath>
            {tiles.map((tile, index) => (
              <LinearGradient
                key={tile.key}
                id={`${id}t${index}`}
                gradientUnits="userSpaceOnUse"
                x1={line.x1 + tile.ox}
                y1={line.y1 + tile.oy}
                x2={line.x2 + tile.ox}
                y2={line.y2 + tile.oy}
              >
                {renderStops()}
              </LinearGradient>
            ))}
          </Defs>
          <G clipPath={`url(#${id}clip)`}>
            {tiles.map((tile, index) => (
              <Rect key={tile.key} x={tile.x} y={tile.y} width={tile.w} height={tile.h} fill={`url(#${id}t${index})`} />
            ))}
          </G>
        </Svg>
      );
    } else {
      body = (
        <Svg width={w} height={h}>
          <Defs>
            <LinearGradient id={id} gradientUnits="userSpaceOnUse" {...cssGradientLine(angle, w, h)}>
              {renderStops()}
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={w} height={h} rx={r} ry={r} fill={`url(#${id})`} />
        </Svg>
      );
    }
  }

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, style]} onLayout={onLayout}>
      {body}
    </View>
  );
}

/* --------------------------------------------------------------------------
 * box-shadow
 * ------------------------------------------------------------------------ */

/** erfc, Abramowitz & Stegun 7.1.26 — |error| < 1.5e-7, far below one 8-bit step. */
function erfc(x: number): number {
  const z = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * z);
  const poly = t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  const value = poly * Math.exp(-z * z);
  return x >= 0 ? value : 2 - value;
}

/** Coverage of a Gaussian-blurred edge at signed distance `d` (positive = outside). */
function edgeCoverage(d: number, sigma: number): number {
  return 0.5 * erfc(d / (sigma * Math.SQRT2));
}

/** Samples across the falloff; 3σ either side of the edge covers 99.7% of it. */
const FALLOFF_SAMPLES = 12;

/** The extent a layer paints beyond the box on each side. */
function layerReach(shadow: CssShadow) {
  const reach = (shadow.spread ?? 0) + 1.5 * shadow.blur; // 3σ, σ = blur / 2
  return {
    left: reach - shadow.x,
    right: reach + shadow.x,
    top: reach - shadow.y,
    bottom: reach + shadow.y,
  };
}

/**
 * One shadow layer as nine patches around the shape's rounded core: four
 * radial corners, four linear edges and a solid middle. Each patch carries the
 * blurred edge's falloff as a function of distance from the shape, which is
 * exact along the edges and within a fraction of a percent around corners
 * whose radius is at least the blur's reach (every rounded surface here).
 *
 * Returns the gradient definitions and the patches separately, so every
 * definition can sit in the Svg's top-level `<Defs>`.
 */
function shadowLayer(
  shadow: CssShadow,
  box: { x: number; y: number; width: number; height: number },
  radius: number,
  id: string,
): { defs: React.ReactElement[]; shapes: React.ReactElement[] } {
  const spread = shadow.spread ?? 0;
  const x0 = box.x + shadow.x - spread;
  const y0 = box.y + shadow.y - spread;
  const x1 = box.x + box.width + shadow.x + spread;
  const y1 = box.y + box.height + shadow.y + spread;
  const r = Math.max(0, Math.min(radius > 0 ? radius + spread : 0, (x1 - x0) / 2, (y1 - y0) / 2));
  const sigma = shadow.blur / 2;

  if (sigma <= 0) {
    return {
      defs: [],
      shapes: [
        <Rect key={id} x={x0} y={y0} width={x1 - x0} height={y1 - y0} rx={r} ry={r} fill={shadow.color} fillOpacity={shadow.opacity} />,
      ],
    };
  }

  const reach = 3 * sigma;
  const extent = r + reach;
  const cx0 = x0 + r;
  const cx1 = x1 - r;
  const cy0 = y0 + r;
  const cy1 = y1 - r;

  // Opacity by distance from the core: the core itself at offset 0, then the
  // falloff sampled from 3σ inside the edge to 3σ outside it.
  const core = shadow.opacity * edgeCoverage(-r, sigma);
  const stops: { offset: number; opacity: number }[] = [{ offset: 0, opacity: core }];
  for (let index = 0; index <= FALLOFF_SAMPLES; index += 1) {
    const d = -reach + (2 * reach * index) / FALLOFF_SAMPLES;
    const fromCore = r + d;
    if (fromCore <= 0) continue;
    stops.push({ offset: fromCore / extent, opacity: shadow.opacity * edgeCoverage(d, sigma) });
  }
  const renderStops = () =>
    stops.map((stop, index) => <Stop key={index} offset={stop.offset} stopColor={shadow.color} stopOpacity={stop.opacity} />);

  const edgeWidth = Math.max(0, cx1 - cx0);
  const edgeHeight = Math.max(0, cy1 - cy0);

  const defs = [
    <RadialGradient key={`${id}tl`} id={`${id}tl`} gradientUnits="userSpaceOnUse" cx={cx0} cy={cy0} fx={cx0} fy={cy0} r={extent}>
      {renderStops()}
    </RadialGradient>,
    <RadialGradient key={`${id}tr`} id={`${id}tr`} gradientUnits="userSpaceOnUse" cx={cx1} cy={cy0} fx={cx1} fy={cy0} r={extent}>
      {renderStops()}
    </RadialGradient>,
    <RadialGradient key={`${id}bl`} id={`${id}bl`} gradientUnits="userSpaceOnUse" cx={cx0} cy={cy1} fx={cx0} fy={cy1} r={extent}>
      {renderStops()}
    </RadialGradient>,
    <RadialGradient key={`${id}br`} id={`${id}br`} gradientUnits="userSpaceOnUse" cx={cx1} cy={cy1} fx={cx1} fy={cy1} r={extent}>
      {renderStops()}
    </RadialGradient>,
    <LinearGradient key={`${id}t`} id={`${id}t`} gradientUnits="userSpaceOnUse" x1={0} y1={cy0} x2={0} y2={cy0 - extent}>
      {renderStops()}
    </LinearGradient>,
    <LinearGradient key={`${id}b`} id={`${id}b`} gradientUnits="userSpaceOnUse" x1={0} y1={cy1} x2={0} y2={cy1 + extent}>
      {renderStops()}
    </LinearGradient>,
    <LinearGradient key={`${id}l`} id={`${id}l`} gradientUnits="userSpaceOnUse" x1={cx0} y1={0} x2={cx0 - extent} y2={0}>
      {renderStops()}
    </LinearGradient>,
    <LinearGradient key={`${id}r`} id={`${id}r`} gradientUnits="userSpaceOnUse" x1={cx1} y1={0} x2={cx1 + extent} y2={0}>
      {renderStops()}
    </LinearGradient>,
  ];

  const shapes = [
    <Rect key={`${id}-tl`} x={cx0 - extent} y={cy0 - extent} width={extent} height={extent} fill={`url(#${id}tl)`} />,
    <Rect key={`${id}-tr`} x={cx1} y={cy0 - extent} width={extent} height={extent} fill={`url(#${id}tr)`} />,
    <Rect key={`${id}-bl`} x={cx0 - extent} y={cy1} width={extent} height={extent} fill={`url(#${id}bl)`} />,
    <Rect key={`${id}-br`} x={cx1} y={cy1} width={extent} height={extent} fill={`url(#${id}br)`} />,
  ];
  if (edgeWidth > 0) {
    shapes.push(
      <Rect key={`${id}-t`} x={cx0} y={cy0 - extent} width={edgeWidth} height={extent} fill={`url(#${id}t)`} />,
      <Rect key={`${id}-b`} x={cx0} y={cy1} width={edgeWidth} height={extent} fill={`url(#${id}b)`} />,
    );
  }
  if (edgeHeight > 0) {
    shapes.push(
      <Rect key={`${id}-l`} x={cx0 - extent} y={cy0} width={extent} height={edgeHeight} fill={`url(#${id}l)`} />,
      <Rect key={`${id}-r`} x={cx1} y={cy0} width={extent} height={edgeHeight} fill={`url(#${id}r)`} />,
    );
  }
  if (edgeWidth > 0 && edgeHeight > 0) {
    shapes.push(<Rect key={`${id}-c`} x={cx0} y={cy0} width={edgeWidth} height={edgeHeight} fill={shadow.color} fillOpacity={core} />);
  }
  return { defs, shapes };
}

/**
 * CSS `box-shadow` (outer layers) for a `width`×`height` box with corner
 * `radius`, painted behind it. Render it as the first child of a view that
 * does not clip, sized to the box; the surface drawn over it must be opaque,
 * because — unlike the browser — this does not cut the shadow out from under
 * the box.
 *
 * `clip` limits the painted area to one side of the box (in box coordinates),
 * for shadows mostly hidden offscreen — the full-height panel only ever shows
 * the strip along its right edge.
 */
export function CssBoxShadow({
  shadows,
  width,
  height,
  radius,
  clip,
}: {
  shadows: CssShadow[];
  width: number;
  height: number;
  radius: number;
  clip?: { x: number; y: number; width: number; height: number };
}) {
  const id = useSvgId("bs");
  if (width <= 0 || height <= 0 || shadows.length === 0) return null;

  let left = 0;
  let top = 0;
  let right = width;
  let bottom = height;
  for (const shadow of shadows) {
    const reach = layerReach(shadow);
    left = Math.min(left, -reach.left);
    top = Math.min(top, -reach.top);
    right = Math.max(right, width + reach.right);
    bottom = Math.max(bottom, height + reach.bottom);
  }
  if (clip) {
    left = Math.max(left, clip.x);
    top = Math.max(top, clip.y);
    right = Math.min(right, clip.x + clip.width);
    bottom = Math.min(bottom, clip.y + clip.height);
  }
  if (right <= left || bottom <= top) return null;

  // The Svg's origin sits at (left, top) in box coordinates, so the box is
  // drawn at (-left, -top). CSS paints the first listed layer on top, so the
  // list is drawn in reverse.
  const box = { x: -left, y: -top, width, height };
  const layers = shadows.map((shadow, index) => shadowLayer(shadow, box, radius, `${id}l${index}`)).reverse();

  return (
    <Svg pointerEvents="none" width={right - left} height={bottom - top} style={{ position: "absolute", left, top }}>
      <Defs>{layers.flatMap((layer) => layer.defs)}</Defs>
      {layers.flatMap((layer) => layer.shapes)}
    </Svg>
  );
}

/**
 * `--elev-rim`: `inset 0 1px 0 <colour>` — a 1px highlight along the inside of
 * the top edge that thins out around the corners. Place it inside the
 * surface's border, filling the padding box; `radius` is the inner radius
 * (outer radius minus the border).
 */
export function InsetRim({ color, radius }: { color: string; radius: number }) {
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          borderTopWidth: 1,
          borderTopColor: color,
          borderTopLeftRadius: radius,
          borderTopRightRadius: radius,
        },
      ]}
    />
  );
}
