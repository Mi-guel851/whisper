import { MISSING_FUNCTION_CODES } from "./coins";
import { supabase } from "./supabase";
import { EDIT_MAX_LENGTH, EDIT_WINDOW_MS } from "./feedRules";
import type { FeedPost } from "./types";

/**
 * THE REQUESTS BEHIND THE FEED'S SERVER-GATED FEATURES.
 *
 * The rules themselves — the ten-minute window, who may edit, what counts as an
 * ordinary photo — are in `lib/feedRules.ts`. This file is the half that talks
 * to the database, and it is deliberately the only half that does: the Edit
 * action is offered only once the server has been asked whether it can accept
 * one, so the feature turns itself on when the migration lands instead of
 * failing in front of the user. Re-exported so screens import from one place.
 */

export {
  EDIT_MAX_LENGTH,
  EDIT_WINDOW_MS,
  PHOTO_MODE_ENABLED,
  canEditPost,
  editSecondsLeft,
  isOrdinaryFeedPhoto,
} from "./feedRules";

/**
 * Whether the server can accept an edit at all.
 *
 * `null` until something has asked. A refusal from the database is cached for
 * the rest of the process, so the Edit action disappears rather than failing
 * repeatedly; a success leaves it available.
 */
let editSupport: boolean | null = null;

export function editSupportKnown(): boolean | null {
  return editSupport;
}

/** True when the RPC answered that it does not exist yet. */
function isMissingFunction(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (MISSING_FUNCTION_CODES.has(error.code ?? "")) return true;
  return /could not find the function|does not exist|schema cache/i.test(error.message ?? "");
}

export type EditResult = { ok: true; body: string } | { ok: false; error: string; unsupported?: boolean };

/**
 * Saves an edited body.
 *
 * Through the function, never a direct UPDATE: the window, the authorship and
 * the character limit are all rules the database has to enforce, and the client
 * does not get to assert them. When the function is missing this reports
 * `unsupported` and remembers it, which is what hides the Edit action for the
 * rest of the session instead of letting the user tap into an error.
 */
export async function editFeedPost(post: FeedPost, body: string): Promise<EditResult> {
  const trimmed = body.trim();
  if (!trimmed) return { ok: false, error: "A whisper needs some words." };
  if (trimmed.length > EDIT_MAX_LENGTH) {
    return { ok: false, error: `Keep it under ${EDIT_MAX_LENGTH} characters.` };
  }

  const { data, error } = await supabase.rpc("edit_own_feed_post", {
    p_post_id: post.id,
    p_body: trimmed,
  });

  if (error) {
    if (isMissingFunction(error)) {
      editSupport = false;
      return {
        ok: false,
        unsupported: true,
        error: "Editing isn't enabled on this deployment yet.",
      };
    }
    /* The function owns the window and the authorship check, so its refusal is
       the authoritative one — surface it in the user's words, not the SQL's. */
    const message = /window|too late|expired/i.test(error.message)
      ? "The ten-minute edit window has closed."
      : /author/i.test(error.message)
        ? "Only the author can edit a whisper."
        : "Couldn't save that edit.";
    return { ok: false, error: message };
  }

  editSupport = true;

  const row = data as { body?: string } | null;
  return { ok: true, body: row?.body ?? trimmed };
}
