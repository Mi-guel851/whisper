/**
 * THE INCOMING-CALL CHANNEL AND ROUTE — the pure half.
 *
 * Two things live here and nowhere else, because three different languages have
 * to agree on them:
 *
 *   1. the channel a RINGING call is delivered on, and
 *   2. the rule that decides whether a push is a ringing call at all.
 *
 * The Kotlin (`plugins/withWhisperIncomingCall.js`) writes the same constants,
 * and `tests/incoming-call.test.mjs` reads both and fails if they drift.
 *
 * WHY A CHANNEL OF ITS OWN
 *
 * The "Calls" sound category is a *user choice* for missed and cancelled
 * calls — an ordinary notification sound. An incoming call is not an ordinary
 * notification: it must ring with the phone's own default ringtone, at
 * ringtone volume, obeying silent mode and Do Not Disturb. If a ringing call
 * shared the `calls_*_v3` sound channel, choosing "Snap" for calls would silently
 * replace the ringtone — which is exactly what must never happen.
 *
 * So ringing calls get `whisper_incoming_calls_v2`, whose sound is the SYSTEM
 * ringtone URI (resolved on the phone, never a bundled file), and the Kotlin
 * patch routes every `type == "call"` push to it regardless of the sound
 * preference. Missed calls keep the ordinary channel.
 *
 * WHY A SENTINEL INSTEAD OF A FILE
 *
 * expo-notifications resolves a channel `sound` by looking for an APK resource
 * with that name. A phone's default ringtone is not an APK resource; it is a
 * `content://settings/system/ringtone` URI whose value differs per device and
 * can change at any time. `default_ringtone` is the sentinel the patched
 * channel manager turns into `Settings.System.DEFAULT_RINGTONE_URI` at the
 * moment the channel is created or updated — so the phone decides, not us.
 */

/** The channel every ringing call is delivered on. */
export const RINGING_CHANNEL_ID = "whisper_incoming_calls_v2";

/** The sentinel the patched channel manager resolves to the system ringtone. */
export const DEFAULT_RINGTONE_SENTINEL = "default_ringtone";

/** The category id the server stamps on a ringing call (`whisper-call`). */
export const RINGING_CALL_CATEGORY_ID = "whisper-call";

/** The server's `route` for a ringing call push. */
export const RINGING_CALL_ROUTE = "call";

/** Native unanswered calls ring for at most 30 seconds. The server retains
 * its separate 60-second stale-call sweep as a backstop if a process dies. */
export const RING_WINDOW_MS = 30_000;

/** Remaining local ring time, bounded even when a device clock is behind. */
export function remainingRingMs(startedAt: number, now: number = Date.now()): number {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return 0;
  return Math.max(0, Math.min(RING_WINDOW_MS, RING_WINDOW_MS - (now - startedAt)));
}

/** A call push's `data` bundle, as far as this module cares. */
export type CallPushData = {
  route?: string;
  type?: string;
  action?: string;
  channelId?: string;
  notification_type?: string;
  categoryId?: string;
  categoryIdentifier?: string;
};

/**
 * True for a push that INVITES the user to answer.
 *
 * The server sends two shapes on the call path:
 *   - the invitation: `type: "call"`, no `action`;
 *   - the cancellation: `type: "call_cancel"` with `action: "cancel"`, which
 *     the FCM delegate consumes as a control packet and never presents.
 *
 * A missed call is a third, different thing: `type: "missed_call"`, which is an
 * ordinary notification with the user's chosen call sound. It must not be
 * routed to the ringing channel, because nothing is ringing.
 */
export function isRingingCallPush(data: CallPushData | null | undefined, requestedChannel?: string): boolean {
  if (!data) return false;
  const kinds = [data.type, data.notification_type, data.route];
  const categories = [data.categoryId, data.categoryIdentifier];
  if (kinds.some(kind => kind === "missed_call" || kind === "call_cancel" || kind === "message_read") || categories.includes("whisper-missed-call")) return false;
  if (data.action && data.action !== "ring") return false;
  const channel = data.channelId ?? requestedChannel;
  return kinds.some(kind => kind === "call" || kind === "incoming_call" || kind === "incoming-call") ||
    categories.includes(RINGING_CALL_CATEGORY_ID) || channel === RINGING_CHANNEL_ID || channel === "whisper_incoming_calls_v3";
}

/**
 * The channel input for the ringing channel. Kept as data so the values can be
 * asserted without importing react-native:
 *
 *   - `MAX` importance is what lets the notification interrupt (heads-up) and
 *     what a full-screen intent requires;
 *   - the sound is the sentinel, never a bundled file;
 *   - `NOTIFICATION_RINGTONE` is the audio usage Android reserves for a
 *     ringing phone, so the volume keys that apply are the ringtone ones;
 *   - `bypassDnd` is a REQUEST: Android applies it only when the user has
 *     granted Do Not Disturb access, which is why the app never claims a
 *     silent phone will ring.
 */
export function ringingChannelInput() {
  return {
    name: "Incoming calls",
    description: "Rings with your phone's default ringtone.",
    importance: "MAX" as const,
    sound: DEFAULT_RINGTONE_SENTINEL,
    vibrationPattern: [0, 1000, 1000],
    enableVibrate: true,
    enableLights: false,
    showBadge: false,
    /** The caller's permitted display name, never message content. */
    lockscreenVisibility: "PUBLIC" as const,
    bypassDnd: true,
    audioUsage: "NOTIFICATION_RINGTONE" as const,
    audioContentType: "SONIFICATION" as const,
  };
}

/**
 * The identifier the ringing notification is posted under, which is also what
 * has to be dismissed when the call stops ringing.
 *
 * Expo uses the push's `tag` as the notification identifier, and the server
 * sets `tag = call_id` for a ringing call (see `notify-on-notification`). The
 * call id is therefore the only honest dismiss key: a conversation id would
 * dismiss a message alert for the same chat.
 */
export function ringingNotificationIdentifier(callId: string | null | undefined): string | null {
  if (typeof callId !== "string") return null;
  const trimmed = callId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Terminal call states — the ones after which a ring must not survive. The
 * engine's own status set is narrower (`idle` is what a terminal transition
 * lands on), so the notification is dismissed on the transition, not on a
 * status it can never be observed in.
 */
export function isTerminalCallStatus(status: string | null | undefined): boolean {
  return (
    status === "idle" ||
    status === "ended" ||
    status === "declined" ||
    status === "cancelled" ||
    status === "canceled" ||
    status === "missed" ||
    status === "failed" ||
    status === "busy"
  );
}

/** A legacy/general alert sharing the ID must be replaced on the call channel. */
export function isPresentedRingingNotification(row: {
  request: { identifier: string; content?: {categoryIdentifier?: string | null}; trigger?: unknown };
}, identifier: string): boolean {
  if (row.request.identifier !== identifier || row.request.content?.categoryIdentifier !== RINGING_CALL_CATEGORY_ID) return false;
  const trigger = row.request.trigger as {channelId?: unknown} | null | undefined;
  return trigger?.channelId === RINGING_CHANNEL_ID || trigger?.channelId === "whisper_incoming_calls_v3";
}
