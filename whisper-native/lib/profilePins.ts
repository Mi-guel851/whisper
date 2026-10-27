/**
 * THE PINNED WHISPER, READ AND WRITTEN.
 *
 * One table (`profile_pins`, 202610170001), one row per account, and the rules
 * that decide whether a pin is allowed at all live in `lib/pinCore.ts`. This
 * file is only the four calls: whose pin is it, pin this, unpin, and "this
 * server has no pins at all".
 *
 * THE LAST ONE IS NOT A HYPOTHESIS. Every database this app talks to is not
 * necessarily one where the migration has been applied, and the pin option must
 * not appear in a menu that would fail when tapped. The first read is the probe:
 * a missing table marks pins unavailable for the rest of the session, and the
 * screens hide the option instead of offering a dead one (`isMissingSchema`,
 * the same probe `lib/feed.ts` uses for reposts and saves).
 *
 * THE READ FILTERS ON THE PIN'S OWN `expires_at`. The column is copied from the
 * whisper by a trigger, so an expired pin is filtered by the database before it
 * is ever a card — the alternative is a profile that opens with somebody's
 * 25-hour-old whisper labelled as their opening statement.
 */
import { isMissingSchema, reportError, SAFE_GENERIC, SAFE_OFFLINE } from "./errors";
import { isPendingPostId } from "./ownPosts";
import { supabase } from "./supabase";

export type ProfilePin = {
  /** The pinned whisper, or null when this account has not pinned one. */
  postId: string | null;
  /** False once a read has shown this deployment has no `profile_pins`. */
  available: boolean;
};

/**
 * ALL of an account's pins, oldest pin first — the order the profile opens
 * in. `202610270002` widened the table from one pin per account to three;
 * this is the read the timeline renders, and `loadProfilePin` below stays
 * for callers that only need the headline.
 */
export type ProfilePins = {
  postIds: string[];
  available: boolean;
};

/** What is known right now, without waiting: `null` means "not asked yet". */
let pinsAvailable: boolean | null = null;

export function arePinsAvailable(): boolean | null {
  return pinsAvailable;
}

const UNAVAILABLE: ProfilePin = { postId: null, available: false };
const UNAVAILABLE_MANY: ProfilePins = { postIds: [], available: false };

/**
 * Whose whisper opens this profile. Never throws: the profile renders without a
 * pin, which is the correct answer for every failure — including the ones that
 * mean "this server cannot pin".
 */
export async function loadProfilePin(userId: string): Promise<ProfilePin> {
  /* The headline pin = the oldest live pin. Reads the list rather than
     `.maybeSingle()`: an account may hold three pins now, and a single-row
     read would error on the second instead of answering. */
  const many = await loadProfilePins(userId);
  return { postId: many.postIds[0] ?? null, available: many.available };
}

export async function loadProfilePins(userId: string): Promise<ProfilePins> {
  if (pinsAvailable === false) return UNAVAILABLE_MANY;
  if (!userId) return { postIds: [], available: true };

  const { data, error } = await supabase
    .from("profile_pins")
    .select("post_id")
    .eq("user_id", userId)
    .gt("expires_at", new Date().toISOString())
    .order("pinned_at", { ascending: true });

  if (error) {
    if (isMissingSchema(error)) {
      pinsAvailable = false;
      return UNAVAILABLE_MANY;
    }
    console.warn("[profile.pin] read failed:", error.message);
    return { postIds: [], available: true };
  }

  pinsAvailable = true;
  return {
    postIds: ((data ?? []) as { post_id: string }[]).map((row) => row.post_id),
    available: true,
  };
}

/**
 * Pin one whisper. A plain insert since `202610270002`: the pair is the
 * primary key, so a duplicate is a 23505 (already pinned — success) and a
 * fourth pin is the constraint trigger refusing, which the caller reports
 * verbatim instead of pretending.
 *
 * The upsert is the "one pin per account" rule being kept in one place: the
 * primary key on `user_id` turns a second pin into an update of the first row,
 * so the client never has to delete-then-insert (which would leave a window with
 * no pin at all if the second half failed).
 */
export async function pinPost(userId: string, postId: string): Promise<boolean> {
  if (!userId || !postId || pinsAvailable === false) return false;
  if (isPendingPostId(postId)) return false;

  const { error } = await supabase.from("profile_pins").insert({
    user_id: userId,
    post_id: postId,
    pinned_at: new Date().toISOString(),
  });

  if (!error) {
    pinsAvailable = true;
    return true;
  }
  if (error.code === "23505") return true;
  if (isMissingSchema(error)) {
    pinsAvailable = false;
    reportError("profile.pin", error, SAFE_GENERIC);
    return false;
  }
  reportError("profile.pin", error, SAFE_OFFLINE);
  return false;
}

/** The refusal text for a fourth pin, worded the same on both platforms. */
export function pinLimitMessage(): string {
  return "You can pin up to three whispers.";
}

/**
 * Take *this* whisper's pin down.
 *
 * Scoped to the post, not just the account, on purpose: the menus keep a copy of
 * "what is pinned" that can be a moment old, and "Unpin from profile" on the
 * post in front of you must never remove a pin that has since moved to a
 * different whisper. If the pin moved, this deletes nothing — and the caller
 * re-reads, so the label corrects itself instead of lying. Deleting a row that
 * is not there is success, not failure.
 */
export async function unpinPost(userId: string, postId: string): Promise<boolean> {
  if (!userId || !postId || pinsAvailable === false) return false;

  const { error } = await supabase
    .from("profile_pins")
    .delete()
    .eq("user_id", userId)
    .eq("post_id", postId);

  if (!error) {
    pinsAvailable = true;
    return true;
  }
  if (isMissingSchema(error)) {
    pinsAvailable = false;
    reportError("profile.pin", error, SAFE_GENERIC);
    return false;
  }
  reportError("profile.pin", error, SAFE_OFFLINE);
  return false;
}
