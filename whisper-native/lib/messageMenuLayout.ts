/** Window-coordinate geometry for the conversation's long-press context menu. */
export type MenuAnchor = { x: number; y: number; width: number; height: number };

export type MessageMenuFrame = {
  left: number;
  top: number;
  width: number;
  height: number;
};

export type MessageMenuLayout = {
  clone: MessageMenuFrame;
  pill: MessageMenuFrame;
  card: MessageMenuFrame;
};

const EDGE = 12;
const GAP = 10;
export const PILL_HEIGHT = 54;
const PILL_MAX_WIDTH = 414;
const CARD_MAX_WIDTH = 252;

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(Math.max(value, minimum), maximum);
}

/**
 * Place a measured message clone, reaction pill, and action card wholly inside
 * the window's safe area. A zero-sized/invalid measurement returns `null`, so
 * callers use their non-anchored fallback rather than rendering at (0, 0).
 */
export function calculateMessageMenuLayout({
  screenWidth,
  screenHeight,
  safeTop,
  safeBottom,
  anchor,
  mine,
  cardContentHeight,
}: {
  screenWidth: number;
  screenHeight: number;
  safeTop: number;
  safeBottom: number;
  anchor: MenuAnchor | null | undefined;
  mine: boolean;
  cardContentHeight: number;
}): MessageMenuLayout | null {
  if (
    !anchor ||
    ![screenWidth, screenHeight, safeTop, safeBottom, anchor.x, anchor.y, anchor.width, anchor.height, cardContentHeight].every(Number.isFinite) ||
    screenWidth <= EDGE * 2 ||
    screenHeight <= 0 ||
    anchor.width <= 0 ||
    anchor.height <= 0 ||
    cardContentHeight <= 0
  ) {
    return null;
  }

  const topLimit = Math.max(0, safeTop) + 6;
  const bottomLimit = Math.max(topLimit, screenHeight - Math.max(EDGE, safeBottom) - 8);
  const availableHeight = bottomLimit - topLimit;
  if (availableHeight <= 0) return null;

  const cloneWidth = Math.min(anchor.width, screenWidth - EDGE * 2);
  const cloneHeight = Math.min(anchor.height, availableHeight);
  const cloneLeft = clamp(anchor.x, EDGE, screenWidth - EDGE - cloneWidth);
  const cloneTop = clamp(anchor.y, topLimit, bottomLimit - cloneHeight);
  const cloneBottom = cloneTop + cloneHeight;

  const pillWidth = Math.min(PILL_MAX_WIDTH, screenWidth - EDGE * 2);
  const pillHeight = Math.min(PILL_HEIGHT, availableHeight);
  const pillLeft = clamp(
    mine ? cloneLeft + cloneWidth - pillWidth : cloneLeft,
    EDGE,
    screenWidth - EDGE - pillWidth,
  );
  const pillAbove = cloneTop - pillHeight - GAP;
  const pillBelow = cloneBottom + GAP;
  const pillAboveFits = pillAbove >= topLimit;
  const pillBelowFits = pillBelow + pillHeight <= bottomLimit;
  const pillTop = pillAboveFits
    ? pillAbove
    : pillBelowFits
      ? pillBelow
      : clamp(pillAbove, topLimit, bottomLimit - pillHeight);

  const cardWidth = Math.min(CARD_MAX_WIDTH, screenWidth - EDGE * 2);
  const cardHeight = Math.min(cardContentHeight, availableHeight);
  const cardLeft = clamp(
    mine ? cloneLeft + cloneWidth - cardWidth : cloneLeft,
    EDGE,
    screenWidth - EDGE - cardWidth,
  );
  const cardBelow = cloneBottom + GAP;
  const cardAbove = cloneTop - GAP - cardHeight;
  const cardAfterPill = pillTop + pillHeight + GAP;
  const cardBeforePill = pillTop - GAP - cardHeight;
  const pillIsAbove = pillTop + pillHeight + GAP <= cloneTop;
  const pillIsBelow = pillTop >= cloneBottom + GAP;
  const cardCandidates = pillIsAbove
    ? [cardBelow, cardBeforePill, cardAbove, cardAfterPill]
    : pillIsBelow
      ? [cardAfterPill, cardAbove, cardBelow, cardBeforePill]
      : [cardBelow, cardAfterPill, cardAbove, cardBeforePill];
  const cardTop = cardCandidates.find((top) => top >= topLimit && top + cardHeight <= bottomLimit)
    ?? clamp(cardBelow, topLimit, bottomLimit - cardHeight);

  return {
    clone: { left: cloneLeft, top: cloneTop, width: cloneWidth, height: cloneHeight },
    pill: { left: pillLeft, top: pillTop, width: pillWidth, height: pillHeight },
    card: { left: cardLeft, top: cardTop, width: cardWidth, height: cardHeight },
  };
}
