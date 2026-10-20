import { callBackRestriction } from "./calls/callFormat";
import { callSession } from "./calls/callSession";
import { isOnline, isTransportError } from "./net";
import { dismissDeviceNotification } from "./push";
import { supabase } from "./supabase";
import {
  GONE_CONVERSATION_MESSAGE,
  OFFLINE_MESSAGE,
  isRouteId,
  type NotificationActionOutcome,
} from "./notificationActionCore";

/**
 * THE ONE THING "CALL BACK" DOES.
 *
 * A missed-call alert can offer to call the person back, and that button has to
 * be as careful as every other one in the shade:
 *
 *   - the conversation id in the payload is a POINTER, never permission. It is
 *     read back through the signed-in user's own session, and the person called
 *     is the conversation's other participant as the DATABASE records it — not
 *     an id the payload suggested. A forged id can therefore only ever reach a
 *     conversation the caller is already in;
 *   - if the conversation is gone (deleted, blocked, unfriended), the button
 *     reports that instead of dialling;
 *   - if a call is already up, it says so instead of tearing the live call down
 *     (`startCall` refuses while a call is active, and the user would otherwise
 *     see nothing at all);
 *   - the session's identity is awaited briefly, because a tap that launches the
 *     app cold can arrive before the call engine has been told who is signed in.
 *     Silence there is the one outcome a notification action must never have.
 *
 * THE SEVEN-DAY RULE IS ASKED FIRST. It is enforced by start_call_log (WH100)
 * no matter what this file does, but a shade button that dials into a refusal
 * and then shows a toast is a worse answer than one that says, immediately and
 * specifically, how many mutual days are still missing. A gate that cannot be
 * read (RPC missing, offline) is not a refusal: the call is attempted and the
 * server still decides.
 */

/** How long a cold-start tap waits for the call engine to learn who is signed in. */
const IDENTITY_WAIT_MS = 4000;
const IDENTITY_POLL_MS = 250;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The other participant of a conversation the caller is in, or null when the
 * conversation does not exist or does not belong to them. The participant list
 * is the authorization: a conversation that is not theirs names no peer.
 */
export async function ownedConversationPeer(
  conversationId: string,
  userId: string
): Promise<string | null> {
  const { data, error } = await supabase
    .from("conversations")
    .select("user_a,user_b")
    .eq("id", conversationId)
    .maybeSingle();
  if (error) throw error;
  const row = data as { user_a?: string; user_b?: string } | null;
  if (!row) return null;
  if (row.user_a === userId) return row.user_b ?? null;
  if (row.user_b === userId) return row.user_a ?? null;
  return null;
}

export async function handleMissedCallAction(input: {
  action: "call_back";
  conversationId?: string;
  notificationId?: string;
  userId: string;
}): Promise<NotificationActionOutcome> {
  const { conversationId, userId } = input;

  if (!isRouteId(userId) || !isRouteId(conversationId)) {
    return { status: "failed", message: GONE_CONVERSATION_MESSAGE };
  }

  try {
    const peerId = await ownedConversationPeer(conversationId, userId);
    if (!peerId) return { status: "failed", message: GONE_CONVERSATION_MESSAGE };

    const gate = await fetchCallGate(conversationId);
    const locked = callBackRestriction(gate);
    if (locked) {
      /* The alert stays in the shade: nothing happened, and the user may still
         want to open the thread from it. */
      return { status: "failed", message: locked };
    }

    const snapshot = callSession.getSnapshot();
    if (snapshot.status !== "idle") {
      return {
        status: "failed",
        message:
          snapshot.conversationId === conversationId
            ? "That call is already up."
            : "You're already on a call. End it to call back.",
      };
    }

    /* The alert belongs to a call that is over: clear it as the call starts, so
       the shade does not keep a row for something the user is now doing. */
    if (isRouteId(input.notificationId) && conversationId) {
      await dismissDeviceNotification(conversationId);
    }

    const ready = await waitForCallIdentity(IDENTITY_WAIT_MS);
    if (!ready) {
      return {
        status: "failed",
        message: "Whisper is still starting. Open the chat to call back.",
      };
    }

    /* Answered by the engine itself: it refuses without WebRTC (and says so),
       refuses while a call is live, and refuses when the server reports busy. */
    await callSession.startCall({ conversationId, peerId });
    return { status: "done", message: "Calling…" };
  } catch (error) {
    if (isTransportError(error) || !isOnline()) {
      return { status: "failed", message: OFFLINE_MESSAGE };
    }
    return { status: "failed", message: "Couldn't place that call. Try again from the chat." };
  }
}

/**
 * The conversation's call eligibility — the same `conversation_call_eligibility`
 * the in-thread lock reads. Null when the answer is not knowable, which is
 * treated as "try the call": the server refuses illegal calls anyway, and an
 * unreachable truth must not silence a button.
 */
async function fetchCallGate(conversationId: string): Promise<{
  eligible: boolean;
  currentRun: number;
  requiredDays: number;
  mutualToday: boolean;
} | null> {
  const { data, error } = await supabase.rpc("conversation_call_eligibility", {
    p_conversation_id: conversationId,
  });
  if (error || !data) return null;
  const row = data as {
    eligible?: boolean;
    current_run?: number;
    required_days?: number;
    mutual_today?: boolean;
  };
  if (typeof row.eligible !== "boolean") return null;
  return {
    eligible: row.eligible,
    currentRun: Math.max(0, Number(row.current_run ?? 0)),
    requiredDays: Math.max(1, Number(row.required_days ?? 7)),
    mutualToday: Boolean(row.mutual_today),
  };
}

/** True once the call engine knows the signed-in user (it needs that to dial). */
async function waitForCallIdentity(timeoutMs: number): Promise<boolean> {
  if (callSession.isReady()) return true;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(IDENTITY_POLL_MS);
    if (callSession.isReady()) return true;
  }
  return false;
}
