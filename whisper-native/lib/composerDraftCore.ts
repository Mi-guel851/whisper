/**
 * Composer draft: pure validation, so a corrupt stored value is dropped rather
 * than restored. Storage lives in composerDraft.ts.
 *
 * Only the text and the topic are kept. Photos are local files and polls are
 * short-lived choices, so neither is restored; the composer says so.
 */

/** The table's own limit (public_feed_posts_body_length, 600 characters). */
export const DRAFT_MAX_CHARS = 600;

/** Topic keys, in step with FEED_TOPICS in lib/feed.ts (checked by a test). */
export const DRAFT_TOPIC_KEYS = [
  "confession",
  "advice",
  "love",
  "vent",
  "funny",
  "deep",
  "question",
  "random",
] as const;

export type ComposerDraft = { body: string; topic: string | null };

export function draftKey(userId: string): string {
  return `whisper:composer-draft:v1:${userId}`;
}

/** A draft is worth keeping only when it holds visible text. */
export function isDraftWorthSaving(body: string): boolean {
  return body.trim().length > 0;
}

/** Validates a stored draft. Anything unexpected yields null, never a partial value. */
export function parseComposerDraft(raw: unknown): ComposerDraft | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const { body, topic } = raw as Record<string, unknown>;
  if (typeof body !== "string" || !isDraftWorthSaving(body) || body.length > DRAFT_MAX_CHARS) return null;
  if (topic !== null && topic !== undefined && !(DRAFT_TOPIC_KEYS as readonly string[]).includes(topic as string)) {
    return { body, topic: null };
  }
  return { body, topic: (topic as string | null | undefined) ?? null };
}
