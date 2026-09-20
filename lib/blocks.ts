"use client";

import { supabase } from "@/lib/supabase/client";

/**
 * Blocking, from the app's side.
 *
 * One RPC per direction (202609120002) for the reason that migration explains:
 * the delete half of `blocked_users` never had a policy, so a client-side
 * "unblock" would have removed zero rows and reported success. The RPCs run as
 * the table owner, are self-only (`auth.uid()` decides, never the argument) and
 * are idempotent, so a double-tap on a menu item is a no-op rather than an
 * error.
 *
 * The block is never a local flag anywhere: what the UI reads back is the
 * server's answer, because the consequence — no whispers, no calls, no pending
 * request — is enforced in the database, not in this file.
 */

export type BlockResult =
  | {
      ok: true;
      status: "blocked" | "already_blocked" | "unblocked" | "not_blocked";
      /** Set on unblock: the friendship the pause was holding is live again.
          A block no longer deletes friendship rows (202609190003), so this is
          true immediately for a pair that was friends — which is exactly the
          sentence the unblock confirmation gets to say. */
      friendshipRestored?: boolean;
      /** Set on unblock: a pending request froze with the block and is
          actionable again now that it is lifted. */
      pendingRequest?: boolean;
      /** Set on block: how many friendship rows the pause is holding. */
      suspendedFriendships?: number;
    }
  | { ok: false; error: string };

/**
 * Block someone.
 *
 * A block is a PAUSE, not an ending (202609190003): the server writes the
 * block row and cancels any call still ringing between the pair (a live call
 * is left alone), and leaves the friendship and any pending request exactly
 * where they are — suspended, invisible in the Friends hub, non-actionable —
 * so that unblocking hands the relationship straight back. What actually
 * stops contact (no messages, no calls) is enforced by the database guards on
 * `messages` and `start_call_log`, which read `blocked_users` directly and
 * never needed the friendship rows to be deleted.
 */
export async function blockUser(userId: string): Promise<BlockResult> {
  if (!userId) return { ok: false, error: "No user to block." };
  try {
    const { data, error } = await supabase.rpc("block_user", { p_user_id: userId } as never);
    if (error) {
      /* An un-migrated database answers with "function not found"; saying so is
         more honest than a generic failure, because the fix is a migration. */
      const missing =
        error.code === "PGRST202" || error.code === "42883" || /function .* does not exist/i.test(error.message ?? "");
      return {
        ok: false,
        error: missing ? "Blocking isn't available on this server yet." : error.message || "Couldn't block them.",
      };
    }
    const payload = (data ?? {}) as { status?: string };
    return {
      ok: true,
      status: payload.status === "already_blocked" ? "already_blocked" : "blocked",
      suspendedFriendships:
        typeof (payload as { suspended_friendships?: unknown }).suspended_friendships === "number"
          ? (payload as { suspended_friendships: number }).suspended_friendships
          : undefined,
    };
  } catch {
    return { ok: false, error: "Couldn't block them. Check your connection and try again." };
  }
}

/** Lift a block this user placed. With the pause semantics the friendship
    (and any frozen pending request) is live again the moment this succeeds —
    `friendshipRestored` on the result is the server saying so, which is what
    lets the confirmation read "you're friends again" instead of a guess. */
export async function unblockUser(userId: string): Promise<BlockResult> {
  if (!userId) return { ok: false, error: "No user to unblock." };
  try {
    const { data, error } = await supabase.rpc("unblock_user", { p_user_id: userId } as never);
    if (error) {
      const missing =
        error.code === "PGRST202" || error.code === "42883" || /function .* does not exist/i.test(error.message ?? "");
      return {
        ok: false,
        error: missing ? "Unblocking isn't available on this server yet." : error.message || "Couldn't unblock them.",
      };
    }
    const payload = (data ?? {}) as {
      status?: string;
      friendship_restored?: boolean;
      pending_request?: boolean;
    };
    return {
      ok: true,
      status: payload.status === "not_blocked" ? "not_blocked" : "unblocked",
      friendshipRestored: payload.friendship_restored === true,
      pendingRequest: payload.pending_request === true,
    };
  } catch {
    return { ok: false, error: "Couldn't unblock them. Check your connection and try again." };
  }
}

/**
 * The people this user has blocked, as ids.
 *
 * Only the rows this user placed (`user_id = me`) — the RLS SELECT policy also
 * exposes rows where the user is the *blocked* party, and using that to label a
 * menu item would tell someone they are blocked, which is exactly what a block
 * must not disclose.
 */
export async function fetchBlockedIds(myId: string): Promise<Set<string>> {
  if (!myId) return new Set();
  const { data, error } = await supabase
    .from("blocked_users")
    .select("blocked_user_id")
    .eq("user_id", myId);
  if (error) {
    console.error("Blocklist fetch error:", error.message);
    return new Set();
  }
  return new Set((data ?? []).map((row) => (row as { blocked_user_id: string }).blocked_user_id));
}
