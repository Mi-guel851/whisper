/**
 * MULTI-PHOTO GALLERIES — the capability question for the web composer.
 *
 * A gallery post stores its additional photos in `public_feed_post_photos`
 * (`supabase/migrations/202610010001_verified_feed_photo_galleries.sql`), and
 * `/api/coins/feed-post` refuses the whole post — refund intact — when that
 * table is not there. Offering the multi-photo picker on such a deployment
 * means the author finds that out only after every photo has uploaded.
 *
 * So the composer asks first, and the table itself is the probe.
 *
 * WHY THIS IS NOT "FAIL CLOSED" ANY MORE (2026-10-20)
 *
 * The first version treated EVERY error as "this deployment has no galleries":
 * no such table, no permission, a signed-out visitor, a flaky network. On a
 * real deployment that turned four photos into one for every author, forever —
 * the probe runs on mount, before the Supabase client has finished restoring
 * the session from storage, so the first (and, because the answer was cached
 * for the page load, only) probe ran as `anon`. `anon` has no grant on the
 * table, the read errors, and the picker silently degrades to a single photo.
 * That is the bug behind "web can't post multiple photos".
 *
 * The rule now is narrower and honest: only the *table is missing* answers
 * "not supported". Any other failure is a read we could not complete, which
 * says nothing about the deployment — the composer offers the gallery and the
 * server remains the authority. And a probe with no session is not cached at
 * all, because a signed-out read cannot answer a question about a signed-in
 * feature.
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
 * The only answer that means "this deployment cannot store a gallery": the
 * relation is absent from the schema (Postgres 42P01, or PostgREST's schema
 * cache miss, PGRST205). Everything else is a read that failed, not a feature
 * that is missing.
 */
function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const code = error.code ?? "";
  if (code === "42P01" || code === "PGRST205") return true;
  return /could not find the table|relation "public\.public_feed_post_photos" does not exist/i.test(
    error.message ?? ""
  );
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
      /* The probe reads a table granted to `authenticated` only, so it has to
         run with the reader's session. Mount can beat the session restore. */
      const {
        data: { session },
      } = await supabase.auth.getSession();

      if (!session) {
        /* Nothing learned. Deliberately NOT cached: the next mounted composer
           (after sign-in, or after the restore settles) asks again. */
        return true;
      }

      const { error } = await supabase
        .from("public_feed_post_photos")
        .select("post_id")
        .limit(1);

      if (isMissingTable(error)) {
        cachedSupport = false;
        console.warn("[feed] galleries unavailable:", error?.message);
      } else {
        if (error) console.warn("[feed] gallery probe inconclusive, offering galleries:", error.message);
        cachedSupport = true;
      }
    } catch (error) {
      /* A thrown fetch is a network problem, not a missing table. Offer the
         feature; the composer's upload path reports the real failure. */
      console.warn("[feed] gallery probe failed, offering galleries:", error);
      cachedSupport = true;
    }
    return cachedSupport === true;
  })().finally(() => {
    inFlight = null;
  });

  return inFlight;
}
