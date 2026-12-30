/**
 * Presence topic naming + rollout gate.
 *
 * No imports: tested directly (tests/presence-topic-core.test.mjs).
 *
 * TODAY: web and native share the global `whisper-presence` channel.
 * Migration 202612310002 prepares RLS authorization for per-user private
 * topics `presence:<user_id>` but deliberately does not switch any client:
 * a unilateral switch splits the roster and every cross-platform dot goes
 * dark. The switch is a coordinated server+web+native rollout (sequence in
 * docs/known-gaps-next-phase.md); until every step's gate passes,
 * SCOPED_PRESENCE_ENABLED stays false and the global topic is the fallback.
 */

export const GLOBAL_PRESENCE_TOPIC = "whisper-presence";

/**
 * Rollout gate. Flip only in the coordinated release where web and native
 * ship scoped topics together AFTER 202612310002 is applied and verified
 * (see docs/known-gaps-next-phase.md). Flipping it alone in an OTA would
 * split presence between updated and non-updated clients.
 */
export const SCOPED_PRESENCE_ENABLED = false;

const USER_ID_SHAPE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `presence:<user_id>`, or null for anything that is not a user id. */
export function scopedPresenceTopic(userId: unknown): string | null {
  return typeof userId === "string" && USER_ID_SHAPE.test(userId)
    ? `presence:${userId.toLowerCase()}`
    : null;
}

/**
 * Owner of a scoped topic, mirroring whisper_presence_topic_owner() in
 * 202612310002 (same regex, same null on malformed input).
 */
export function scopedPresenceTopicOwner(topic: unknown): string | null {
  if (typeof topic !== "string") return null;
  const match = /^presence:([0-9a-f-]{36})$/i.exec(topic);
  if (!match || !USER_ID_SHAPE.test(match[1])) return null;
  return match[1].toLowerCase();
}

/** The topic this client tracks on, given the rollout gate. */
export function presenceTrackTopic(userId: string, scopedEnabled = SCOPED_PRESENCE_ENABLED): string {
  if (!scopedEnabled) return GLOBAL_PRESENCE_TOPIC;
  return scopedPresenceTopic(userId) ?? GLOBAL_PRESENCE_TOPIC;
}
