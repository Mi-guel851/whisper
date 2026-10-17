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

/** What is known right now, without waiting: `null` means "not asked yet". */
let pinsAvailable: boolean | null = null;

export function arePinsAvailable(): boolean | null {
  return pinsAvailable;
}

const UNAVAILABLE: ProfilePin = { postId: null, available: false };

/**
 * Whose whisper opens this profile. Never throws: the profile renders without a
 * pin, which is the correct answer for every failure — including the ones that
 * mean "this server cannot pin".
 */
export async function loadProfilePin(userId: string): Promise<ProfilePin> {
  if (pinsAvailable === false) return UNAVAILABLE;
  if (!userId) return { postId: null, available: true };

  const { data, error } = await supabase
    .from("profile_pins")
    .select("post_id")
    .eq("user_id", userId)
    .gt("expires_at", new Date().toISOString())
    .maybeSingle();

  if (error) {
    if (isMissingSchema(error)) {
      pinsAvailable = false;
      return UNAVAILABLE;
    }
    /* A network failure is not a verdict on the schema: the pin simply does not
       show this time, and the option stays where it was. */
    console.warn("[profile.pin] read failed:", error.message);
    return { postId: null, available: true };
  }

  pinsAvailable = true;
  return { postId: (data as { post_id?: string } | null)?.post_id ?? null, available: true };
}

/**
 * Pin one whisper, replacing whatever was pinned before.
 *
 * The upsert is the "one pin per account" rule being kept in one place: the
 * primary key on `user_id` turns a second pin into an update of the first row,
 * so the client never has to delete-then-insert (which would leave a window with
 * no pin at all if the second half failed).
 */
export async function pinPost(userId: string, postId: string): Promise<boolean> {
  if (!userId || !postId || pinsAvailable === false) return false;
  if (isPendingPostId(postId)) return false;

  const { error } = await supabase
    .from("profile_pins")
    .upsert({ user_id: userId, post_id: postId, pinned_at: new Date().toISOString() }, { onConflict: "user_id" });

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
