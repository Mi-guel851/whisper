import React, { useCallback, useMemo, useState } from "react";
import {
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type TextLayoutEventData,
  type TextStyle,
  type ViewStyle,
} from "react-native";

import { DrawerText } from "./drawerPrimitives";

/**
 * Browser line breaking, for the two places the drawer's text wraps the way
 * CSS wraps it rather than the way the platform does:
 *
 * - `BalancedText` — `text-wrap: balance` (plus `max-width: <n>ch`) for the
 *   question. Greedy wrapping leaves a two-line question as one long line and
 *   a stub ("What's something you've never / told anyone?"); the site
 *   balances it ("What's something you've / never told anyone?").
 * - `ClampedText` — `-webkit-line-clamp` for the Whisper of the day. Chrome
 *   keeps the last line as it wrapped and puts the ellipsis after it ("…Some
 *   days I…"); iOS and Android pour the rest of the text into the last line
 *   and cut it mid-word ("…Some days I sit in my…").
 *
 * Both work from measured word widths — one invisible layout per distinct
 * text and style, cached for the session: every word on its own line, plus
 * probes for a space and for `ch` (the advance of "0" without letter-spacing)
 * — and render their result with explicit line breaks, so the platform's own
 * wrapper, which then only sees lines that fit, cannot re-flow it. Until that
 * layout lands the text renders as the platform would; in the drawer that is
 * the first frame of the slide-in, while the card is still offscreen.
 */

type Metrics = { words: number[]; space: number; ch: number };

const metricsCache = new Map<string, Metrics>();

const CH_PROBE = "0000000000";

/** Chromium balances at most six lines; longer text wraps greedily. */
const MAX_BALANCED_LINES = 6;

/**
 * Measured widths can differ from the platform's own by a hair (kerning
 * across a space); wrapping this much early keeps every line we emit inside
 * the width the platform will lay it out in.
 */
const WRAP_SLACK = 0.25;

/** The first word index of each line when `words` are wrapped greedily at `width`. */
export function greedyLineStarts(words: readonly number[], space: number, width: number): number[] {
  const starts = [0];
  let line = words[0] ?? 0;
  for (let index = 1; index < words.length; index += 1) {
    const next = line + space + words[index];
    if (next <= width) {
      line = next;
    } else {
      starts.push(index);
      line = words[index];
    }
  }
  return starts;
}

/**
 * Line starts for balanced wrapping at `width`: the greedy wrap at the
 * narrowest width that keeps the greedy line count — Chromium's bisection.
 * `null` when there is nothing to balance (one line, too many lines, or a
 * word wider than `width`).
 */
export function balancedLineStarts(words: readonly number[], space: number, width: number): number[] | null {
  if (words.length < 2) return null;
  const lineCount = greedyLineStarts(words, space, width).length;
  if (lineCount < 2 || lineCount > MAX_BALANCED_LINES) return null;
  let narrow = Math.max(...words);
  let wide = width;
  if (narrow > wide) return null;
  // Layout units are 1/64px in Blink; bisect to the same resolution.
  while (wide - narrow > 1 / 64) {
    const middle = (narrow + wide) / 2;
    if (greedyLineStarts(words, space, middle).length > lineCount) narrow = middle;
    else wide = middle;
  }
  return greedyLineStarts(words, space, wide);
}

/**
 * `-webkit-line-clamp: <lines>` as Chrome renders it: the first `lines` lines
 * as they wrap, the ellipsis straight after the last one. `null` when the
 * text fits, or cannot be wrapped at spaces (a word wider than the line —
 * unspaced scripts, long tokens), which the platform's own clamp handles.
 */
export function clampedLines(
  words: readonly string[],
  metrics: Metrics,
  width: number,
  lines: number,
): string | null {
  if (words.length === 0 || Math.max(...metrics.words) > width) return null;
  const starts = greedyLineStarts(metrics.words, metrics.space, width - WRAP_SLACK);
  if (starts.length <= lines) return null;
  const shown = starts.slice(0, lines).map((start, index) => words.slice(start, starts[index + 1]).join(" "));
  // If the ellipsis does not fit after the last line, the platform's tail
  // truncation trims characters to make room — as Chrome does.
  return `${shown.join("\n")}…`;
}

function useLayoutWidth(): [number | null, (event: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState<number | null>(null);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const next = event.nativeEvent.layout.width;
    setWidth((previous) => (previous === next ? previous : next));
  }, []);
  return [width, onLayout];
}

/** Word widths for `text` in `style`, and the invisible probe that measures them. */
function useTextMetrics(text: string, style: StyleProp<TextStyle>) {
  const words = useMemo(() => text.trim().split(/\s+/).filter(Boolean), [text]);
  const flat = StyleSheet.flatten(style) ?? {};
  const cacheKey = [text, flat.fontSize, flat.fontWeight, flat.letterSpacing, flat.fontFamily ?? ""].join("\u0000");
  const [measured, setMeasured] = useState<{ key: string; metrics: Metrics } | null>(null);
  const metrics = metricsCache.get(cacheKey) ?? (measured?.key === cacheKey ? measured.metrics : null);

  const onProbeLayout = useCallback(
    (event: NativeSyntheticEvent<TextLayoutEventData>) => {
      const lines = event.nativeEvent.lines;
      // words…, "00", "0 0", the ch probe
      if (lines.length !== words.length + 3) return;
      const pair = lines[words.length].width;
      const spaced = lines[words.length + 1].width;
      const next: Metrics = {
        words: lines.slice(0, words.length).map((line) => line.width),
        space: Math.max(0, spaced - pair),
        ch: lines[words.length + 2].width / CH_PROBE.length,
      };
      metricsCache.set(cacheKey, next);
      setMeasured({ key: cacheKey, metrics: next });
    },
    [cacheKey, words.length],
  );

  const probe =
    metrics || words.length === 0 ? null : (
      <View
        pointerEvents="none"
        style={styles.probe}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <DrawerText style={[style, styles.probeText]} onTextLayout={onProbeLayout}>
          {`${words.join("\n")}\n00\n0 0\n`}
          <Text style={styles.probeCh}>{CH_PROBE}</Text>
        </DrawerText>
      </View>
    );

  return { words, metrics, probe };
}

export function BalancedText({
  text,
  style,
  containerStyle,
  maxWidthCh,
  testID,
}: {
  text: string;
  /** Type only — box styles such as margins belong on `containerStyle`. */
  style: StyleProp<TextStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  /** `max-width` in `ch` of the text's own font. */
  maxWidthCh?: number;
  testID?: string;
}) {
  const { words, metrics, probe } = useTextMetrics(text, style);
  const [width, onLayout] = useLayoutWidth();

  const capWidth = maxWidthCh !== undefined && metrics ? maxWidthCh * metrics.ch : undefined;
  const available = width === null ? null : capWidth === undefined ? width : Math.min(width, capWidth);
  const starts =
    metrics && available !== null ? balancedLineStarts(metrics.words, metrics.space, available - WRAP_SLACK) : null;
  const display = starts
    ? starts.map((start, index) => words.slice(start, starts[index + 1]).join(" ")).join("\n")
    : text;

  return (
    <View onLayout={onLayout} style={[containerStyle, capWidth === undefined ? null : { maxWidth: capWidth }]} testID={testID}>
      <DrawerText style={style} accessibilityLabel={text}>
        {display}
      </DrawerText>
      {probe}
    </View>
  );
}

export function ClampedText({
  text,
  style,
  lines,
  testID,
}: {
  text: string;
  style: StyleProp<TextStyle>;
  lines: number;
  testID?: string;
}) {
  const { words, metrics, probe } = useTextMetrics(text, style);
  const [width, onLayout] = useLayoutWidth();
  const display = (metrics && width !== null ? clampedLines(words, metrics, width, lines) : null) ?? text;

  return (
    <View onLayout={onLayout} testID={testID}>
      <DrawerText style={style} numberOfLines={lines} accessibilityLabel={text}>
        {display}
      </DrawerText>
      {probe}
    </View>
  );
}

const styles = StyleSheet.create({
  // Wide enough that no probe line soft-wraps; the drawer card clips it.
  probe: { position: "absolute", left: 0, top: 0, width: 4000, opacity: 0 },
  probeText: { width: 4000 },
  probeCh: { letterSpacing: 0 },
});
