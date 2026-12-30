import { coordinated } from "./localFirst/coordinator";
import { localAccount } from "./localFirst/account";
import { enqueue } from "./outbox";
import { withAccountDb,notifyLocal } from "./localFirst/database";
import { Platform } from "react-native";
import { apiBase } from "./feed";
import { safeErrorMessage } from "./errors";
import { authRequest, supabase } from "./supabase";
import type { Whisper, WhisperHint } from "./types";

/** Received anonymous whispers are separate from normal-chat name consent.
 * Only /api/whispers/send observes context on the SEND request and writes the
 * private metadata table; clients cannot submit a paid fact or an account id. */
/** The inbox query: everything sent to me, newest first. */
async function networkWhispers(recipientId: string): Promise<Whisper[]> {
  const { data, error } = await supabase
    .from("messages")
    .select("id,message,image_url,created_at,is_read")
    .eq("recipient_id", recipientId)
    .order("created_at", { ascending: false }).order("id",{ascending:false}).limit(300);

  if (error) throw error;
  return (data || []) as Whisper[];
}

/** Marks one whisper read. RLS allows the recipient to update their own row. */
export async function markWhisperRead(messageId:string):Promise<void>{
 const owner=localAccount();if(!owner)return;
 const exists=await withAccountDb(owner,async db=>{const row=await db.getFirstAsync<{body:string}>("SELECT body FROM whispers WHERE id=?",[messageId]);if(!row)return false;let value;try{value=JSON.parse(row.body)}catch{return false}await db.runAsync("UPDATE whispers SET body=? WHERE id=?",[JSON.stringify({...value,is_read:true}),messageId]);return true});
 if(!exists)return;notifyLocal(owner,{kind:'other'});
 await enqueue({id:`whisper-read-${messageId}-${Date.now()}`,conversationId:owner,senderId:owner,content:"",replyToId:null,kind:"whisper-read",targetId:messageId});
}

/* ---------------------------------------------------------------------------
 * Sending — the public profile page's whisper form
 * ------------------------------------------------------------------------ */

/** Sends under the caller's RLS role through the shared web API; the service
 * role on that host writes metadata separately, never the message itself. */
export async function sendWhisper(input: {
  recipientId: string;
  message: string;
  imageUrl?: string | null;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  // Unlike legacy public feed reads, an anonymous send must NOT fall back to a
  // hard-coded production host: a staging guest could otherwise send to the
  // wrong Supabase project without any JWT mismatch to warn them.
  if (!process.env.EXPO_PUBLIC_API_BASE_URL?.trim()) {
    return { ok: false, error: "Whisper sending needs a configured web API host." };
  }
  try {
    const { data: { session } } = await authRequest("whisper sender session", () => supabase.auth.getSession());
    const response = await fetch(`${apiBase()}/api/whispers/send`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      },
      body: JSON.stringify({
        recipientId: input.recipientId,
        message: input.message,
        imageUrl: input.imageUrl ?? null,
        nativePlatform: Platform.OS === "ios" || Platform.OS === "android" ? Platform.OS : null,
      }),
    });
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as { error?: string };
      return { ok: false, error: body.error || "Couldn't send that message." };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: "Network error — check your connection before trying again." };
  }
}

/**
 * Deletes whispers completely — the photo from Cloudinary, then the row.
 *
 * Through `/api/messages/delete` rather than a client `delete()`, because the
 * photo has to be reaped from Cloudinary with the service role and the
 * authorization (caller is the recipient) has to be checked somewhere the
 * client cannot influence. The route accepts `messageId` or `messageIds`, so
 * one row and a multi-select are the same request.
 */
export async function deleteWhispers(
  messageIds: string[],
  accessToken: string
): Promise<{ ok: boolean; error?: string }> {
  if (messageIds.length === 0) return { ok: true };

  try {
    const res = await fetch(`${apiBase()}/api/messages/delete`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(messageIds.length === 1 ? { messageId: messageIds[0] } : { messageIds }),
    });

    if (!res.ok) {
      const json = (await res.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: json.error || "Couldn't delete that whisper." };
    }

    return { ok: true };
  } catch {
    return { ok: false, error: "Network error — nothing was deleted." };
  }
}

/* ---------------------------------------------------------------------------
 * Hints — the paid sender reveal
 * ------------------------------------------------------------------------ */

/** The message ids this user has already paid to reveal. */
export async function fetchHintUnlocks(userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from("anonymous_sender_reveals")
    .select("message_id")
    .eq("user_id", userId);

  if (error) {
    console.warn("[whispers] unlock list failed:", error.message);
    return [];
  }
  return (data || []).map((row) => (row as { message_id: string }).message_id);
}

/**
 * The hints behind those unlocks.
 *
 * Fetched through `whisper_hints_for`, a definer RPC that refuses any message
 * without a matching reveal row. The columns are not readable from a client at
 * all any more (202609070001 revokes them on `messages`), which is why this is
 * a function call and not a select — a paywall enforced in the UI is not a
 * paywall.
 */
export async function fetchHints(messageIds: string[]): Promise<WhisperHint[]> {
  if (messageIds.length === 0) return [];

  const { data, error } = await supabase.rpc("whisper_hints_for", { p_message_ids: messageIds });
  if (error) {
    console.warn("[whispers] hint fetch failed:", error.message);
    return [];
  }
  return (data as WhisperHint[] | null) ?? [];
}

export type HintAvailability = { available: boolean; cost: number };

/** The free status RPC returns no metadata; fail closed if unavailable.
 * `cost` is server-authoritative: 0 while the membership allowance covers the
 * hint, otherwise the configured coin price (currently 4). */
export async function fetchHintAvailabilityDetailed(messageIds: string[]): Promise<Record<string, HintAvailability>> {
  const result: Record<string, HintAvailability> = {};
  for (let i = 0; i < messageIds.length; i += 200) {
    const { data, error } = await supabase.rpc("whisper_hint_availability", {
      p_message_ids: messageIds.slice(i, i + 200),
    });
    if (error) throw error;
    for (const row of (data ?? []) as { message_id: string; can_unlock: boolean; cost?: number }[]) {
      result[row.message_id] = { available: row.can_unlock, cost: Number(row.cost ?? 0) };
    }
  }
  return result;
}

export async function fetchHintAvailability(messageIds: string[]): Promise<Record<string, boolean>> {
  const detailed = await fetchHintAvailabilityDetailed(messageIds);
  return Object.fromEntries(Object.entries(detailed).map(([id, value]) => [id, value.available]));
}

/**
 * Spends the coins and unlocks a hint. Returns the new balance.
 *
 * THE ARGUMENT NAME IS THE SERVER'S, NOT A GUESS. The deployed function is
 * `unlock_hint_with_coins(target_message_id uuid)` — note `target_message_id`,
 * not the `p_`-prefixed name most of this schema uses. PostgREST resolves an RPC
 * by argument name, so a call with `p_message_id` did not bind to it: the request
 * came back as "could not find the function … in the schema cache" and every tap
 * on Unlock failed without a row ever being written. That is the whole of the
 * "hints don't unlock" report — the coins were never spent and the reveal was
 * never created.
 *
 * `tests/native-rpc-contract.test.mjs` now checks every `.rpc()` call in this app
 * against the migration signatures, so a rename on either side fails the suite
 * instead of failing silently on a phone.
 */
export async function unlockHint(messageId: string): Promise<{ balance: number }> {
  const { data, error } = await supabase.rpc("unlock_hint_with_coins", { target_message_id: messageId });
  if (error) throw error;
  return { balance: Number(data ?? 0) };
}

/** Marks every unread whisper read in one request. */
export async function markAllWhispersRead(messageIds:string[]):Promise<void>{for(const id of messageIds)await markWhisperRead(id)}

/** Stable keyset pagination with validated PostgREST filter values. */
export async function fetchOlderWhispers(owner: string, before: { created_at: string; id: string }, limit = 100): Promise<Whisper[]> {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuid.test(owner) || !uuid.test(before.id) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|\+00:00)$/.test(before.created_at) || !Number.isFinite(Date.parse(before.created_at))) throw new Error("Invalid whisper cursor");
  const { data, error } = await supabase.from("messages").select("id,message,image_url,created_at,is_read").eq("recipient_id", owner)
    .or(`created_at.lt.${before.created_at},and(created_at.eq.${before.created_at},id.lt.${before.id})`)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(Math.max(1, Math.min(200, limit)));
  if (error) throw error;
  return (data ?? []) as Whisper[];
}

export const fetchWhispers=(owner:string)=>coordinated(`whispers:${owner}`,()=>networkWhispers(owner));
