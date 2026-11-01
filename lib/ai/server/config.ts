/**
 * Whispers AI — every tunable number in one place.
 *
 * These are cost controls first and UX limits second. Raise them deliberately:
 * `MAX_HISTORY_MESSAGES` and `MAX_RESPONSE_TOKENS` are the two that multiply
 * spend fastest, because the history is re-sent on every turn.
 *
 * Anything the browser also needs to know (input maxlength, the trim depth of
 * the history it sends) is mirrored in lib/ai/whispersAi.ts. The server
 * re-checks all of it regardless — the client copy is there so the UI can stop
 * a doomed request before it costs a round trip, not to be trusted.
 *
 * Nothing in this directory may be imported from a client component. It is
 * reached only by app/api/whisper-ai/route.ts, which runs on the server and is
 * the only place `GROQ_API_KEY` is read.
 */

export const LIMITS = {
  /** Longest single question accepted. Rejected before any Groq call. */
  MAX_QUESTION_CHARS: 500,

  /**
   * How many prior turns travel with a question, newest first.
   *
   * 6 is three exchanges — enough for "how do I transfer coins?" → "where's my
   * wallet address?" to resolve, without paying to re-send a whole session.
   */
  MAX_HISTORY_MESSAGES: 6,

  /** Each history entry is clipped to this before being sent. */
  MAX_HISTORY_CHARS: 600,

  /**
   * Upper bound on the model's reply.
   *
   * Includes the model's internal reasoning budget. Low reasoning effort and
   * the separate reply character cap keep short support answers responsive.
   */
  MAX_RESPONSE_TOKENS: 1280,

  /** Hard cap on what we hand back, in case the model ignores the token limit. */
  MAX_REPLY_CHARS: 2000,

  /* --- Per-user rate limiting ------------------------------------------- */

  /** Requests allowed inside the rolling window below. */
  REQUESTS_PER_WINDOW: 12,
  WINDOW_SECONDS: 300,

  /** Daily ceiling, so a slow drip can't exhaust the allowance either. */
  REQUESTS_PER_DAY: 80,

  /* --- Upstream ---------------------------------------------------------- */

  /**
   * Abort the Groq call after this.
   *
   * Deliberately below the route's own `maxDuration`. If the platform kills the
   * invocation first, the client receives Vercel's opaque gateway error instead
   * of our JSON, and every one of the friendly messages below is bypassed — so
   * our timeout has to fire first, with room to spare for the response trip.
   */
  PROVIDER_TIMEOUT_MS: 20_000,

  /** Low, deliberately: this is a support assistant, not a creative writer.
   *  Higher values are where invented features come from. */
  TEMPERATURE: 0.3,
  TOP_P: 0.9,
} as const;

export const DEFAULT_GROQ_MODEL = "openai/gpt-oss-20b";
export const GROQ_ENDPOINT = "https://api.groq.com/openai/v1/chat/completions";

/**
 * User-facing error copy. Deliberately vague about causes — a support
 * assistant saying "upstream 503 from the provider" is both
 * useless to the user and a small information leak. Real detail goes to the
 * server log.
 */
export const MESSAGES = {
  UNAUTHENTICATED: "Sign in to Whisper to chat with Whispers AI.",
  BAD_REQUEST: "That didn't come through properly. Try sending your question again.",
  EMPTY: "Type a question and Whispers AI will help.",
  TOO_LONG: `Keep it under ${LIMITS.MAX_QUESTION_CHARS} characters so Whispers AI can answer properly.`,
  RATE_LIMITED: "Whisper AI is a little busy right now — try again in a moment ✨",
  DAILY_LIMIT: "Whisper AI is a little busy right now — try again in a moment ✨",
  IN_FLIGHT: "Whispers AI is still working on your last question — one moment.",
  UNAVAILABLE: "Whisper AI is unavailable right now — try again shortly",
  CONFIGURATION: "Whisper AI is unavailable right now — try again shortly",
  PROVIDER_AUTH: "Whisper AI is unavailable right now — try again shortly",
  MODEL_UNAVAILABLE: "Whisper AI is unavailable right now — try again shortly",
  TIMEOUT: "Whisper AI is unavailable right now — try again shortly",
  BLOCKED: "I can't help with that one. Ask me about using Whisper and I'll do my best.",
} as const;
