/**
 * ONE SCRIM FOR EVERY POPUP — the WhatsApp/ChatGPT backdrop.
 *
 * 2026-12-31 device report: popups rendered the whole app black and
 * inaccessible. The old host stacked a 0.24 scrim under a deferred blur
 * plate (community capture on some devices, a RenderEffect aimed at the
 * app-content target on others, and a 0.62 dark fallback tint where the
 * native view was absent — e.g. an OTA landing on an older binary), and
 * several surfaces added their own dim on top. Any one of those layers
 * lingering, capturing black, or failing to clear its effect turned the
 * screen into a black wall.
 *
 * The fix is subtraction: no blur overlay on any popup, ever. Blur stays
 * inside chat (the long-press menu frosts its own conversation). Every
 * popup/sheet/modal dims the page with this single token — background
 * barely visible, popup standing out — faded in sync with its entrance
 * and slide-down exit, tap-to-dismiss on the surface that owns the tap.
 */
export const POPUP_SCRIM = "rgba(0,0,0,0.5)";
export const POPUP_SCRIM_OPACITY = 0.5;

/** One backdrop lease per visible dialog, one scrim for the app. */
const leases = new Set<object>();
const listeners = new Set<() => void>();
export const hasPopupBackdrop = () => leases.size > 0;
export function subscribePopupBackdrop(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function publish() {
  for (const listener of listeners) listener();
}
export function retainPopupBackdrop() {
  const token = {};
  const wasOpen = hasPopupBackdrop();
  leases.add(token);
  if (!wasOpen) publish();
  /* Idempotent release: unmount, close, and the fail-safes below may all
     fire for the same lease; only the first counts. */
  return () => {
    if (!leases.delete(token)) return;
    if (!hasPopupBackdrop()) publish();
  };
}

/**
 * Fail-safe: drop every lease at once. Called when the app backgrounds —
 * no popup backdrop may outlive the foreground session that opened it,
 * whatever a retained exit animation believed. A lease is only ever a
 * dim; clearing it can never trap the user, keeping it can.
 */
export function forceReleasePopupBackdrops() {
  if (!leases.size) return;
  leases.clear();
  publish();
}
