/**
 * SHARED-ELEMENT MORPHS, AS A MEASURED OVERLAY (Phase B finesse).
 *
 * WHY NOT `sharedTransitionTag`
 *
 * The installed libraries were checked before choosing (2026-12-31):
 * react-native-screens 4.26.2 ships no shared-transition API at all, and
 * Reanimated 4.5.1's `sharedTransitionTag` + `SharedTransition` need both
 * screens' trees alive and unfrozen while the native stack animates.
 * Whisper deliberately freezes covered screens (`freezeOnBlur` in
 * app/_layout.tsx) and recycles feed rows through FlashList, where the same
 * author/post legitimately appears in several mounted rows — duplicate tags
 * are exactly what shared transitions cannot tolerate. Betting navigation
 * on that combination, unverifiable without a device, risks invisible
 * avatars and stuck screens for a decorative gain.
 *
 * THE MEASURED OVERLAY
 *
 * On tap, the source element is measured (`measureInWindow`), navigation
 * proceeds immediately and unchanged (the current fade/slide is still the
 * transition), and ONE clone in a root overlay springs from the source rect
 * to the destination rect — registered by the destination screen when it
 * lays out, or the full window for container transforms (compose, drawer).
 * The clone is `pointerEvents="none"`, never blocks input, and expires on
 * its own clock whatever happens underneath. Every failure mode — measure
 * fails, rect is stale/off-window, destination never registers, reduced
 * motion — degrades to exactly today's fade/slide, because the overlay is
 * purely additive paint over a navigation that already happened.
 *
 * ONE CLONE AT A TIME is the duplicate-tag guarantee: `beginMorph` replaces
 * any in-flight morph, so two clones (and therefore two elements claiming
 * the same identity) can never be mounted together, however fast rows
 * recycle or taps land. Tags are still unique per entity (`morphTag`) so a
 * destination only ever answers the morph that asked for it.
 *
 * This module is pure (no React Native imports) so node tests can run the
 * decisions; components/SharedMorph.tsx owns the paint.
 */

export type MorphRect = { x: number; y: number; width: number; height: number };

export type MorphKind = "avatar" | "card" | "compose" | "drawer";

export type MorphRequest = {
  /** Monotonic per-process id; stale completions check it. */
  id: number;
  kind: MorphKind;
  /** Unique per entity — the shared-element identity. */
  tag: string;
  /** Where the clone starts, in window coordinates. */
  source: MorphRect;
  /** Corner radius at the source; the clone springs it to the target's. */
  radius: number;
  /**
   * Registry key the destination answers under (`profile:<userId>`,
   * `post:<postId>`, `composer`), or null for a container transform whose
   * target is the full window.
   */
  targetKey: string | null;
  /** Corner radius at the target. */
  targetRadius: number;
  /** Clone content, by kind. All optional; missing content paints a plate. */
  authorId?: string | null;
  imageUrl?: string | null;
  /** Avatar clone's face size (the press target may be larger than the face). */
  avatarSize?: number;
  title?: string;
  body?: string;
  startedAt: number;
};

/** How long the clone waits at the source for a destination to register
 *  before falling back to the full-window container target (or fading in
 *  place for avatar/card, where a full-window plate would be wrong). */
export const MORPH_TARGET_WAIT_MS = 180;
/** Hard expiry: a clone never outlives this, whatever the springs do. */
export const MORPH_MAX_LIFE_MS = 1100;
/** A measurement older than this is not trusted (the row may have moved). */
export const MORPH_SOURCE_MAX_AGE_MS = 400;

/** The shared-element identity for one entity. Unique per kind+id, stable
 *  across the source and destination, safe for any id characters. */
export function morphTag(kind: MorphKind, entityId: string): string {
  return `whisper-morph:${kind}:${encodeURIComponent(entityId)}`;
}

export function profileMorphTarget(userId: string): string {
  return `profile:${userId}`;
}

export function postMorphTarget(postId: string): string {
  return `post:${postId}`;
}

export const COMPOSER_MORPH_TARGET = "composer";

/** A rect worth morphing from/to: finite, non-trivial, and at least partly
 *  inside the window. Anything else is a measurement we do not trust. */
export function isUsableRect(
  rect: MorphRect | null | undefined,
  window: { width: number; height: number }
): rect is MorphRect {
  if (!rect) return false;
  const { x, y, width, height } = rect;
  if (![x, y, width, height].every(Number.isFinite)) return false;
  if (width < 8 || height < 8) return false;
  if (!(window.width > 0) || !(window.height > 0)) return false;
  // At least a sliver must be on-window; a recycled row measured after it
  // scrolled away reports far-off coordinates.
  return x + width > 0 && y + height > 0 && x < window.width && y < window.height;
}

/** Keep a rect inside the window so a clone never springs off-screen. */
export function clampRectToWindow(
  rect: MorphRect,
  window: { width: number; height: number }
): MorphRect {
  const width = Math.min(rect.width, window.width);
  const height = Math.min(rect.height, window.height);
  return {
    x: Math.max(0, Math.min(rect.x, window.width - width)),
    y: Math.max(0, Math.min(rect.y, window.height - height)),
    width,
    height,
  };
}

export type MorphDecision =
  | { morph: true }
  | { morph: false; reason: "reduced-motion" | "unusable-source" | "stale-source" };

/**
 * Whether a tap gets a morph or today's plain fade/slide. Reduced motion
 * always wins; an unusable or stale measurement never paints a clone in
 * the wrong place.
 */
export function decideMorph({
  reduced,
  source,
  measuredAt,
  now,
  window,
}: {
  reduced: boolean;
  source: MorphRect | null | undefined;
  measuredAt: number;
  now: number;
  window: { width: number; height: number };
}): MorphDecision {
  if (reduced) return { morph: false, reason: "reduced-motion" };
  if (!isUsableRect(source, window)) return { morph: false, reason: "unusable-source" };
  if (now - measuredAt > MORPH_SOURCE_MAX_AGE_MS) return { morph: false, reason: "stale-source" };
  return { morph: true };
}

/**
 * Where the clone springs to.
 *
 * A registered destination rect wins. Without one, container transforms
 * (compose/drawer) expand to the full window — that IS their destination —
 * while avatar/card morphs return null: expanding a face or a post plate
 * to full screen because the profile/detail was slow would paint a lie, so
 * the clone instead fades in place over the arriving screen.
 */
export function resolveMorphTarget(
  request: Pick<MorphRequest, "kind" | "targetKey">,
  registered: MorphRect | null | undefined,
  window: { width: number; height: number }
): MorphRect | null {
  if (isUsableRect(registered, window)) return clampRectToWindow(registered, window);
  if (request.kind === "compose" || request.kind === "drawer") {
    return { x: 0, y: 0, width: window.width, height: window.height };
  }
  return null;
}

/* ------------------------------------------------------------------ */
/* STORE — one in-flight morph, one registry of destination rects.     */
/* ------------------------------------------------------------------ */

let nextId = 1;
let current: MorphRequest | null = null;
const targets = new Map<string, MorphRect>();
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

export function subscribeMorph(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getMorph(): MorphRequest | null {
  return current;
}

/**
 * Begin a morph, replacing any in-flight one (the no-duplicate-clones
 * guarantee). Returns the request, or null when the decision says to fall
 * back to the plain transition — callers navigate either way.
 */
export function beginMorph(
  input: Omit<MorphRequest, "id" | "startedAt">,
  opts: { reduced: boolean; window: { width: number; height: number }; now?: number }
): MorphRequest | null {
  const now = opts.now ?? Date.now();
  const decision = decideMorph({
    reduced: opts.reduced,
    source: input.source,
    measuredAt: now,
    now,
    window: opts.window,
  });
  if (!decision.morph) return null;
  current = {
    ...input,
    id: nextId++,
    source: clampRectToWindow(input.source, opts.window),
    startedAt: now,
  };
  emit();
  return current;
}

/** Finish/cancel the in-flight morph. A stale id is ignored, so an old
 *  clone's expiry timer can never kill its replacement. */
export function endMorph(id?: number): void {
  if (!current) return;
  if (id !== undefined && current.id !== id) return;
  current = null;
  emit();
}

/**
 * A destination screen announcing where its shared element sits. Returns
 * the unregister function; unregistering only removes the rect if it is
 * still the one this call registered (a newer screen may have replaced it).
 */
export function registerMorphTarget(key: string, rect: MorphRect): () => void {
  targets.set(key, rect);
  emit();
  return () => {
    if (targets.get(key) === rect) {
      targets.delete(key);
      emit();
    }
  };
}

export function getMorphTarget(key: string | null): MorphRect | null {
  if (!key) return null;
  return targets.get(key) ?? null;
}
