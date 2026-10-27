"use client";

/**
 * THE PINNED WHISPERS, READ AND WRITTEN (web twin of native `lib/profilePins`).
 *
 * One table (`profile_pins`, 202610170001, widened to three per account by
 * 202610270002). An account opens its profile with up to three of its own
 * whispers, oldest pin first; the rest of the timeline follows newest-first.
 *
 * THE AVAILABILITY PROBE IS NOT PARANOIA, IT IS HISTORY. Not every database
 * this app talks to has the pin migration, and a menu entry that fails when
 * tapped is worse than no menu entry — so the first read doubles as the
 * probe, and a missing table hides the feature for the session.
 *
 * THE SERVER OWNS THE LIMIT. This module pre-checks the count so the menu can
 * explain a refusal before offering it, but the constraint trigger in
 * 202610270002 is what actually stops a fourth pin — including one from a
 * client that never called the check.
 */
import { supabase } from "@/lib/supabase/client";

export const MAX_PROFILE_PINS = 3;
export const PIN_MARKER = "Pinned";
export const PIN_MENU_LABEL = "Pin to profile";
export const UNPIN_MENU_LABEL = "Unpin from profile";
export const PIN_LIMIT_NOTE = "You can pin up to three whispers.";

export type ProfilePins = {
  /** Pinned post ids, oldest pin first (the order the profile opens in). */
  postIds: string[];
  /** False once a read has shown this deployment has no `profile_pins`. */
  available: boolean;
};

let pinsAvailable: boolean | null = null;

export function arePinsAvailable(): boolean | null {
  return pinsAvailable;
}

const UNAVAILABLE: ProfilePins = { postIds: [], available: false };

function isMissingSchemaError(error: { code?: string; message?: string }): boolean {
  return (
    error.code === "42P01" ||
    error.code === "PGRST205" ||
    /does not exist|schema cache/i.test(error.message ?? "")
  );
}

/**
 * Whose whispers open this profile, in pin order. Never throws: a profile
 * without its pins is still a profile, for every failure mode including
 * "this server cannot pin at all".
 */
export async function loadProfilePins(userId: string): Promise<ProfilePins> {
  if (pinsAvailable === false) return UNAVAILABLE;
  if (!userId) return { postIds: [], available: true };

  const { data, error } = await supabase
    .from("profile_pins")
    .select("post_id")
    .eq("user_id", userId)
    .gt("expires_at", new Date().toISOString())
    .order("pinned_at", { ascending: true });

  if (error) {
    if (isMissingSchemaError(error)) {
      pinsAvailable = false;
      return UNAVAILABLE;
    }
    console.warn("[profile.pin] read failed:", error.message);
    return { postIds: [], available: true };
  }

  pinsAvailable = true;
  return {
    postIds: ((data ?? []) as Array<{ post_id: string }>).map((row) => row.post_id),
    available: true,
  };
}

/**
 * Pin one whisper. A plain insert: the pair is the primary key now, so a
 * duplicate is a 23505 (already pinned — success), and a fourth pin is the
 * constraint trigger refusing, which the caller reports verbatim.
 */
export async function pinPost(userId: string, postId: string): Promise<{ ok: boolean; message?: string }> {
  if (!userId || !postId || pinsAvailable === false) return { ok: false };

  const { error } = await supabase.from("profile_pins").insert({
    user_id: userId,
    post_id: postId,
    pinned_at: new Date().toISOString(),
  });

  if (!error) {
    pinsAvailable = true;
    return { ok: true };
  }
  if (error.code === "23505") return { ok: true };
  if (isMissingSchemaError(error)) {
    pinsAvailable = false;
    return { ok: false };
  }
  return { ok: false, message: error.message };
}

/**
 * Take *this* whisper's pin down. Scoped to the post, not just the account:
 * a menu can be a moment old, and "Unpin" must never remove a pin that has
 * since moved to another whisper. Deleting an absent row is success.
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
  if (isMissingSchemaError(error)) pinsAvailable = false;
  return false;
}
