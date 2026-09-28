/**
 * THE PUBLIC FEED'S PHOTO MODE — one flag, one address.
 *
 * A feed photo is a one-look whisper unless its author chooses otherwise.
 * "Ordinary" means what a photo means anywhere else: public, permanent, visible
 * in the timeline as a picture rather than behind a chip, and safe to put in a
 * link preview or a shared card. That is the opposite of the whisper rule, so it
 * has to be a deliberate choice rather than an accident — which is why the
 * composer asks and why nothing here defaults to it.
 *
 * WHY A FLAG, AND WHAT IT GATES
 *
 * The mode lives in the database (`public_feed_posts.is_view_once`) and is set
 * by `/api/coins/feed-post`, both introduced by
 * `supabase/migrations/202609280001_feed_photo_mode_and_edit.sql`. A deployment
 * that has not applied it must not offer the choice: a switch whose value the
 * server would discard is worse than no switch. So:
 *
 *   FEED_PHOTO_MODE_ENABLED  the migration is applied — the composer shows the
 *                            choice, and the request carries `isViewOnce`
 *
 * The *rendering* side needs no flag. A row says what it is: the readers return
 * `photo_view_once`, and `false` means an ordinary photo, whatever the flag says.
 * `undefined` — a database without the migration — keeps every photo a whisper,
 * exactly as today.
 */
export const FEED_PHOTO_MODE_ENABLED = process.env.NEXT_PUBLIC_FEED_PHOTO_MODE === "1";

/**
 * The public address of an ordinary photo.
 *
 * Not the storage URL: `image_path` embeds the author's id, and correlating two
 * anonymous posts to one author is the leak that matters in this feed. This
 * route resolves the id server-side, serves the bytes, and caches them hard — so
 * the picture can appear in an `<img>`, a link preview, or someone else's
 * WhatsApp, none of which could carry a session or spend a look.
 */
export function ordinaryPhotoUrl(postId: string): string {
  return `/api/feed/photo?post=${encodeURIComponent(postId)}`;
}

/** The same rule the server applies when it decides what to serve. */
export function isOrdinaryPhoto(row: { has_image?: boolean | null; photo_view_once?: boolean | null }) {
  return row.has_image === true && row.photo_view_once === false;
}
