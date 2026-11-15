import { isInternalDiagnostic } from "../../shared/displayErrors";
/**
 * THE GATE BETWEEN AN ERROR AND A PERSON.
 *
 * Every surface that shows a failure — toasts, inline error text, alert
 * dialogs — funnels through here instead of printing `error.message`. The rule
 * is the web app's (`lib/safeErrorMessage.ts`), and it is a DENYLIST OF TOOLING
 * plus a small ALLOWLIST OF COPY:
 *
 *   • Copy may pass through only when it is written for a person: GoTrue's own
 *     strings and the sentences our RPCs raise. Those are listed, not guessed.
 *   • Everything that carries a SQLSTATE, a `PGRST` prefix, a table, function or
 *     constraint name, an RLS policy, a stack frame, a path, an env var, a
 *     HTTP status line, or a JavaScript runtime message is SERVER DETAIL. It
 *     gets one calm sentence, and it is logged instead (see `reportError`).
 *
 * WHAT WAS WRONG BEFORE
 *
 * The old version ended with `looksReadable ? raw : fallback`, where "readable"
 * meant "short, lowercase, no stack". That test passes almost everything a
 * database says: `duplicate key value violates unique constraint
 * "profiles_username_key"` and `new row violates row-level security policy for
 * table "direct_messages"` are short, lowercase and stack-free — so users were
 * shown constraint names and policy text. A denylist cannot be written by
 * guessing which server strings look tidy; it has to name the shapes instead.
 *
 * WHAT DEVELOPERS SEE
 *
 * `reportError(scope, error, fallback)` returns the safe sentence AND logs the
 * raw text with its scope through `console.warn`, which is what logcat and the
 * crash log keep. Call it wherever a failure is about to be shown; call
 * `safeErrorMessage` when only the sentence is needed. Nothing is lost — it is
 * just no longer in front of the customer.
 */

type AnyError =
  | {
      message?: unknown;
      error_description?: unknown;
      error?: unknown;
      code?: unknown;
      status?: unknown;
    }
  | null
  | undefined;

export const SAFE_GENERIC = "Something went wrong. Please try again.";
export const SAFE_OFFLINE = "You look offline. Check your connection and try again.";
export const SAFE_FEATURE_MISSING = "This isn't available on this server yet. Please update the app.";
export const SAFE_RATE_LIMITED = "You're moving a little fast — give it a second and try again.";

/* -------------------------------------------------------------------------- *
 *  Copy that is written FOR a person                                        *
 * -------------------------------------------------------------------------- */

/**
 * An allowlist, verified case-insensitively. The first block is Supabase Auth
 * (GoTrue writes end-user copy); the second is what our own migrations raise,
 * read out of `supabase/migrations/*.sql` rather than imagined. The day a new
 * server string ships, it lands here as a generic sentence — never as a
 * surprise in a toast.
 */
const USER_SAFE_PATTERNS: RegExp[] = [
  /* Auth. */
  /^invalid login credentials$/i,
  /^invalid_credentials$/i,
  /^email not confirmed$/i,
  /^email already registered$/i,
  /^user already registered$/i,
  /^password should be at least \d+ characters$/i,
  /^password .* does not meet/i,
  /^unable to validate email address/i,
  /^signup is disabled$/i,
  /^signups not allowed/i,
  /^otp is invalid/i,
  /^email link expired$/i,
  /^email not authorized/i,
  /^session (expired|not found)$/i,
  /^token (expired|has expired)$/i,
  /^the user denied the request/i,
  /^invalid (email|password|grant|refresh token)$/i,
  /* Bans — the trigger raises this exact sentence, and a banned person must be
     told in words they can act on. */
  /^your account has been restricted/i,
  /* Coins and unlocks: the sentences `unlock_chat_with_coins`,
     `unlock_hint_with_coins` and the transfer RPCs raise. */
  /^you need \d+ coins to/i,
  /^not enough coins/i,
  /^insufficient (coins|balance)/i,
  /^enter a coin amount greater than zero\.?$/i,
  /^enter a username\.?$/i,
  /* Conversations, messages, calls, friendships. */
  /^conversation not found$/i,
  /^message not found$/i,
  /^call not found$/i,
  /^friend request not found$/i,
  /^friendship not found$/i,
  /^already (friends|connected)$/i,
  /^cannot (add yourself|connect with (this user|yourself)|open a thread with yourself|send request|start a call)\.?$/i,
  /^a (whisper needs some words|pending request already exists)$/i,
  /^calls are only available between accepted friends\.?$/i,
  /^only (official whisper creators can publish official posts|the author can edit a whisper)/i,
  /^your post was removed because it violates whisper/i,
  /^consent to the privacy policy and terms is required/i,
  /^this conversation is blocked\.?$/i,
  /* Session/identity. */
  /^not (authenticated|signed in|authorized)$/i,
  /^invalid session$/i,
  /^server not configured$/i,
];

/* -------------------------------------------------------------------------- *
 *  What never passes through                                                *
 * -------------------------------------------------------------------------- */

/** Browser/WebView/native fetch failures — network reality, not app fault. */
const NETWORK_PATTERN =
  /failed to fetch|network request failed|network error|networkerror|load failed|the internet connection appears to be offline|err_(internet_disconnected|network)|socket (closed|hang up)|connection (reset|refused|closed)|timeout|timed out/i;

/** "The feature isn't deployed" — our release state, not something to read. */
const FEATURE_MISSING_PATTERN =
  /^pgrst\d+:|^42883\b|^42p01\b|could not find the (function|relation|table|column)|does not exist|schema cache|unknown column/i;

/**
 * Authorization and data internals. A person can do nothing with these strings,
 * and reading them is how an attacker maps the schema.
 */
const INTERNAL_PATTERN =
  /^pgrst\d+:|^[0-9a-z]{5}\b(?! )|row-level security|permission denied|new row violates|violates (unique|check|foreign|not-null) constraint|duplicate key|constraint "|relation "|column "|syntax error at or near|invalid input syntax|too many (connections|requests)|deadlock|canceling statement|server-side only|lockdown did not take|is_admin cannot|author_role cannot|fcm token required|invalid client kind|invalid preview mode|unknown notification (category|sound)/i;

/** JavaScript runtime and framework noise: never user copy, always a bug. */
const CODE_PATTERN =
  /^(error|typeerror|referenceerror|syntaxerror|rangeerror|invariant violation|unhandled promise rejection)\b|cannot read propert|undefined is not|is not a function|null is not an object|object is not extensible|reading '|expo-|react-native|node_modules|at [a-z0-9_.$]+ \(/i;

/** Shapes that only ever come from tooling: paths, env vars, JSON, HTTP. */
const TOOLING_PATTERN =
  /(?:\/home\/|\/Users\/|file:\/\/|https?:\/\/\S*\/api\/)|EXPO_PUBLIC_|SUPABASE_[A-Z_]+|<(!doctype|html)|^\s*[{[]|"error"\s*:|\bhttp \d{3}\b|\b5\d\d internal server error|cloudinary|jwt|bearer |apikey|stack trace|\bat [a-z0-9_.$]+/i;

/** A message with a line break is a report, not a sentence. */
const MULTILINE_PATTERN = /[\r\n]/;

/** Sentences are short. Anything longer is a dump. */
const MAX_USER_COPY = 140;

/** Text we consider legible prose: starts with a capital, no code punctuation. */
const LEGIBLE_PROSE = /^[A-Z"'][^_`{}[\]<>|]*$/;

function toParts(error: unknown): { message: string; code: string | undefined } {
  if (error == null) return { message: "", code: undefined };

  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return { message: error.message, code: typeof code === "string" ? code : undefined };
  }

  if (typeof error === "string") return { message: error, code: undefined };

  if (typeof error === "number" || typeof error === "boolean") {
    return { message: String(error), code: undefined };
  }

  if (typeof error === "object") {
    const e = error as { message?: unknown; code?: unknown; error_description?: unknown; error?: unknown };
    const code = typeof e.code === "string" ? e.code : typeof e.code === "number" ? String(e.code) : undefined;
    /* OAuth-style payloads `{ error, error_description }` are not Errors, and
       the description is the half written for a person. */
    const message =
      typeof e.message === "string"
        ? e.message
        : typeof e.error_description === "string"
          ? e.error_description
          : typeof e.error === "string"
            ? e.error
            : "";
    return { message, code };
  }

  return { message: "", code: undefined };
}

/** Was this written for a person? Verified against the allowlist, never guessed. */
function isUserSafeCopy(raw: string): boolean {
  const text = raw.trim();
  if (!text) return false;
  return USER_SAFE_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * The sentence a person may read.
 *
 * `fallback` is the caller's own copy for a failure it understands ("Couldn't
 * save that setting."), used for anything the gate refuses — so the common case
 * still reads like the app talking, not like a machine shrugging.
 */
export function safeErrorMessage(error: unknown, fallback: string = SAFE_GENERIC): string {
  const { message, code } = toParts(error);
  const raw = message.trim();
  if (!raw) return fallback;

  /* Network and release-state failures have their own sentences: they are the
     two cases a person can actually act on. */
  if (NETWORK_PATTERN.test(raw)) return SAFE_OFFLINE;
  if (code === "429" || /too many requests|rate limit/i.test(raw)) return SAFE_RATE_LIMITED;

  if (FEATURE_MISSING_PATTERN.test(raw)) return SAFE_FEATURE_MISSING;
  if (isInternalDiagnostic(raw)) return fallback;

  /* User copy — and only user copy — passes through. */
  if (isUserSafeCopy(raw)) return raw;

  if (FEATURE_MISSING_PATTERN.test(raw)) return SAFE_FEATURE_MISSING;
  if (INTERNAL_PATTERN.test(raw) || code === "42501" || code === "42883" || code === "PGRST202") {
    return fallback === SAFE_GENERIC ? SAFE_GENERIC : fallback;
  }
  if (CODE_PATTERN.test(raw) || TOOLING_PATTERN.test(raw)) return fallback;
  if (MULTILINE_PATTERN.test(raw)) return fallback;
  if (raw.length > MAX_USER_COPY) return fallback;

  /* A short, capitalised sentence with no code punctuation in it — the shape of
     an app-authored message that arrived as a plain string (a thrown
     `new Error("Enter a username.")`). Still verified: it must read like prose. */
  if (LEGIBLE_PROSE.test(raw)) return raw;

  return fallback;
}

/**
 * The raw text, for a log line. Never for a screen.
 *
 * Exists so a caller can keep the detail WITNESSED by the operator while the
 * person gets the sentence — which is the whole point of the gate.
 */
export function rawErrorText(error: unknown): string {
  const { message, code } = toParts(error);
  const text = message.trim();
  if (text && code) return `[${code}] ${text}`;
  if (text) return text;
  if (code) return `[${code}]`;
  if (error == null) return "";
  try {
    return JSON.stringify(error)?.slice(0, 500) ?? "";
  } catch {
    return String(error);
  }
}

/**
 * The sentence for the person, the text for the log.
 *
 * Use this at every call site that is about to show something: the toast says
 * "Couldn't save that setting." and logcat says which policy refused it.
 */
export function reportError(scope: string, error: unknown, fallback: string = SAFE_GENERIC): string {
  const safe = safeErrorMessage(error, fallback);
  const raw = rawErrorText(error);
  /* Through `console.warn` on purpose: it is what logcat, the crash log and the
     in-app crash screen keep, and it is quiet enough for a handled failure. */
  if (raw && raw !== safe) console.warn(`[${scope}] ${raw}`);
  return safe;
}

/**
 * Whether an error means "this column/function isn't in the schema yet" as
 * opposed to "the request failed" — the distinction that decides whether a
 * query path is downgraded permanently instead of retried on every render.
 */
export function isMissingSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === "42883" || error.code === "42703" || error.code === "PGRST202" || error.code === "PGRST204") {
    return true;
  }
  return /does not exist|could not find the function|could not find the .* column|schema cache/i.test(
    error.message ?? ""
  );
}

/** Whether a thrown value is our own "nobody could tell us" transport failure. */
export function isTransportFailure(error: unknown): boolean {
  const { message } = toParts(error);
  return NETWORK_PATTERN.test(message);
}

/* -------------------------------------------------------------------------- *
 *  Who may see the detail                                                    *
 * -------------------------------------------------------------------------- */

/**
 * The operator accounts. These are the two people who have to READ crash
 * frames and server text while debugging; every other account — including the
 * one holding the phone when something breaks — gets the sentence.
 *
 * Deliberately a display decision and not a boundary: it decides whether the
 * crash card offers its frames and its "copy the report" button. Nothing about
 * a request depends on it, and the address comes from the session the app
 * already holds. The web app keeps the same split in `components/AdminDebugGate.tsx`
 * plus the server-side allowlist in `lib/errorTextFor.ts`; native has no server
 * surface of its own, so this is the whole of it.
 */
const DEVELOPER_EMAILS = ["mfonisobassey851@gmail.com", "basseyaniekeme43@gmail.com"];

let developerMode = false;

/** Set from the session's email once per launch (see `app/_layout.tsx`). */
export function setDeveloperMode(enabled: boolean): void {
  developerMode = enabled;
}

export function developerModeEnabled(): boolean {
  return developerMode;
}

/** Is this signed-in email one of the operator accounts? */
export function isDeveloperEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return DEVELOPER_EMAILS.includes(normalized);
}
