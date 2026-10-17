/**
 * WHICH ROW IS UNDER THE LONG-PRESS MENU — AND NOTHING ELSE.
 *
 * The bug this exists to kill: the pressed row is ghosted (the sharp clone in
 * the menu floats over the scrim, so the real bubble goes transparent) and the
 * menu is positioned from the row's measured frame. Both facts used to travel
 * to every transcript row as props of `renderTranscriptItem` — so one long-press
 * changed the identity of `renderItem`, and `FlatList` repaints **every mounted
 * cell** when that happens. Twice: once when the press was recognised, and again
 * a frame later when the measurement landed. On a busy thread that is twenty-odd
 * bubbles — gradients, blur views, media, gesture handlers — rebuilt on the JS
 * thread before the popup could paint.
 *
 * So the focus lives outside React state and outside `renderItem`:
 *
 *   - the screen writes it (press, close) and does not depend on it in any
 *     callback identity, so `renderItem` and `data` stay put and the list does
 *     not re-render at all;
 *   - each row subscribes for **its own** id and gets a boolean. A row that is
 *     not the pressed one reads `false` before and after, and React's external
 *     store check bails out of re-rendering it. One press, one row repaints.
 *
 * It is deliberately React-free: the store is a module-level value plus a
 * listener set, so the rule can be reasoned about (and tested) without a
 * renderer. `useMenuFocus` in the chat screen is the only React coupling.
 */

let focusedMessageId: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of [...listeners]) listener();
}

export function subscribeMenuFocus(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The id of the row the menu is currently showing a clone of, or null. */
export function menuFocusedMessageId(): string | null {
  return focusedMessageId;
}

/**
 * Points the menu at one message, or clears it with `null`.
 *
 * A write of the same value is dropped, so the two-step open (id now, id again
 * when the measurement lands) notifies at most once per real change.
 */
export function setMenuFocusedMessageId(messageId: string | null): void {
  const next = messageId ?? null;
  if (focusedMessageId === next) return;
  focusedMessageId = next;
  emit();
}

/**
 * What one row should render: true only while the menu is up **for this row**.
 *
 * A boolean, and a stable one — which is what lets a subscriber bail out
 * instead of repainting. Called with `null` (a non-message row) it is always
 * false and never subscribes to anything meaningful.
 */
export function isMenuFocused(messageId: string | null | undefined): boolean {
  return Boolean(messageId) && focusedMessageId === messageId;
}
