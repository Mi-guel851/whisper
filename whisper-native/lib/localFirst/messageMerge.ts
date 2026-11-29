import type { DirectMessage } from "../types";
/** Receipt and consumption facts cannot be rolled back by a late snapshot. */
export function mergePrivateMessage(
  previous: DirectMessage | undefined,
  next: DirectMessage
): DirectMessage {
  if (!previous) return next;
  const merged = {
    ...next,
    read_at: next.read_at ?? previous.read_at,
    delivered_at: next.delivered_at ?? previous.delivered_at,
    client_id: next.client_id ?? previous.client_id,
  };
  if (
    previous.edited_at &&
    (!next.edited_at ||
      Date.parse(previous.edited_at) > Date.parse(next.edited_at))
  ) {
    merged.content = previous.content;
    merged.edited_at = previous.edited_at;
  }
  if (previous.audio_viewed_at) {
    merged.audio_viewed_at = previous.audio_viewed_at;
    merged.audio_path = null;
    merged.media_url = null;
    merged.is_view_once = true;
  }
  if (previous.image_viewed_at) {
    merged.image_viewed_at = previous.image_viewed_at;
    merged.image_path = null;
    merged.media_url = null;
    merged.is_view_once = true;
  }
  return merged;
}
