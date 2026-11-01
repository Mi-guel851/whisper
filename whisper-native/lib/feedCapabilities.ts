import { authRequest, supabase } from "./supabase";
import { apiBase } from "./feed";
import { reachableFetch } from "./net";
import { EDIT_MAX_LENGTH, EDIT_WINDOW_MS, PHOTO_MODE_FORCED_ON, PHOTO_MODE_FORCED_OFF } from "./feedRules";
import type { FeedPost } from "./types";

/**
 * THE REQUESTS BEHIND THE FEED'S SERVER-GATED FEATURES.
 *
 * The rules themselves — the ten-minute window, who may edit, what counts as an
 * ordinary photo — are in `lib/feedRules.ts`. This file is the half that talks
 * to the database, and it is deliberately the only half that does: the Edit
 * action is offered only once the server has been asked whether it can accept
 * one, and the composer offers the photo-mode choice only once the server has
 * been asked whether it can store it — so both turn themselves on when the
 * migration lands instead of failing in front of the user. Re-exported so screens
 * import from one place.
 */

export {
  EDIT_MAX_LENGTH,
  EDIT_WINDOW_MS,
  PHOTO_MODE_FORCED_OFF,
  PHOTO_MODE_FORCED_ON,
  canEditPost,
  editSecondsLeft,
  isOrdinaryFeedPhoto,
} from "./feedRules";

/* ---------------------------------------------------------------------------
 * Photo mode: can this deployment store the choice?
 *
 * The same question the web composer asks, asked the same way — the reader
 * itself is the probe. `public_feed_page` returns `photo_view_once` only once
 * `202609280001_feed_photo_mode_and_edit.sql` has been applied, and that same
 * migration is what adds the column the choice is written to, so one answer
 * covers both halves: a reader that hands back the mode can only exist on a
 * database that stores it.
 *
 * ASKED, RATHER THAN CONFIGURED. The alternative — `EXPO_PUBLIC_FEED_PHOTO_MODE=1`
 * — means a deployment that applies the migration also has to rebuild and
 * reship the app before anyone can use the feature, and a build pointed at a
 * server that *has* it hides the choice for no reason. The override stays for
 * the cases where a build knows better.
 * ------------------------------------------------------------------------ */

let photoModeSupport: boolean | null = PHOTO_MODE_FORCED_ON
  ? true
  : PHOTO_MODE_FORCED_OFF
    ? false
    : null;

let photoModeInFlight: Promise<boolean> | null = null;

/** What is known right now, without waiting: `null` means "not asked yet". */
export function photoModeKnown(): boolean | null {
  return photoModeSupport;
}

/**
 * Asks whether this deployment can store a photo's mode.
 *
 * One answer per process, shared by every composer that asks — the answer is a
 * property of the deployment, not of the post — and concurrent callers share one
 * request rather than racing a probe each.
 *
 * FAILS CLOSED. No such function, no such column, no permission, no session, a
 * dropped connection: every one of those means "the choice is not offered",
 * which leaves a photo what it has always been — a one-look whisper. Assuming
 * the server is ready is the one wrong answer that would let an author post what
 * they were told was a normal photo and get a locked one.
 */
export async function photoModeSupported(): Promise<boolean> {
  if (photoModeSupport !== null) return photoModeSupport;
  if (photoModeInFlight) return photoModeInFlight;

  photoModeInFlight = (async () => {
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

      if (error) console.warn("[feed] photo mode unavailable:", error.message);
      photoModeSupport = !error;
    } catch (error) {
      console.warn("[feed] photo mode probe failed:", error);
      photoModeSupport = false;
    }
    return photoModeSupport === true;
  })().finally(() => {
    photoModeInFlight = null;
  });

  return photoModeInFlight;
}

/* ---------------------------------------------------------------------------
 * Galleries: can this deployment store a post's extra photos?
 *
 * A multi-photo post stores its additional photos in
 * `public_feed_post_photos` (`202610010001_verified_feed_photo_galleries.sql`)
 * and `/api/coins/feed-post` refuses the whole post — refund intact — when
 * that table is not there. Offering the gallery picker on such a deployment
 * means the author finds that out only after every photo has uploaded: the
 * exact failure the photo-mode probe exists to prevent. So the composer asks
 * first, the same way, and the table itself is the probe: the migration
 * grants authenticated readers a select on it, so a limited read succeeds on
 * a migrated database and fails — no such table — on one that has not run
 * it. Every refusal, like every refusal here, means "not offered", and a
 * verified author on an unmigrated deployment gets the single-photo composer
 * instead of a refusal after the fact.
 * ------------------------------------------------------------------------ */

/** The deployment has said, at build time, that it stores galleries. */
export const GALLERIES_FORCED_ON = process.env.EXPO_PUBLIC_FEED_GALLERIES === "1";

/** The deployment has said, at build time, to never offer galleries. */
export const GALLERIES_FORCED_OFF = process.env.EXPO_PUBLIC_FEED_GALLERIES === "0";

let gallerySupport: boolean | null = GALLERIES_FORCED_ON
  ? true
  : GALLERIES_FORCED_OFF
    ? false
    : null;

let galleryInFlight: Promise<boolean> | null = null;

/** What is known right now, without waiting: `null` means "not asked yet". */
export function galleriesKnown(): boolean | null {
  return gallerySupport;
}

/**
 * Asks whether this deployment can store a post's extra photos.
 *
 * One answer per process, shared by every composer that asks — the answer is
 * a property of the deployment, not of the post — and concurrent callers
 * share one request rather than racing a probe each.
 *
 * FAILS CLOSED. No such table, no permission, no session, a dropped
 * connection: every one of those means the gallery picker is not offered,
 * which leaves a verified author the single-photo composer they have always
 * had. Assuming the server is ready is the one wrong answer that ends in
 * "Multi-photo posts aren't available on this server yet." after the upload.
 */
export async function galleriesSupported(): Promise<boolean> {
  if (gallerySupport !== null) return gallerySupport;
  if (galleryInFlight) return galleryInFlight;

  galleryInFlight = (async () => {
    try {
      const { error } = await supabase
        .from("public_feed_post_photos")
        .select("post_id")
        .limit(1);

      if (error) console.warn("[feed] galleries unavailable:", error.message);
      gallerySupport = !error;
    } catch (error) {
      console.warn("[feed] gallery probe failed:", error);
      gallerySupport = false;
    }
    return gallerySupport === true;
  })().finally(() => {
    galleryInFlight = null;
  });

  return galleryInFlight;
}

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

export type EditResult = { ok: true; body: string } | { ok: false; error: string; unsupported?: boolean };

/**
 * Saves an edited body.
 *
 * The server moderates the new body before the existing database function
 * enforces authorship, the edit window and character limit.
 */
export async function editFeedPost(post: FeedPost, body: string): Promise<EditResult> {
  const trimmed = body.trim();
  if (!trimmed) return { ok: false, error: "A whisper needs some words." };
  if (trimmed.length > EDIT_MAX_LENGTH) {
    return { ok: false, error: `Keep it under ${EDIT_MAX_LENGTH} characters.` };
  }

  try {
    const { data: { session } } = await authRequest("getSession/feed-edit", () => supabase.auth.getSession());
    if (!session) return { ok: false, error: "Sign in to edit this whisper." };
    const response = await reachableFetch(`${apiBase()}/api/feed/edit`, {
      method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ postId: post.id, message: trimmed }),
    }, 60_000);
    const data = await response.json();
    if (!response.ok) return { ok: false, error: data.error ?? "Couldn't save that edit." };
    editSupport = true;
    return { ok: true, body: data.body ?? trimmed };
  } catch {
    return { ok: false, error: "Couldn't save that edit. Check your connection and try again." };
  }
}
