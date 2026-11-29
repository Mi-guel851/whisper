import { readStoredSession } from "./sessionRestore";
import { setLocalAccount,localAccount } from "./localFirst/account";
import { sendQueuedEntry } from "./localFirst/sender";
import { AppRegistry, Platform } from "react-native";
import { authRequest, supabase } from "./supabase";
import { sendMessage } from "./dms";
import { replyFromNotification } from "./messageNotificationActions";
import { loadOutbox, registerOutboxSender, setOutboxAccount } from "./outbox";
import { isRouteId } from "./notificationActionCore";
import { scheduleNotificationAsync } from "./safeNotifications";

type ReplyTask = {
  replyId: string;
  response: {
    actionIdentifier?: string;
    userText?: string;
    notification?: { request?: { identifier?: string; content?: { data?: Record<string, unknown> } } };
  };
};

/** Runs without mounting a screen; the normal sender still enforces block/RLS rules. */
export async function sendBackgroundNotificationReply(task: ReplyTask): Promise<void> {
  if (task.response?.actionIdentifier !== "whisper-message-reply" || !/^[0-9a-f-]{36}$/i.test(task.replyId)) return;
  const request = task.response.notification?.request;
  const data = request?.content?.data ?? {};
  const conversationId = String(data.conversationId ?? data.conversation_id ?? request?.identifier ?? "").replace(/^dm-/, "");
  if (!isRouteId(conversationId)) return;
  let auth;
  const stored=await readStoredSession();
  try { ({ data: auth } = await authRequest("notificationReply.getSession", () => supabase.auth.getSession())); }
  catch {
    auth={session:stored};
  }
  const userId = auth.session?.user.id ?? stored?.user.id;
  if (!userId) {
    await reportReplyStatus(conversationId, "Sign in to Whisper to send your reply.");
    return;
  }
  setLocalAccount(userId);
  if(localAccount()!==userId)return;
  setOutboxAccount(userId);
  await loadOutbox();
  const unregister = registerOutboxSender(async entry => {
    const result=await sendQueuedEntry(entry);
    return result.ok ? { ok: true, messageId: result.message.id } : { ok: false, error: result.error, retryable: result.retryable };
  }, {allowBackground:true});
  try {
    // Persist before any network ownership query; sendMessage still uses the
    // signed-in JWT and database RLS. Offline text is never discarded.
    const outcome = await replyFromNotification(conversationId, userId, task.response.userText, `shade-${task.replyId}`);
    if (outcome.status !== "done") await reportReplyStatus(conversationId, outcome.message);
  } finally { unregister(); }
}
async function reportReplyStatus(conversationId: string, body: string) {
  await scheduleNotificationAsync({ content: { title: "Whisper reply", body,
    data: { conversationId, type: "message", route: `/chat/${conversationId}` } }, trigger: null }).catch(() => {});
}
if (Platform.OS === "android") {
  AppRegistry.registerHeadlessTask("WhisperNotificationReply", () => sendBackgroundNotificationReply);
}
