import { AppRegistry, Platform } from "react-native";
import { isRouteId } from "./notificationActionCore";

/* ENTRY-GRAPH SAFETY: this module is imported from index.js before the
   router. It must evaluate NOTHING heavy at import time — the session /
   sender / dms / supabase graph is lazy-required inside the task body, so
   a throw there can never kill router or headless-task registration. */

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
  const { readStoredSession } = require("./sessionRestore") as typeof import("./sessionRestore");
  const { setLocalAccount, localAccount } = require("./localFirst/account") as typeof import("./localFirst/account");
  const { sendQueuedEntry } = require("./localFirst/sender") as typeof import("./localFirst/sender");
  const { authRequest, supabase } = require("./supabase") as typeof import("./supabase");
  const { replyFromNotification } = require("./messageNotificationActions") as typeof import("./messageNotificationActions");
  const { loadOutbox, registerOutboxSender, setOutboxAccount } = require("./outbox") as typeof import("./outbox");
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
  const { scheduleNotificationAsync } = require("./safeNotifications") as typeof import("./safeNotifications");
  await scheduleNotificationAsync({ content: { title: "Whisper reply", body,
    data: { conversationId, type: "message", route: `/chat/${conversationId}` } }, trigger: null }).catch(() => {});
}
try {
  if (Platform.OS === "android") {
    AppRegistry.registerHeadlessTask("WhisperNotificationReply", () => sendBackgroundNotificationReply);
  }
} catch { /* headless reply unavailable; foreground path unaffected */ }
