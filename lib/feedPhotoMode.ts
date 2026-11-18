/**
 * THE PUBLIC FEED'S PHOTO MODE — one flag, one address, and the question that
 * decides whether the choice is offered at all.
 *
 * THE RULE. A photo on the feed is either:
 *
 *   NORMAL      `photo_view_once === false` — what a photo means anywhere else:
 *               public, permanent, rendered as a picture, safe to share. This is
 *               the DEFAULT, and the mode the composer pre-selects.
 *   VIEW ONCE   `photo_view_once === true` — the whisper rule: a blurred chip in
 *               the timeline, one look per viewer, served by the receipt route.
 *
 * That name means one thing on both sides of the wire — true *is* view-once —
 * and the readers project the column straight through instead of negating it
 * (`supabase/migrations/202609280001_feed_photo_mode_and_edit.sql`, held to it by
 * `tests/feed-photo-mode.test.mjs`).
 *
 * WHY THE CHOICE HAS TO BE ASKED FOR
 *
 * The mode is a column (`public_feed_posts.is_view_once`) written by
 * `/api/coins/feed-post` and returned by the feed readers. A deployment that has
 * not run that migration cannot store the choice — and a control whose value the
 * server would discard is worse than no control, because the author would believe
 * a photo was public when it was not.
 *
 * So instead of a build-time flag that a deployment has to remember to flip, the
 * composer asks the server once per page load:
 *
 *   `feedPhotoModeSupported()`   probes `public_feed_page` for the
 *                                `photo_view_once` column. The readers and the
 *                                column ship in the same migration, so one answer
 *                                covers both: a reader that returns the mode can
 *                                only exist on a database that stores it.
 *
 * FAILS CLOSED. A missing function, a refused call, a signed-out visitor, a
 * network error — every one of them means "the choice is not offered", which
 * leaves a photo what it has always been: a view-once whisper. The opposite
 * default, assuming the server is ready, is the single outcome that would break
 * an author's promise about their own picture.
 *
 * `NEXT_PUBLIC_FEED_PHOTO_MODE` remains as an override for a deployment that
 * wants to decide for itself rather than ask:
 *
 *   `=1`  offer the choice without probing (a deployment that knows)
 *   `=0`  never offer it (a deployment that wants the old behaviour outright)
 *
 * RENDERING NEEDS NO PERMISSION, AND NO DEFAULT. A row says what it is: `false`
 * is an ordinary photo, `true` is a whisper, and `undefined` — a database without
 * the migration — keeps every photo a whisper. Nothing may treat "absent" as
 * "ordinary"; that is why `isOrdinaryPhoto` asks for exactly `false`.
 */
import { supabase } from "@/lib/supabase/client";

/** The deployment has said, at build time, that it can store the choice. */
export const FEED_PHOTO_MODE_FORCED_ON = process.env.NEXT_PUBLIC_FEED_PHOTO_MODE === "1";

/** The deployment has said, at build time, to never offer the choice. */
export const FEED_PHOTO_MODE_FORCED_OFF = process.env.NEXT_PUBLIC_FEED_PHOTO_MODE === "0";

/**
 * The public address of an ordinary photo.
 *
 * Not the storage URL: `image_path` embeds the author's id, and correlating two
 * anonymous posts to one author is the leak that matters in this feed. This
 * route resolves the id server-side, serves the bytes, and caches them hard — so
 * the picture can appear in an `<img>`, a link preview, or someone else's
 * WhatsApp, none of which could carry a session or spend a look.
 */
export function ordinaryPhotoUrl(
  postId: string,
  photoIndex = 0,
  /**
   * Which rendition the caller is asking for.
   *
   * `"feed"` is the bounded 960×640 WebP the timeline draws while scrolling;
   * `"grid"` is the 320×320 square used by compact grids. Omit it for the
   * full-size original, which is what the fullscreen viewer and link previews
   * need. The server caps each rendition and falls back to the original when a
   * Cloudinary account refuses transformations, so a variant can never 404 a
   * photo that exists.
   *
   * Why it matters: the timeline used to ask for the original. A 4 MB phone
   * photo proxied through this route — which deliberately sends `no-store` —
   * had to arrive in full before a single square pixel of the feed appeared,
   * which is the "images take forever while scrolling" report. The rendition is
   * roughly an eighth of the bytes and arrives into the same square.
   */
  variant?: "feed" | "grid",
): string {
  const index = Math.max(0, Math.floor(photoIndex));
  const extra = index > 0 ? `&index=${index}` : "";
  const rendition = variant ? `&variant=${variant}` : "";
  return `/api/feed/photo?post=${encodeURIComponent(postId)}${extra}${rendition}`;
}

/** The same rule the server applies when it decides what to serve. */
export function isOrdinaryPhoto(row: { has_image?: boolean | null; photo_view_once?: boolean | null }) {
  return row.has_image === true && row.photo_view_once === false;
}

/* --------------------------------------------------------------------------
 * The capability question
 *
 * One answer per page load, shared by every composer that asks: the answer is a
 * property of the deployment, not of the post. Concurrent callers share one
 * request rather than racing three probes at one database.
 * ------------------------------------------------------------------------ */

let cachedSupport: boolean | null = FEED_PHOTO_MODE_FORCED_ON
  ? true
  : FEED_PHOTO_MODE_FORCED_OFF
    ? false
    : null;

let inFlight: Promise<boolean> | null = null;

/** What is known right now, without waiting: `null` means "not asked yet". */
export function feedPhotoModeKnown(): boolean | null {
  return cachedSupport;
}

/**
 * Asks whether this deployment can store a photo's mode.
 *
 * The probe is the reader itself, asking for the one column that only the
 * post-migration version of it returns. `p_limit: 1` keeps it to a single row;
 * the answer is cached for the page, so the cost is one call per visitor who
 * opens a composer.
 */
export function feedPhotoModeSupported(): Promise<boolean> {
  if (cachedSupport !== null) return Promise.resolve(cachedSupport);
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const { error } = await supabase
        .rpc("public_feed_page", {
          p_sort: "new",
          p_topic: null,
          p_search: null,
          p_limit: 1,
          p_offset: 0,
        })
        .select("photo_view_once");

      /* Any refusal — no such column, no such function, no permission, no
         session — is a "not yet". See the fail-closed note above. */
      cachedSupport = !error;
    } catch {
      cachedSupport = false;
    }
    return cachedSupport === true;
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}
