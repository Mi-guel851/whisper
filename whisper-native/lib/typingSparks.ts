export type TypingSparkEvent = {
  x: number;
  y: number;
  color?: string;
};

type Listener = (event: TypingSparkEvent) => void;
const listeners = new Set<Listener>();

/**
 * Native equivalent of the web document-level typing emitter. Fields do not
 * render their own clipped particle layer; they publish the caret's window
 * position and the root overlay paints the burst above every card, composer and
 * sheet.
 */
export function subscribeTypingSparks(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

let lastSparkAt = 0;
export function emitTypingSpark(event: TypingSparkEvent): void {
  const now = Date.now();
  if (now - lastSparkAt < 60) return;
  lastSparkAt = now;
  if (!Number.isFinite(event.x) || !Number.isFinite(event.y)) return;
  for (const listener of [...listeners]) listener(event);
}
