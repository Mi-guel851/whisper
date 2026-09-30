import { sendMessage } from "./dms";
import { markNotificationRead } from "./notifications";
import { supabase } from "./supabase";

export type MessageNotificationAction = "reply" | "read" | "mute";

/** Never trust an FCM data field as authorization. Check the signed-in user
 * against the conversation before acting; the database also enforces RLS. */
export async function handleMessageNotificationAction(input: {
  action: MessageNotificationAction;
  conversationId: string;
  messageId?: string;
  notificationId?: string;
  text?: string;
  userId: string;
}): Promise<void> {
  const { action, conversationId, notificationId, userId } = input;
  const { data: conversation, error } = await supabase
    .from("conversations")
    .select("user_a,user_b")
    .eq("id", conversationId)
    .maybeSingle();
  if (error || !conversation || (conversation.user_a !== userId && conversation.user_b !== userId)) {
    throw new Error("This conversation is no longer available.");
  }

  if (action === "reply") {
    const content = input.text?.trim();
    if (!content) throw new Error("Open the chat to write your reply.");
    const result = await sendMessage({ conversationId, senderId: userId, content });
    if (!result.ok) throw new Error(result.error || "Couldn't send your reply.");
    return;
  }

  if (action === "read") {
    const { data: unread, error: unreadError } = await supabase
      .from("direct_messages")
      .select("id")
      .eq("conversation_id", conversationId)
      .neq("sender_id", userId)
      .is("read_at", null)
      .limit(1000);
    if (unreadError) throw unreadError;
    const ids = (unread ?? []).map((row) => row.id);
    if (ids.length) {
      const now = new Date().toISOString();
      const { error: readError } = await supabase
        .from("direct_messages")
        .update({ read_at: now, delivered_at: now })
        .in("id", ids)
        .eq("conversation_id", conversationId)
        .neq("sender_id", userId);
      if (readError) throw readError;
    }
    if (notificationId) await markNotificationRead(notificationId);
    return;
  }

  const { error: muteError } = await supabase.from("muted_conversations").upsert({
    user_id: userId,
    conversation_id: conversationId,
    muted_until: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
  }, { onConflict: "user_id,conversation_id" });
  if (muteError) throw new Error("Couldn't mute this chat. Update the app or try again.");
}
