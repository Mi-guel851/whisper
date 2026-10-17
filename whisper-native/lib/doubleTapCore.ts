/**
 * DOUBLE TAP TO LIKE — the decision, separated from the gesture.
 *
 * X's shortcut: two quick taps on a post's media like it, and the second tap
 * says so with a heart over the picture. Two things have to be true for that to
 * be safe here:
 *
 *   • A double tap must NOT also do whatever a single tap does. The photo's
 *     single tap opens a viewer, and on a view-once whisper it SPENDS the
 *     viewer's one look — irreversible. So when a card opts into double-tap, the
 *     single tap waits out the window (see `planTap`); when it does not, nothing
 *     changes and the tap stays instant.
 *   • A double tap must never UNLIKE. Fast tapping on a card you already liked
 *     should show the heart, not quietly take the like away — that is how a
 *     stray double tap turns into a notification to the author
 *     (`toggleLike` is a toggle; this is not).
 *
 * Pure, so the timing rules are unit-tested instead of eyeballed on a phone.
 */

/** How long after a first tap a second one still counts as a double. */
export const DOUBLE_TAP_WINDOW_MS = 300;

/**
 * How far apart the two taps may land and still be one gesture. A double tap is
 * one intent in one place; on a tall photo a tap at the top and a tap at the
 * bottom are two different people's taps, not a like.
 */
export const MAX_TAP_DISTANCE_PX = 64;

/** The heart's life, from pop to gone. */
export const LIKE_BURST_MS = 520;

export type TapPoint = { at: number; x: number; y: number };
export type TapRecord = TapPoint | null;

/**
 * Is this tap the second half of a double tap?
 *
 * `previous` is what the caller kept from the last tap (null when there was
 * none, or when the last gesture already resolved). The returned `record` is
 * what to keep for next time: the caller must use it verbatim, so the two sides
 * cannot disagree about what "the last tap" was.
 */
export function classifyTap(previous: TapRecord, next: TapPoint): { double: boolean; record: TapRecord } {
  if (!previous) return { double: false, record: next };

  const elapsed = next.at - previous.at;
  /* A clock that went backwards (a device time change) is not a double tap. */
  if (elapsed < 0 || elapsed > DOUBLE_TAP_WINDOW_MS) return { double: false, record: next };

  const dx = next.x - previous.x;
  const dy = next.y - previous.y;
  if (Math.hypot(dx, dy) > MAX_TAP_DISTANCE_PX) return { double: false, record: next };

  /* Resolved: keeping the pair recorded would let a THIRD tap read as another
     double and fire a second like off one continuous drumroll. */
  return { double: true, record: null };
}

/**
 * What a double tap does to the like state: like it, or nothing at all.
 *
 * The burst is drawn either way — the gesture was recognised, and silently
 * ignoring it is worse than a heart that appears over a post that was already
 * liked.
 */
export function likeOnDoubleTap(liked: boolean): boolean {
  return !liked;
}

/**
 * Where the heart sits, in the pressed view's own coordinates: centred on the
 * tap, then pulled back inside the view. A tap on the very edge of a photo would
 * otherwise draw half a heart in the gutter, and a lost coordinate (a synthetic
 * gesture, or a recycled view reporting NaN) would draw it off-screen entirely.
 */
export function burstPlacement(x: number, y: number, size = 84): { left: number; top: number } {
  const safe = (value: number) => (Number.isFinite(value) ? Math.max(0, value) : 0);
  return { left: Math.max(0, safe(x) - size / 2), top: Math.max(0, safe(y) - size / 2) };
}
