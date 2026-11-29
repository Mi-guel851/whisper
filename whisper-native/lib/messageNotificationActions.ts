import { localConversation } from "./localFirst/repository";
import { isOnline, isTransportError } from "./net";
import { markOwnedNotificationRead } from "./notifications";
import {
  enqueue,
  getLastOutboxError,
  isQueued,
  kickOutbox,
  subscribeOutbox,
} from "./outbox";
import { dismissDeviceNotification } from "./push";
import { supabase } from "./supabase";
import {
  GONE_CONVERSATION_MESSAGE,
  OFFLINE_MESSAGE,
  isRouteId,
  normalizeReplyText,
  refusedReplyMessage,
  type NotificationActionOutcome,
} from "./notificationActionCore";

export type MessageNotificationAction = "reply" | "read" | "mute";

/**
 * How long a reply action waits for the outbox to confirm the send before it
 * tells the user the reply is saved and will go out on its own. The reply is
 * never lost in that window; only the confirmation is deferred.
 */
const CONFIRM_WINDOW_MS = 15_000;

/**
 * Message actions from a notification: reply, mark as read, mute.
 *
 * Every action proves ownership first. The conversation's two participants are
 * read from the database under the signed-in session; a conversation id from the
 * payload that is not one of theirs is refused, whatever it claims to be.
 */
export async function handleMessageNotificationAction(input: {
  action: MessageNotificationAction;
  conversationId?: string;
  messageId?: string;
  notificationId?: string;
  text?: string;
  clientId?: string;
  userId: string;
}): Promise<NotificationActionOutcome> {
  const { action, conversationId, notificationId, userId } = input;

  if (!isRouteId(userId) || !isRouteId(conversationId)) {
    return { status: "failed", message: GONE_CONVERSATION_MESSAGE };
  }

  try {
    if(action==="reply"&&!isOnline()) {
      if(!await localConversation(userId,conversationId))return {status:"failed",message:GONE_CONVERSATION_MESSAGE};
      return replyFromNotification(conversationId,userId,input.text,input.clientId);
    }
    const readColumn = await ownedReadColumn(conversationId, userId);
    if (!readColumn) return { status: "failed", message: GONE_CONVERSATION_MESSAGE };

    if (action === "reply") return await replyFromNotification(conversationId, userId, input.text, input.clientId);
    if (action === "read") return await markConversationRead(conversationId, userId, notificationId, readColumn);
    return await muteConversation(conversationId, userId);
  } catch (error) {
    if (isTransportError(error) || !isOnline()) return { status: "failed", message: OFFLINE_MESSAGE };
    return { status: "failed", message: "Couldn't complete that action. Try again from the chat." };
  }
}

type ReadColumn = "user_a_last_read_at" | "user_b_last_read_at";

/**
 * The conversation's read-stamp column for this user, or null when the user is
 * not one of its two participants. The column is the ownership proof too: a
 * conversation that is not theirs has no column for them.
 */
async function ownedReadColumn(conversationId: string, userId: string): Promise<ReadColumn | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select("user_a,user_b")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw error;
  const row = data as { user_a?: string; user_b?: string } | null;
  if (!row) return null;
  if (row.user_a === userId) return "user_a_last_read_at";
  if (row.user_b === userId) return "user_b_last_read_at";
  return null;
}

/**
 * Sends a reply through the outbox.
 *
 * The outbox is the one sender in the app that already survives being offline,
 * shows a pending state in the thread, and runs oldest-first on reconnect. Using
 * it here means a reply typed in the shade is never a second, weaker send path.
 * The entry id is generated once and is the client identity of this reply, so a
 * retry never produces a second message for the same tap.
 */
export async function replyFromNotification(
  conversationId: string,
  userId: string,
  raw: string | undefined,
  clientId?: string
): Promise<NotificationActionOutcome> {
  const reply = normalizeReplyText(raw);
  if (!reply.ok) {
    return {
      status: "failed",
      message: reply.reason === "too-long" ? "That reply is too long to send from the notification." : "Type a reply before sending.",
    };
  }

  const id = clientId ?? `notif-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  await enqueue({ id, conversationId, senderId: userId, content: reply.text, replyToId: null });

  if (!isOnline()) {
    return { status: "queued", message: "Reply saved. It will send when you're back online." };
  }

  kickOutbox();
  const result = await waitForOutboxEntry(id, CONFIRM_WINDOW_MS);

  if (result.status === "sent") {
    /* The reply is the user's answer to this conversation's alerts. */
    await dismissDeviceNotification(conversationId);
    return { status: "done", message: "Reply sent." };
  }
  if (result.status === "refused") {
    return { status: "failed", message: refusedReplyMessage(result.error) };
  }
  return { status: "queued", message: "Reply saved. It will send when the connection is steady." };
}

/**
 * Resolves when the outbox has finished with one entry: sent, refused, or still
 * waiting. "Sent" is reported only when the entry has left the queue without a
 * refusal, so the UI never claims delivery it has not seen.
 */
function waitForOutboxEntry(
  id: string,
  timeoutMs: number
): Promise<{ status: "sent" } | { status: "refused"; error: string } | { status: "pending" }> {
  return new Promise((resolve) => {
    let unsubscribe: () => void = () => {};
    let timer: ReturnType<typeof setTimeout> | null = null;
    let nudge: ReturnType<typeof setInterval> | null = null;
    const finish = (result: { status: "sent" } | { status: "refused"; error: string } | { status: "pending" }) => {
      if (timer) clearTimeout(timer);
      if (nudge) clearInterval(nudge);
      unsubscribe();
      resolve(result);
    };
    const check = () => {
      if (isQueued(id)) return;
      const error = getLastOutboxError();
      finish(error ? { status: "refused", error } : { status: "sent" });
    };
    timer = setTimeout(() => finish({ status: "pending" }), timeoutMs);
    /* A flush already in progress works from a snapshot taken before this entry
       existed, so it would never reach it. Nudge the queue while the entry is
       still waiting; a nudge during a flush is a no-op. */
    nudge = setInterval(() => {
      if (isQueued(id) && isOnline()) kickOutbox();
    }, 3_000);
    unsubscribe = subscribeOutbox(check);
    check();
  });
}

/**
 * Marks the conversation's unread messages read, then the alert itself.
 *
 * This is the same write the thread makes when it is opened, so the other person
 * sees the same ticks whichever way the user read it. It is idempotent: a second
 * tap finds nothing unread and changes nothing.
 */
async function markConversationRead(
  conversationId: string,
  userId: string,
  notificationId: string | undefined,
  readColumn: ReadColumn
): Promise<NotificationActionOutcome> {
  const { data: unread, error: unreadError } = await supabase
    .from("direct_messages")
    .select("id")
    .eq("conversation_id", conversationId)
    .neq("sender_id", userId)
    .is("read_at", null)
    .limit(1000);
  if (unreadError) throw unreadError;

  const ids = (unread ?? []).map((row) => (row as { id: string }).id);
  if (ids.length > 0) {
    const now = new Date().toISOString();
    const { error: readError } = await supabase
      .from("direct_messages")
      .update({ read_at: now, delivered_at: now })
      .in("id", ids)
      .eq("conversation_id", conversationId)
      .neq("sender_id", userId);
    if (readError) throw readError;
  }

  /* The thread stamps the conversation's own read time as it reads; the inbox
     row shows that stamp, so the notification path writes the same one. */
  const { error: stampError } = await supabase
    .from("conversations")
    .update({ [readColumn]: new Date().toISOString() })
    .eq("id", conversationId);
  if (stampError) console.warn("[notifications] conversation read stamp failed:", stampError.message);

  if (isRouteId(notificationId)) await markOwnedNotificationRead(notificationId, userId);
  await dismissDeviceNotification(conversationId);
  return { status: "done", message: "Marked as read." };
}

async function muteConversation(conversationId: string, userId: string): Promise<NotificationActionOutcome> {
  const { error } = await supabase.from("muted_conversations").upsert(
    {
      user_id: userId,
      conversation_id: conversationId,
      muted_until: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString(),
    },
    { onConflict: "user_id,conversation_id" }
  );
  if (error) return { status: "failed", message: "Couldn't mute this chat. Update the app or try again." };
  /* Muting the chat also retires its alert. Leaving the row up was the one
     button in the set that reported success while the thing it acted on was
     still on the lock screen — and a muted chat must not keep announcing
     itself. The write succeeded, so this cannot turn a failure into a success:
     dismissal is best-effort exactly like every other device-local step. */
  await dismissDeviceNotification(conversationId);
  return { status: "done", message: "Chat muted for 8 hours." };
}
