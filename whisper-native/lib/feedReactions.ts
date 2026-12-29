import { supabase } from "./supabase";
import { DEFAULT_REACTION, isFeedReaction, type FeedReaction } from "../../shared/feedReactions";

/**
 * REACTIONS on the native feed — the same row, the same rules as web.
 *
 * `shared/feedReactions.ts` owns the vocabulary; this file is the I/O,
 * deliberately a mirror of `lib/feedReactions.ts` so the two clients cannot
 * disagree about what a reaction means. The three-state availability rule is the
 * same: unknown until asked, true when the column exists, false when the
 * migration has not been applied — and only a *schema* error may flip it to
 * false, because a transient failure is not proof of a missing migration.
 */

let reactionsAvailable: boolean | null = null;

export function areReactionsAvailable(): boolean | null {
  return reactionsAvailable;
}

export function __setReactionsAvailable(value: boolean | null) {
  reactionsAvailable = value;
}

function isMissingSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42883" || error.code === "42703" || error.code === "PGRST202" || error.code === "PGRST204") return true;
  return /does not exist|could not find the function|schema cache/i.test(error.message ?? "");
}

function isReactionUnsupported(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /column .*reaction|reaction.*does not exist|could not find .*reaction/i.test(error.message ?? "");
}

/** The viewer's own reactions, so the row can show *their* emoji, not a heart. */
export async function fetchMyReactions(
  postIds: readonly string[],
  userId: string | null
): Promise<Record<string, FeedReaction>> {
  if (!userId || reactionsAvailable === false) return {};
  const ids = [...new Set(postIds.filter((id) => id && !id.startsWith("pending-")))];
  if (!ids.length) return {};

  const { data, error } = await supabase.from("public_feed_likes")
    .select("post_id,reaction").in("post_id", ids).eq("user_id", userId);
  if (error) {
    if (isMissingSchema(error)) reactionsAvailable = false;
    else console.warn("[feed] Could not read your reactions:", error.message);
    return {};
  }

  const mine: Record<string, FeedReaction> = {};
  for (const row of (data ?? []) as { post_id: string; reaction?: string | null }[]) {
    mine[row.post_id] = isFeedReaction(row.reaction) ? row.reaction : DEFAULT_REACTION;
  }
  return mine;
}

/**
 * Desired-state write. `null` removes the reader's reaction; a kind inserts or
 * changes it. When the database has no reaction column the press still counts as
 * a like — losing the press because the migration is missing would be worse than
 * a heart where a 😂 was asked for.
 */
export async function writeFeedReaction(
  postId: string,
  userId: string,
  desired: FeedReaction | null
): Promise<{ changed: boolean; downgraded: boolean }> {
  if (reactionsAvailable === false) {
    if (desired === null) {
      const removed = await supabase.from("public_feed_likes")
        .delete().eq("post_id", postId).eq("user_id", userId).select("post_id");
      if (removed.error) throw removed.error;
      return { changed: (removed.data?.length ?? 0) > 0, downgraded: true };
    }
    const inserted = await supabase.from("public_feed_likes")
      .upsert({ post_id: postId, user_id: userId }, { onConflict: "post_id,user_id", ignoreDuplicates: true })
      .select("post_id");
    if (inserted.error) throw inserted.error;
    return { changed: (inserted.data?.length ?? 0) > 0, downgraded: true };
  }

  if (desired === null) {
    const { data, error } = await supabase.from("public_feed_likes")
      .delete().eq("post_id", postId).eq("user_id", userId).select("post_id");
    if (error) throw error;
    return { changed: (data?.length ?? 0) > 0, downgraded: false };
  }

  const { data, error } = await supabase.from("public_feed_likes")
    .upsert({ post_id: postId, user_id: userId, reaction: desired }, { onConflict: "post_id,user_id" })
    .select("post_id,reaction");

  if (error) {
    if (isReactionUnsupported(error)) {
      reactionsAvailable = false;
      return writeFeedReaction(postId, userId, desired === DEFAULT_REACTION ? DEFAULT_REACTION : null);
    }
    throw error;
  }

  reactionsAvailable = true;
  return { changed: (data?.length ?? 0) > 0, downgraded: false };
}
