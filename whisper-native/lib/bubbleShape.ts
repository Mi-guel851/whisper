/**
 * THE BUBBLE SHAPE SYSTEM — one geometry for every message surface.
 *
 * Screenshot audit (2026-10-27) found the chat's bubbles styled ad-hoc: a
 * single 16dp radius with an 8dp "tail" on EVERY message, metadata rendered
 * OUTSIDE the bubble on the wallpaper, and 2dp between grouped messages —
 * which together read as rectangular slabs merged into clusters. This module
 * is the single source of truth the conversation screen (and its tests) use:
 * WhatsApp-grade curvature (18–22dp band), group-aware corner reduction on
 * the sender side only, and the two vertical rhythms a transcript needs —
 * air between speakers, tightness inside one speaker's run.
 *
 * Pure: no React, no storage, no theme imports. The web client mirrors these
 * numbers in its chat CSS (pinned by tests), so one design reads the same on
 * both platforms.
 */

/** Where a message sits inside its sender's run, in chronological order. */
export type BubblePosition = "single" | "first" | "middle" | "last";

/** The WhatsApp band is 18–22; 20dp reads smooth without going pill. */
export const BUBBLE_RADIUS = 20;
/** The sender-side corner where two bubbles of one run meet: subtle, not square. */
export const BUBBLE_GROUP_RADIUS = 6;
/** Vertical gap between two messages of the SAME sender's run. */
export const GROUP_GAP = 3;
/** Vertical gap where the speaker changes (or a day/unread break sits). */
export const GROUP_BREAK_GAP = 10;
/** Interior padding of a text bubble. */
export const BUBBLE_PAD_H = 12;
export const BUBBLE_PAD_V = 8;
/** Media (photos) clip radius inside the bubble. */
export const MEDIA_RADIUS = 16;
/** Quoted-reply panel radius inside the bubble. */
export const QUOTE_RADIUS = 12;
/** Quoted-reply accent strip width (sender's edge). */
export const QUOTE_STRIP = 3;

export type BubbleCorners = {
  borderTopLeftRadius: number;
  borderTopRightRadius: number;
  borderBottomLeftRadius: number;
  borderBottomRightRadius: number;
};

/**
 * Corner radii for one bubble.
 *
 * The reduced corner is always on the SENDER's side, at the joint between two
 * bubbles of the same run: the earlier message gives its bottom sender-side
 * corner, the later one its top sender-side corner. A "single" message keeps
 * all four corners fully curved — no bubble ever goes square because a
 * neighbour exists.
 */
export function bubbleRadii(position: BubblePosition, mine: boolean): BubbleCorners {
  const reduceTop = position === "middle" || position === "last";
  const reduceBottom = position === "middle" || position === "first";
  const corners: BubbleCorners = {
    borderTopLeftRadius: BUBBLE_RADIUS,
    borderTopRightRadius: BUBBLE_RADIUS,
    borderBottomLeftRadius: BUBBLE_RADIUS,
    borderBottomRightRadius: BUBBLE_RADIUS,
  };
  if (mine) {
    if (reduceTop) corners.borderTopRightRadius = BUBBLE_GROUP_RADIUS;
    if (reduceBottom) corners.borderBottomRightRadius = BUBBLE_GROUP_RADIUS;
  } else {
    if (reduceTop) corners.borderTopLeftRadius = BUBBLE_GROUP_RADIUS;
    if (reduceBottom) corners.borderBottomLeftRadius = BUBBLE_GROUP_RADIUS;
  }
  return corners;
}

/**
 * The position of one message inside its sender's run.
 *
 * `olderSame` / `newerSame` compare against the chronologically adjacent
 * messages (not list indices — the transcript is held newest-first). Any
 * non-message row between two messages (day divider, unread divider, call
 * log) breaks the run: callers pass false for that side.
 */
export function groupPositionOf(olderSame: boolean, newerSame: boolean): BubblePosition {
  if (!olderSame && !newerSame) return "single";
  if (!olderSame && newerSame) return "first";
  if (olderSame && newerSame) return "middle";
  return "last";
}

/** The vertical gap ABOVE a message (chronologically) for its position. */
export function gapAbove(position: BubblePosition): number {
  return position === "middle" || position === "last" ? GROUP_GAP : GROUP_BREAK_GAP;
}
