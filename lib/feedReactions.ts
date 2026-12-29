"use client";

import { supabase } from "@/lib/supabase/client";
import {
  DEFAULT_REACTION,
  isFeedReaction,
  summariseReactions,
  type FeedReaction,
  type ReactionTally,
} from "@/shared/feedReactions";

/**
 * REACTION I/O for the public feed.
 *
 * Same shape as `lib/feedLikes.ts`, on purpose: a reaction IS the like row with
 * a `reaction` column, so the two must not become two parallel systems. Where
 * this file differs, it is only about degrading well.
 *
 * THREE STATES, NOT TWO
 *
 *   `null`    — not asked yet. The picker is not drawn until the first page's
 *               tally comes back, so a database without the migration never
 *               flashes a control that cannot work.
 *   `true`    — the column and the RPC exist.
 *   `false`   — they do not. The feed keeps the plain heart (the column default
 *               means an old database still stores a valid row), and no picker,
 *               strip or extra request is drawn again this session.
 *
 * A failed read is NOT proof of a missing migration: a transient error leaves
 * the state unknown so the next page tries again. Only a schema error flips it
 * off, which is the same rule `lib/feedApi.ts` uses for its RPCs.
 */

let reactionsAvailable: boolean | null = null;

export function areReactionsAvailable(): boolean | null {
  return reactionsAvailable;
}

/** Test seam: the suite flips availability between cases. */
export function __setReactionsAvailable(value: boolean | null) {
  reactionsAvailable = value;
}

function isMissingSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42883" || error.code === "42703" || error.code === "PGRST202" || error.code === "PGRST204") return true;
  return /does not exist|could not find the function|schema cache/i.test(error.message ?? "");
}

/** True when the write failed only because the column or constraint is absent. */
function isReactionUnsupported(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42703" || error.code === "PGRST204") return true;
  return /column .*reaction|reaction.*does not exist|could not find .*reaction/i.test(error.message ?? "");
}

/**
 * The tally for a page of posts, in one round trip. Returns an empty map when
 * the RPC is absent — the caller then shows the plain heart count it already
 * had, which is exactly the pre-reactions feed rather than a broken one.
 */
export async function fetchReactionSummaries(postIds: readonly string[]): Promise<Record<string, ReactionTally[]>> {
  const ids = [...new Set(postIds.filter((id) => id && !id.startsWith("pending-")))];
  if (!ids.length || reactionsAvailable === false) return {};

  if (typeof supabase.rpc !== "function") return {};

  const { data, error } = await supabase.rpc("public_feed_reaction_summary", { p_post_ids: ids });
  if (error) {
    if (isMissingSchema(error)) {
      reactionsAvailable = false;
      console.warn(
        "[feed] Reactions are off: apply supabase/migrations/202612290001_feed_reactions.sql to enable them."
      );
    } else {
      console.warn("[feed] Could not read reaction counts:", error.message);
    }
    return {};
  }

  reactionsAvailable = true;
  const grouped = new Map<string, { reaction: string; count: number }[]>();
  for (const row of (data ?? []) as { post_id: string; reaction: string; count: number }[]) {
    if (!isFeedReaction(row?.reaction)) continue;
    const bucket = grouped.get(row.post_id) ?? [];
    bucket.push({ reaction: row.reaction, count: Number(row.count) || 0 });
    grouped.set(row.post_id, bucket);
  }

  const summaries: Record<string, ReactionTally[]> = {};
  for (const [postId, rows] of grouped) summaries[postId] = summariseReactions(rows);
  return summaries;
}

/**
 * Write the desired reaction. `null` removes the row (the second press on the
 * reaction you already gave), a kind inserts or changes it.
 *
 * `changed` distinguishes a real row change from a no-op, so the caller knows
 * whether to keep an optimistic count or reconcile it against a fresh read.
 */
export async function writeFeedReaction(
  postId: string,
  userId: string,
  desired: FeedReaction | null
): Promise<{ changed: boolean; downgraded: boolean }> {
  if (reactionsAvailable === false) {
    /* No migration: keep the heart path working rather than losing the press. */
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
      /* The column is missing after all (an older database than the probe
         suggested). Fall back to the heart for this press and switch the
         feature off so the next render is the plain heart. */
      reactionsAvailable = false;
      return writeFeedReaction(postId, userId, desired === DEFAULT_REACTION ? DEFAULT_REACTION : null);
    }
    throw error;
  }

  reactionsAvailable = true;
  return { changed: (data?.length ?? 0) > 0, downgraded: false };
}

/**
 * The viewer's own reactions for a page, for databases where the ranked RPC
 * does not carry the column. Counts and choice come from the same read so a
 * single row cannot disagree with itself.
 */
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
