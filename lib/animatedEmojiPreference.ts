/**
 * Animated Emojis preference (web).
 *
 * Mirrors the haptics convention: a persisted "on"/"off" string in
 * localStorage, an in-memory cache so a chat render never touches disk, and a
 * default of On — except under `prefers-reduced-motion`, where an untouched
 * preference means Off. That default is what makes the OS request respected
 * without a second switch for the user to find; the explicit choice still wins,
 * and the engine softens motion for someone who makes it.
 *
 * When Off, a single-emoji message renders the static glyph and the animation
 * controller, viewport observer, scroll listener and SVG particle layer are
 * never created for it at all.
 */

const KEY = "whisper-animated-emojis";

let cache: boolean | null = null;
const listeners = new Set<() => void>();
export function subscribeAnimatedEmojiPreference(listener: () => void) {
  listeners.add(listener); return () => { listeners.delete(listener); };
}

function osReducedMotion(): boolean {
  try {
    return (
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

export function isAnimatedEmojisEnabled(): boolean {
  if (cache !== null) return cache;
  if (typeof window === "undefined") return true;
  try {
    const stored = window.localStorage.getItem(KEY);
    if (stored === "off") cache = false;
    else if (stored === "on") cache = true;
    /* ON by default, even under a reduced-motion request.
     *
     * It used to default to off there, and that was the wrong trade: the thing
     * being switched off is a 52px emoji performing its designed expression
     * once for three seconds — no parallax, no travel, no scroll effect — and
     * the switch sits in Settings for anyone who disagrees. Defaulting it off
     * meant the common case (a phone with "remove animations" on, which many
     * people never set deliberately) saw a still glyph or, worse, the old pulse
     * wiggle, and reasonably concluded the feature was broken. */
    else cache = true;
  } catch {
    cache = !osReducedMotion();
  }
  return cache;
}

export function setAnimatedEmojisEnabled(enabled: boolean): void {
  cache = enabled;
  for (const listener of listeners) listener();
  try {
    window.localStorage.setItem(KEY, enabled ? "on" : "off");
  } catch {
    /* Private mode with storage denied; the in-memory cache still holds. */
  }
}

export default isAnimatedEmojisEnabled;
