/**
 * Realtime topic helper — why every screen-local subscription carries a
 * unique suffix.
 *
 * realtime-js dedupes channels by topic: `supabase.channel(topic)` returns the
 * SAME channel object to every caller while it exists in the client's
 * channel list, and `on("postgres_changes" | "presence", ...)` throws
 * (`cannot add ... callbacks after subscribe()`) the moment that channel is
 * joined or joining. A screen subscribing with a fixed topic therefore
 * crashes whenever the subscription is created while a same-topic channel is
 * still alive:
 *
 *   - a route pushed twice (e.g. analytics' "View all" pushing a second
 *     instance of a mounted tab screen),
 *   - an unmount immediately followed by a remount — `removeChannel` only
 *     disappears from the client list when the leave closes the adapter,
 *     which is far slower than the next mount,
 *   - dev Mode replaying effects, for the same reason.
 *
 * For `postgres_changes` the topic is only a client-side grouping — the row
 * filter does the matching on the server — so scoping the topic to the
 * subscription itself changes nothing observable, except that the collision
 * class above simply cannot happen. The web app does the same with its
 * `chat-msgs-<id>-<Date.now()>` channels; this helper keeps the intent
 * (unique per subscription) in one named place.
 *
 * Presence and broadcast tracks that MUST share a topic between clients
 * (`whisper-presence`, `typing:<id>`, `whisper-call:<id>`) do not use this —
 * they are owned by singleton managers that subscribe once and rebuild only
 * after removing the previous channel.
 */
let sequence = 0;

export function subscriptionTopic(base: string): string {
  sequence = (sequence + 1) % 1296;
  return `${base}-${Date.now().toString(36)}${sequence.toString(36).padStart(2, "0")}`;
}
