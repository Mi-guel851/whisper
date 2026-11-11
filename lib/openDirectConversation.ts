import { supabase } from "@/lib/supabase/client";

/** Use the normal caller/RLS path; this never grants friendship or chat unlocks. */
export async function openDirectConversation(userId: string, peerId: string): Promise<string> {
  if (!userId || !peerId || userId === peerId) throw new Error("Choose another user to message.");
  const [userA, userB] = [userId, peerId].sort();
  const find = () => supabase.from("conversations").select("id").eq("user_a", userA).eq("user_b", userB).maybeSingle();
  const { data: existing, error: readError } = await find();
  if (readError) throw new Error("Couldn't open this chat. Please try again.");
  if (existing) return existing.id;
  const { data, error } = await supabase.from("conversations").insert({
    user_a: userA, user_b: userB, user_a_label: "Anonymous Friend", user_b_label: "Anonymous Friend",
    last_message_at: new Date().toISOString(),
  }).select("id").single();
  if (data) return data.id;
  if (error?.code === "23505") {
    const { data: winner } = await find();
    if (winner) return winner.id;
  }
  // Pending requests use the existing RPC; it verifies the relationship itself.
  const { data: pending, error: pendingError } = await supabase.rpc("ensure_pending_conversation", { target_user_id: peerId });
  if (!pendingError && pending) return pending;
  throw new Error("Couldn't open this chat. You may need to add this person as a friend first.");
}
