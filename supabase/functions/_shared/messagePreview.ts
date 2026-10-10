/**
 * What a message push may say, decided per receiving device.
 *
 * The rule lives here, once, and is used by every sender that can notify about a
 * chat message (notify-new-direct-message and notify-on-notification). Modes:
 *
 *   full    sender name and message text. The product default for a device that
 *           has never chosen. A deliberate, user-visible choice.
 *   sender  sender name, generic body. Never includes message text.
 *   hidden  generic title and body, no sender name, no face.
 *
 * A device with no stored row, an unreadable row, or an unknown value resolves to
 * "sender", never "full". A failed lookup cannot widen what is shown.
 *
 * Pure: no imports, no I/O. Safe to unit-test from Node.
 */

export const PREVIEW_MODES = ["full", "sender", "hidden"] as const;
export type PreviewMode = (typeof PREVIEW_MODES)[number];

/** Shown in place of message text. Matches PLACEHOLDER_TEXT in the app. */
export const GENERIC_MESSAGE_BODY = "New message";

/** Shown in place of a sender's handle when the handle must stay hidden. Matches HIDDEN_TITLE in the app. */
export const HIDDEN_TITLE = "Whisper";

/**
 * Anything that is not exactly one of the three modes becomes "sender". A
 * missing, null, misspelt or future value must never fall through to "full".
 */
export function parsePreviewMode(value: unknown): PreviewMode {
  return typeof value === "string" && (PREVIEW_MODES as readonly string[]).includes(value)
    ? (value as PreviewMode)
    : "sender";
}

export type MessageAlert = {
  title: string;
  body: string;
  /** Sender face, or null when the mode withholds it. */
  image: string | null;
};

/**
 * The title, body and face a message push may carry for a device in `mode`.
 *
 * `messageText` is the real text. It is read only for "full" and is otherwise
 * discarded, so it never reaches a payload, a log line, or a generic error.
 */
export function messageAlertFor(
  mode: unknown,
  input: { senderName: string; messageText: string; senderAvatar: string | null },
): MessageAlert {
  const resolved = parsePreviewMode(mode);
  if (resolved === "full") {
    return {
      title: input.senderName,
      body: input.messageText,
      image: input.senderAvatar,
    };
  }
  if (resolved === "sender") {
    return {
      title: input.senderName,
      body: GENERIC_MESSAGE_BODY,
      image: input.senderAvatar,
    };
  }
  return { title: HIDDEN_TITLE, body: GENERIC_MESSAGE_BODY, image: null };
}

/**
 * Reads each token's preview mode for one account. Any read error, including a
 * deployment where the column has not been migrated yet, yields an empty map.
 * Every token then resolves to "sender", which is the safe default.
 *
 * `client` is the service-role Supabase client. It is typed loosely so this
 * module stays free of Deno imports.
 */
export async function previewModesByToken(
  client: { from: (table: string) => any },
  userId: string,
): Promise<Map<string, PreviewMode>> {
  const modes = new Map<string, PreviewMode>();
  try {
    const { data, error } = await client
      .from("device_tokens")
      .select("fcm_token, message_preview")
      .eq("user_id", userId);
    if (error) {
      console.warn("[push] preview modes unavailable; using the generic payload");
      return modes;
    }
    for (const row of (data ?? []) as Array<{ fcm_token: string; message_preview?: unknown }>) {
      modes.set(String(row.fcm_token), parsePreviewMode(row.message_preview));
    }
  } catch {
    console.warn("[push] preview modes unavailable; using the generic payload");
  }
  return modes;
}
