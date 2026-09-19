import { supabase } from "./supabase";

/**
 * Inbox blocking — the native copy of the web app's `lib/blocks.ts`.
 *
 * One RPC per direction (migration `202609120002`) for the reason that
 * migration explains: a block is a relationship both clients must read the
 * same way, and the function is the only writer. An un-migrated database
 * answers "function not found" — reported honestly, because the fix is a
 * migration, not a retry.
 */

export type BlockResult =
  | {
      ok: true;
      status: "blocked" | "already_blocked" | "unblocked" | "not_blocked";
      /** Unblock: the friendship the pause was holding is live again. */
      friendshipRestored?: boolean;
      /** Unblock: a frozen pending request is actionable again. */
      pendingRequest?: boolean;
      /** Block: how many friendship rows the pause is holding. */
      suspendedFriendships?: number;
    }
  | { ok: false; error: string };

const MISSING = (message?: string | null) =>
  Boolean(
    message &&
      (message.includes("PGRST202") ||
        message.includes("42883") ||
        /function .* does not exist/i.test(message))
  );

/** Block an account. A PAUSE, not an ending (202609190003): DMs and calls die
    both ways while it stands, the friendship rows stay where they are, and
    the unblock hands them straight back. */
export async function blockUser(userId: string): Promise<BlockResult> {
  if (!userId) return { ok: false, error: "No user to block." };
  try {
    const { data, error } = await supabase.rpc("block_user", { p_user_id: userId } as never);
    if (error) {
      if (MISSING(error.code) || MISSING(error.message)) {
        return { ok: false, error: "Blocking isn't available on this server yet." };
      }
      return { ok: false, error: error.message || "Couldn't block them." };
    }
    const payload = (data ?? {}) as { status?: string; suspended_friendships?: number };
    return {
      ok: true,
      status: payload.status === "already_blocked" ? "already_blocked" : "blocked",
      suspendedFriendships:
        typeof payload.suspended_friendships === "number" ? payload.suspended_friendships : undefined,
    };
  } catch {
    return { ok: false, error: "Couldn't block them. Check your connection and try again." };
  }
}

/** Lift a block this user placed. The friendship (and any frozen request)
    is live again the moment this succeeds. */
export async function unblockUser(userId: string): Promise<BlockResult> {
  if (!userId) return { ok: false, error: "No user to unblock." };
  try {
    const { data, error } = await supabase.rpc("unblock_user", { p_user_id: userId } as never);
    if (error) {
      if (MISSING(error.code) || MISSING(error.message)) {
        return { ok: false, error: "Blocking isn't available on this server yet." };
      }
      return { ok: false, error: error.message || "Couldn't unblock them." };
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

/** Every account this user has blocked (the web's exact query — the table
    lists one direction per row: `user_id` → `blocked_user_id`). The menu has
    to say Block or Unblock, and guessing either way is a lie with
    consequences. */
export async function fetchBlockedIds(myId: string): Promise<Set<string>> {
  if (!myId) return new Set();
  const { data, error } = await supabase
    .from("blocked_users")
    .select("blocked_user_id")
    .eq("user_id", myId);
  if (error) {
    console.warn("[blocks] list fetch failed:", error.message);
    return new Set();
  }
  return new Set(((data ?? []) as { blocked_user_id: string }[]).map((row) => row.blocked_user_id));
}
