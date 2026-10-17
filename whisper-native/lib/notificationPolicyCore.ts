/**
 * The notification policy as pure rules.
 *
 * Nothing in this file touches storage, the network or React Native, so the
 * privacy decisions it makes are tested directly (tests/notification-policy.test.mjs).
 * The native side repeats these rules in Kotlin (plugins/withWhisperNotifications.js,
 * WHISPER_POLICY_KOTLIN), and that test pins every constant the two sides share.
 *
 * WHY THE DEFAULT IS "SENDER ONLY"
 *
 * Whisper is an anonymous messaging app. A lock screen that shows the words of a
 * private message is a leak the user did not ask for, so the default shows who
 * wrote and never what they wrote. The user can widen it, or narrow it to
 * "Hidden", in Settings → Notifications.
 */

/** The file the native notification path reads. Written to `documentDirectory`. */
export const POLICY_FILE_NAME = "whisper-notification-policy.json";
/** 2 added the bubbles flag. The Kotlin reads it defensively, so both versions load. */
export const POLICY_VERSION = 2;

/** What a message notification may show on the lock screen and in the shade. */
export const PREVIEW_MODES = ["full", "sender", "hidden"] as const;
export type PreviewMode = (typeof PREVIEW_MODES)[number];

/**
 * Product default for a device that has never stored a choice: Full previews
 * (sender and message text). An explicit choice always wins over this.
 */
export const DEFAULT_PREVIEW_MODE: PreviewMode = "full";

/**
 * What an unknown, malformed or unreadable value resolves to. Never "full":
 * a value we cannot read must not widen what is shown.
 */
export const SAFE_FALLBACK_PREVIEW_MODE: PreviewMode = "sender";

/** Shown in place of message content. Matches PLACEHOLDER_TEXT in the Kotlin policy. */
export const PLACEHOLDER_TEXT = "New message";

/** Shown in place of a sender's name when the name must stay hidden. Matches HIDDEN_TITLE. */
export const HIDDEN_TITLE = "Whisper";

export const PREVIEW_COPY: Record<PreviewMode, { label: string; detail: string }> = {
  full: {
    label: "Full preview",
    detail: "Shows who wrote and the message itself. Anyone who can see the screen can read it.",
  },
  sender: {
    label: "Sender only",
    detail: "Shows who wrote, never what they wrote. Recommended.",
  },
  hidden: {
    label: "Hidden",
    detail: "Shows only that Whisper has something for you. No name, no words, no photo.",
  },
};

export function isPreviewMode(value: unknown): value is PreviewMode {
  return typeof value === "string" && (PREVIEW_MODES as readonly string[]).includes(value);
}

/** Anything that is not a known mode becomes the privacy default, never "full". */
export function parsePreviewMode(value: unknown): PreviewMode {
  return isPreviewMode(value) ? value : SAFE_FALLBACK_PREVIEW_MODE;
}

function clean(value: string | null | undefined): string | null {
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * The title and text a message notification may show, for a given mode.
 *
 * This mirrors `applyContent` in the native policy. Both must agree: the test
 * suite calls this function for every mode, and the Kotlin is pinned to the same
 * placeholder strings.
 */
export function messageNotificationContent(
  mode: PreviewMode,
  input: { senderName?: string | null; body?: string | null }
): { title: string; text: string } {
  if (mode === "hidden") return { title: HIDDEN_TITLE, text: PLACEHOLDER_TEXT };
  const sender = clean(input.senderName) ?? HIDDEN_TITLE;
  if (mode === "sender") return { title: sender, text: PLACEHOLDER_TEXT };
  return { title: sender, text: clean(input.body) ?? PLACEHOLDER_TEXT };
}

/* ---------------------------------------------------------------------------
 * Bubbles
 * ------------------------------------------------------------------------- */

/**
 * Whether Whisper may offer a conversation as an Android bubble.
 *
 * Off by default, and off for anything that is not an explicit true: a bubble is
 * a window that floats over whatever the user is doing, and starting one because
 * a settings file was unreadable is not a decision this app gets to make. The
 * system's own per-app bubble permission decides on top of this — Whisper asking
 * is necessary, never sufficient.
 */
export function parseBubbles(value: unknown): boolean {
  return value === true || value === "true";
}

export const BUBBLES_COPY = {
  label: "Chat bubbles",
  detail:
    "Offers each chat as an Android bubble when a message arrives. Android decides whether one is shown: bubbles must also be allowed for Whisper in your phone's notification settings.",
} as const;

/** The exact JSON the native side reads. Carries no identifiers and no content. */
export function policyFileContents(state: {
  previewMode: PreviewMode;
  signedIn: boolean;
  bubbles?: boolean;
}): string {
  return JSON.stringify({
    version: POLICY_VERSION,
    previewMode: state.previewMode,
    signedIn: state.signedIn === true,
    bubbles: state.bubbles === true,
  });
}
