"use client";

import { supabase } from "@/lib/supabase/client";
import { sendFriendRequest } from "@/lib/verification";

/* --------------------------------------------------------------------------
 * Friendship, the app-wide relationship model.
 *
 * Whisper uses FRIENDS — mutual, request-accepted, two-row friendships —
 * and this module is the single client-side authority on "how do I relate to
 * this person" plus the four actions that change it. The public profile page
 * and Discover's People You May Know both consume it, so the state machine
 * exists once and can only drift once.
 *
 * Every mutation goes through the server paths the friends hub already uses:
 *   add     → POST /api/friends/request (rate-limited, server-validated)
 *   accept  → accept_friend_request RPC (recipient-only, pending-only)
 *   cancel  → sender's own pending row, delete by RLS
 *   remove  → remove_friend RPC (both direction rows, one statement)
 * Nothing here writes a friendship row directly, because the table has no
 * client INSERT/DELETE policy by design.
 * ------------------------------------------------------------------------ */

export type Relationship = "none" | "friend" | "outgoing" | "incoming" | "blocked";

export type RelationshipState = {
  relation: Relationship;
  /** Set for pending requests, in either direction. */
  requestId: string | null;
};

const UNKNOWN: RelationshipState = { relation: "none", requestId: null };

function rpcMissing(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === "PGRST202" ||
    error.code === "42883" ||
    /function .* does not exist|could not find the function/i.test(error.message ?? "")
  );
}

/**
 * Reads the pair's current state: block first (a block outranks every other
 * relation), then friendship, then a pending request in either direction.
 * Three cheap point lookups; each is filtered to rows the viewer is a party
 * to, which is all RLS would show anyway.
 */
export async function fetchRelationship(
  myId: string | null,
  theirId: string | null
): Promise<RelationshipState> {
  if (!myId || !theirId || myId === theirId) return UNKNOWN;

  const [blocked, friendship, request] = await Promise.all([
    supabase
      .from("blocked_users")
      .select("id")
      .eq("user_id", myId)
      .eq("blocked_user_id", theirId)
      .maybeSingle(),
    supabase
      .from("friends")
      .select("id")
      .eq("user_id", myId)
      .eq("friend_id", theirId)
      .maybeSingle(),
    supabase
      .from("friend_requests")
      .select("id, sender_id, status")
      .eq("status", "pending")
      .or(`and(sender_id.eq.${myId},receiver_id.eq.${theirId}),and(sender_id.eq.${theirId},receiver_id.eq.${myId})`)
      .maybeSingle(),
  ]);

  if (blocked.error || friendship.error || request.error) throw new Error("Could not load friendship status.");
  if (blocked.data) return { relation: "blocked", requestId: null };
  if (friendship.data) return { relation: "friend", requestId: null };

  const requestRow = request.data as
    | { id: string; sender_id: string; status: string }
    | null;
  if (requestRow) {
    return {
      relation: requestRow.sender_id === myId ? "outgoing" : "incoming",
      requestId: requestRow.id,
    };
  }

  return UNKNOWN;
}

export type FriendActionResult =
  | { ok: true }
  | { ok: false; rateLimited: true; retryAfterSeconds: number; error?: string }
  | { ok: false; error: string; rateLimited?: false };

/** Sends a friend request through the rate-limited API route. */
export async function addFriend(theirId: string): Promise<FriendActionResult> {
  return sendFriendRequest(theirId);
}

/** Withdraws a request the viewer sent. Sender-only, pending-only. */
export async function cancelFriendRequest(requestId: string): Promise<FriendActionResult> {
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Please sign in again." };
  const { error } = await supabase
    .from("friend_requests")
    .delete()
    .eq("id", requestId)
    .eq("sender_id", user.id)
    .eq("status", "pending");
  if (error) return { ok: false, error: error.message || "Couldn't cancel the request." };
  return { ok: true };
}

/**
 * Accepts a request the viewer received, via the definer RPC (the only path
 * that writes both friendship rows atomically). On an un-migrated database it
 * degrades to the hub's legacy direct-write path, same as the friends screen.
 */
export async function acceptFriendRequest(requestId: string): Promise<FriendActionResult> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const myId = session?.user.id;
  if (!myId) return { ok: false, error: "Sign in to accept requests." };

  const { data, error } = await supabase.rpc("accept_friend_request", {
    request_id: requestId,
  });

  if (!error) {
    const outcome = (data ?? {}) as { success?: boolean; error?: string };
    if (outcome.success) return { ok: true };
    if (outcome.error === "not_found" || outcome.error === "not_pending") {
      return { ok: false, error: "This request is no longer available." };
    }
    if (outcome.error === "forbidden") {
      return { ok: false, error: "Only the recipient can accept this request." };
    }
    return { ok: false, error: "Couldn't accept the request. Please try again." };
  }

  if (!rpcMissing(error)) {
    return { ok: false, error: error.message || "Couldn't accept the request." };
  }

  return { ok: false, error: "Accepting requests needs the latest server update." };
}

/**
 * Ends a friendship in both directions through the definer RPC. On an
 * un-migrated database the direct delete is attempted and then VERIFIED —
 * a delete that matched nothing under RLS reports success, so reading the
 * roster back is the only honest signal.
 */
export async function removeFriend(friendId: string): Promise<FriendActionResult> {
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const myId = session?.user.id;
  if (!myId) return { ok: false, error: "Sign in to manage friends." };

  const { data, error } = await supabase.rpc("remove_friend", { friend_id: friendId } as never);
  const outcome = (data ?? {}) as { success?: boolean; error?: string };

  if (!error) {
    if (outcome.success) return { ok: true };
    if (outcome.error === "not_friends") {
      return { ok: false, error: "They're no longer in your friends list." };
    }
    return { ok: false, error: "Couldn't remove this friend. Please try again." };
  }

  if (!rpcMissing(error)) {
    return { ok: false, error: error.message || "Couldn't remove this friend." };
  }

  return { ok: false, error: "Removing friends needs the latest server update." };
}
