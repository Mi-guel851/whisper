/**
 * MULTI-PHOTO GALLERIES — the capability question for the web composer.
 *
 * A gallery post stores its additional photos in `public_feed_post_photos`
 * (`supabase/migrations/202610010001_verified_feed_photo_galleries.sql`), and
 * `/api/coins/feed-post` refuses the whole post — refund intact — when that
 * table is not there. Offering the multi-photo picker on such a deployment
 * means the author finds that out only after every photo has uploaded, as a
 * "Multi-photo posts aren't available on this server yet." toast: the exact
 * failure the photo-mode probe (`lib/feedPhotoMode.ts`) exists to prevent.
 *
 * So the composer asks first, and the table itself is the probe. The
 * migration grants authenticated readers a select on
 * `(post_id, image_index, image_preview)`, so a limited read succeeds on a
 * migrated database and fails — no such table in the schema cache — on one
 * that has not run the migration. One answer covers the whole feature: a
 * database the read succeeds on is a database the insert path exists on.
 *
 * FAILS CLOSED. No such table, no permission, a signed-out visitor, a
 * network error — every one of those means "the picker is not offered",
 * which leaves a verified author the single-photo composer they have always
 * had. Assuming the server is ready is the one wrong answer that ends in a
 * refusal after the upload.
 *
 * `NEXT_PUBLIC_FEED_GALLERIES` remains as an override for a deployment that
 * wants to decide for itself rather than ask:
 *
 *   `=1`  offer galleries without probing (a deployment that knows)
 *   `=0`  never offer them (a deployment that wants single photos outright)
 */
import { supabase } from "@/lib/supabase/client";

/** The deployment has said, at build time, that it stores galleries. */
export const FEED_GALLERIES_FORCED_ON = process.env.NEXT_PUBLIC_FEED_GALLERIES === "1";

/** The deployment has said, at build time, to never offer galleries. */
export const FEED_GALLERIES_FORCED_OFF = process.env.NEXT_PUBLIC_FEED_GALLERIES === "0";

let cachedSupport: boolean | null = FEED_GALLERIES_FORCED_ON
  ? true
  : FEED_GALLERIES_FORCED_OFF
    ? false
    : null;

let inFlight: Promise<boolean> | null = null;

/** What is known right now, without waiting: `null` means "not asked yet". */
export function feedGalleriesKnown(): boolean | null {
  return cachedSupport;
}

/**
 * Asks whether this deployment can store a post's extra photos.
 *
 * One answer per page load, shared by every composer that asks: the answer
 * is a property of the deployment, not of the post. Concurrent callers share
 * one request rather than racing probes at one database.
 */
export function feedGalleriesSupported(): Promise<boolean> {
  if (cachedSupport !== null) return Promise.resolve(cachedSupport);
  if (inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const { error } = await supabase
        .from("public_feed_post_photos")
        .select("post_id")
        .limit(1);

      /* Any refusal — no such table, no permission, no session — is a "not
         yet". See the fail-closed note above. */
      if (error) console.warn("[feed] galleries unavailable:", error.message);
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
