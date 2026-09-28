import type { FeedPost } from "./types";

/**
 * THE FEED'S SERVER-GATED RULES — post editing, and photo mode.
 *
 * Pure rules only: no network, no client, nothing to mock. The ten-minute
 * window, who may edit, and whether a row's photo is an ordinary one are decided
 * here and answered here, which is what makes them testable; the request that
 * acts on them lives in `lib/feedCapabilities.ts`.
 *
 * WHY THERE IS A CAPABILITY LAYER AT ALL
 *
 * Both features are half client and half database. The Public Feed's rows are
 * written by the deployment's `/api/coins/feed-post` route, read through the
 * `public_feed_page` function, and guarded by row-level security with **no
 * UPDATE policy for clients** — deliberately, so that a post cannot be rewritten
 * by a client that names its own id. So "edit your post within ten minutes"
 * needs a server function that enforces the window, the author and the character
 * limit, and "post a photo normally" needs the row to record the choice and the
 * read path to hand back the photo's address for those posts. Both are specified
 * in `docs/FEED-PHOTO-MODE-AND-EDIT.md`.
 *
 * Until that server half is applied, both features *say so* rather than pretend:
 * a button that silently does nothing, or a switch whose value is thrown away,
 * is worse than no button. See `lib/feedCapabilities.ts` for how each is probed.
 */

/* ---------------------------------------------------------------------------
 * Editing
 * ------------------------------------------------------------------------ */

/** Ten minutes, as specified. Exported so the UI and the copy agree. */
export const EDIT_WINDOW_MS = 10 * 60 * 1000;

/**
 * The longest body the server will store, mirroring the table's own constraint.
 * Used to stop the editor before it makes a request that would be refused.
 */
export const EDIT_MAX_LENGTH = 600;

/**
 * Whether this post is still inside its edit window — the client's own read of
 * the rule, used only to decide whether to *offer* Edit. The server is the
 * authority and enforces the same window on the write.
 */
export function canEditPost(post: FeedPost, userId: string | null, now = Date.now()): boolean {
  if (!userId || post.author_id !== userId) return false;
  /* An optimistic or refused row has no server id to edit. */
  if (post.id.startsWith("pending-") || post.send_state) return false;
  const created = Date.parse(post.created_at);
  if (Number.isNaN(created)) return false;
  return now - created <= EDIT_WINDOW_MS;
}

/** How long is left, in whole seconds. Zero once the window has closed. */
export function editSecondsLeft(post: FeedPost, now = Date.now()): number {
  const created = Date.parse(post.created_at);
  if (Number.isNaN(created)) return 0;
  return Math.max(0, Math.ceil((EDIT_WINDOW_MS - (now - created)) / 1000));
}

/* ---------------------------------------------------------------------------
 * Photo mode
 * ------------------------------------------------------------------------ */

/**
 * The two build-time overrides for the photo-mode question.
 *
 * The migration in `docs/FEED-PHOTO-MODE-AND-EDIT.md` records the choice as a
 * column, returns it from `public_feed_page`, and serves ordinary photos through
 * a public address instead of the one-look proxy. A build pointed at a server
 * without it must not offer a control whose value the server would drop on the
 * floor — but a build-time flag is a poor way to find that out, because whoever
 * applies the migration also has to remember to rebuild the app.
 *
 * So the question is asked of the server instead (`photoModeSupported()` in
 * `lib/feedCapabilities.ts`, the same probe the web composer makes), and
 * `EXPO_PUBLIC_FEED_PHOTO_MODE` survives only as an override for a build that
 * would rather decide for itself:
 *
 *   `=1`  offer the choice without asking (a build that knows its server)
 *   `=0`  never offer it (a build pinned to the old behaviour)
 *   unset ask, and fail closed — see `photoModeSupported`
 */
export const PHOTO_MODE_FORCED_ON = process.env.EXPO_PUBLIC_FEED_PHOTO_MODE === "1";

/** The build has said, up front, to never offer the choice. */
export const PHOTO_MODE_FORCED_OFF = process.env.EXPO_PUBLIC_FEED_PHOTO_MODE === "0";

/**
 * Whether this row's photo is an ordinary one — public, permanent, no look to
 * spend — rather than a view-once whisper.
 *
 * Read from the row the server returned, never assumed: `photo_view_once` is the
 * server's own flag. A database that has not had the migration applied simply
 * does not send it, and every photo stays what it is today. That is why this
 * asks for exactly `false` rather than "not true".
 */
export function isOrdinaryFeedPhoto(post: FeedPost): boolean {
  return post.has_image === true && post.photo_view_once === false;
}
