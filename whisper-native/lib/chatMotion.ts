/** Finite work budgets: never snapshot protected media or a whole transcript. */
export const DUST_DURATION_MS = 680;
export const DELETE_REMOVE_MS = 760;
export const MAX_DUST_PIXELS = 1_000_000;
export function canDustSnapshot(width: number, height: number, ratio: number, plainText: boolean) {
  return plainText && [width, height, ratio].every(n => Number.isFinite(n) && n > 0)
    && width <= 480 && height <= 360 && width * height * ratio * ratio <= MAX_DUST_PIXELS;
}
export function createDustBudget() {
  let busy = false;
  return () => {
    if (busy) return null;
    busy = true; let released = false;
    return () => { if (!released) { released = true; busy = false; } };
  };
}
export const acquireDust = createDustBudget();
/** No entrance for history, recycled rows, future timestamps or old deliveries. */
export function createArrivalBudget() {
  const seen = new Set<string>(); let windowStart = 0, count = 0;
  return (id: string, createdAt: string, readyAt: number, now = Date.now()) => {
    if (seen.has(id)) return false;
    seen.add(id); while (seen.size > 256) seen.delete(seen.values().next().value!);
    const created = Date.parse(createdAt);
    if (!Number.isFinite(created) || created < readyAt || created > now + 1000 || now - created > 5000) return false;
    if (now - windowStart > 1000) { windowStart = now; count = 0; }
    return ++count <= 3;
  };
}
export const claimArrival = createArrivalBudget();

export function isDustText(message: {
  content?: string | null; is_view_once?: boolean | null;
  image_path?: string | null; audio_path?: string | null;
  image_viewed_at?: string | null; audio_viewed_at?: string | null;
  media_url?: string | null; media_kind?: string | null; reply_to_id?: string | null;
}) {
  return Boolean(message.content) && !message.is_view_once && !message.image_path && !message.audio_path
    && !message.image_viewed_at && !message.audio_viewed_at && !message.media_url && !message.media_kind && !message.reply_to_id;
}
