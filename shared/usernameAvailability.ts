/**
 * Live username availability — the shared state machine behind every
 * username field on web and native (complete-profile, setup, signup-email,
 * edit-profile).
 *
 * The server stays the source of truth: this module only decides what the
 * field *says* while the user types. A failed/offline check resolves to
 * `unknown`, which never blocks submit — the unique index on
 * `profiles.username` still has the final word, exactly as before.
 *
 * Rules are the existing ones, byte for byte: 3–24 chars, [a-z0-9_.],
 * normalized to lowercase (see the profiles trigger in
 * 202612070001_public_feed_display_names_and_unique_handles.sql).
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 24;
export const USERNAME_DEBOUNCE_MS = 350;
/** How many alternatives a taken name offers. */
export const USERNAME_SUGGESTION_COUNT = 3;
/** Hard cap on candidates probed for suggestions (one batched check). */
export const USERNAME_SUGGESTION_POOL = 12;

/**
 * System/route names that must read as taken even though no profile owns
 * them. Mirrored in supabase/migrations/202612310006_username_availability.sql
 * — keep the two lists identical (tests/username-availability.test.mjs pins
 * them against each other).
 */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  "admin", "administrator", "api", "app", "auth", "banned", "blog",
  "change_password", "chat", "coins", "complete_profile", "creator",
  "dashboard", "discover", "feed", "forgot_password", "friends", "games",
  "help", "help_center", "home", "inbox", "legal", "login", "me",
  "moderator", "notifications", "official", "people", "post", "premium",
  "privacy", "profile", "public_feed", "root", "saved", "settings",
  "setup", "signup", "staff", "support", "system", "terms", "u", "user",
  "users", "verification", "verified", "whisper", "whisper_official",
  "whispers",
]);

export function normalizeUsername(value: string): string {
  return value.trim().toLowerCase();
}

/** The existing validation, with the native form's exact messages. */
export function validateUsernameFormat(value: string): string | null {
  const username = normalizeUsername(value);
  if (!username) return "Pick a username for your Whisper link.";
  if (username.length < USERNAME_MIN) return `Usernames are at least ${USERNAME_MIN} characters.`;
  if (username.length > USERNAME_MAX) return `Keep usernames under ${USERNAME_MAX} characters.`;
  if (!/^[a-z0-9_.]+$/.test(username)) return "Letters, numbers, underscores and dots only.";
  return null;
}

export function isReservedUsername(value: string): boolean {
  return RESERVED_USERNAMES.has(normalizeUsername(value));
}

export type UsernameAvailabilityStatus =
  | "idle" // empty field, nothing to say yet
  | "invalid" // format rules fail; no network check is made
  | "checking" // debounced check in flight (or about to fire)
  | "available"
  | "taken" // owned by someone else, reserved, or tombstoned
  | "unknown"; // check failed/offline — submit stays enabled

export type UsernameAvailability = {
  status: UsernameAvailabilityStatus;
  /** The normalized name this state describes. */
  username: string;
  /** User-facing line for the state, or null when there is nothing to say. */
  message: string | null;
  /** Checked-available alternatives; only populated when taken. */
  suggestions: string[];
};

/**
 * One batched probe: given normalized names, resolve each to true
 * (available), false (taken) or null (couldn't tell). Implementations try
 * the `username_availability` RPC first and fall back to the profiles
 * query until the migration is applied.
 */
export type UsernameBatchCheck = (
  names: string[],
) => Promise<ReadonlyMap<string, boolean | null>>;

const IDLE: UsernameAvailability = { status: "idle", username: "", message: null, suggestions: [] };

function state(
  status: UsernameAvailabilityStatus,
  username: string,
  message: string | null = null,
  suggestions: string[] = [],
): UsernameAvailability {
  return { status, username, message, suggestions };
}

/**
 * Deterministic alternatives for a taken name, best first. Every candidate
 * is format-valid, non-reserved and distinct from the base; the caller
 * probes the pool in ONE batched check and keeps the first few available.
 */
export function usernameSuggestionCandidates(base: string): string[] {
  const clean = normalizeUsername(base).replace(/[^a-z0-9_.]/g, "");
  if (!clean) return [];
  const fit = (candidate: string) => candidate.slice(0, USERNAME_MAX).replace(/[_.]+$/, "");
  const raw = [
    `${clean}1`,
    `${clean}_1`,
    `${clean}2`,
    `the_${clean}`,
    `${clean}.whisper`,
    `${clean}_official`,
    `its_${clean}`,
    `${clean}3`,
    `${clean}_x`,
    `${clean}.me`,
    `real_${clean}`,
    `${clean}42`,
  ];
  const seen = new Set<string>([clean]);
  const out: string[] = [];
  for (const candidate of raw) {
    const fitted = fit(candidate);
    if (seen.has(fitted)) continue;
    if (validateUsernameFormat(fitted) || isReservedUsername(fitted)) continue;
    seen.add(fitted);
    out.push(fitted);
    if (out.length >= USERNAME_SUGGESTION_POOL) break;
  }
  return out;
}

/**
 * Resolve one name (plus suggestions when taken) through the batch check.
 * Reserved names short-circuit without touching the network. Any checker
 * failure is `unknown`, never a thrown error and never "taken".
 */
export async function resolveUsernameAvailability(
  value: string,
  check: UsernameBatchCheck,
  options: { currentUsername?: string | null } = {},
): Promise<UsernameAvailability> {
  const username = normalizeUsername(value);
  if (!username) return IDLE;
  const formatError = validateUsernameFormat(username);
  if (formatError) return state("invalid", username, formatError);
  if (options.currentUsername && normalizeUsername(options.currentUsername) === username) {
    return state("available", username, "This is your current username.");
  }
  if (isReservedUsername(username)) {
    return state("taken", username, "That username is reserved.", await probeSuggestions(username, check));
  }
  let verdict: boolean | null;
  try {
    verdict = (await check([username])).get(username) ?? null;
  } catch {
    verdict = null;
  }
  if (verdict === null) {
    return state("unknown", username, "Couldn't check availability — you can still continue.");
  }
  if (verdict) return state("available", username, `@${username} is available.`);
  return state("taken", username, "That username is already taken.", await probeSuggestions(username, check));
}

async function probeSuggestions(base: string, check: UsernameBatchCheck): Promise<string[]> {
  const pool = usernameSuggestionCandidates(base);
  if (!pool.length) return [];
  try {
    const verdicts = await check(pool);
    return pool.filter((name) => verdicts.get(name) === true).slice(0, USERNAME_SUGGESTION_COUNT);
  } catch {
    return [];
  }
}

/** Submit gating: only a known-taken or invalid name disables the button. */
export function usernameBlocksSubmit(availability: UsernameAvailability): boolean {
  return availability.status === "taken" || availability.status === "invalid";
}

type TimerHandle = ReturnType<typeof setTimeout>;

/**
 * Debounce + race control around resolveUsernameAvailability.
 *
 * - Format/reserved/own-name answers are synchronous (no network, no wait).
 * - A checkable name reports `checking` immediately, then probes after the
 *   debounce; rapid typing supersedes pending work.
 * - A response for a name the field no longer holds is dropped (sequence
 *   token), so a slow "taken" can never land on a newer name.
 */
export class UsernameAvailabilityController {
  private sequence = 0;
  private timer: TimerHandle | null = null;
  private disposed = false;

  private readonly check: UsernameBatchCheck;
  private readonly onChange: (availability: UsernameAvailability) => void;
  private readonly debounceMs: number;

  constructor(
    check: UsernameBatchCheck,
    onChange: (availability: UsernameAvailability) => void,
    debounceMs: number = USERNAME_DEBOUNCE_MS,
  ) {
    this.check = check;
    this.onChange = onChange;
    this.debounceMs = debounceMs;
  }

  setValue(value: string, options: { currentUsername?: string | null; enabled?: boolean } = {}): void {
    if (this.disposed) return;
    const sequence = ++this.sequence;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const username = normalizeUsername(value);
    if (options.enabled === false || !username) {
      this.onChange(IDLE);
      return;
    }
    const formatError = validateUsernameFormat(username);
    if (formatError) {
      this.onChange(state("invalid", username, formatError));
      return;
    }
    if (options.currentUsername && normalizeUsername(options.currentUsername) === username) {
      this.onChange(state("available", username, "This is your current username."));
      return;
    }
    this.onChange(state("checking", username, "Checking availability…"));
    this.timer = setTimeout(() => {
      this.timer = null;
      void resolveUsernameAvailability(username, this.check, options).then((result) => {
        if (this.disposed || sequence !== this.sequence) return;
        this.onChange(result);
      });
    }, this.debounceMs);
  }

  dispose(): void {
    this.disposed = true;
    this.sequence += 1;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }
}
