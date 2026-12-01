/**
 * Structural abuse rules for the public feed — the part of moderation that is
 * about *shape* rather than meaning.
 *
 * The keyword engine (`lib/moderation/engine.ts`) and OpenAI's classifier decide
 * whether words are prohibited. They read a body as language. Nothing there
 * notices a post that is five hundred mentions, forty hashtags, one unbroken
 * wall of characters, or the same paragraph the author published eight times in
 * ten minutes — because each of those can be written with perfectly ordinary
 * words. That gap is what this module closes, on both clients and on the server.
 *
 * WHAT BELONGS HERE, AND WHAT DOES NOT
 *
 * Rules here are deterministic and cheap: counts, ratios, repetition, hidden
 * characters, and comparison against what the same account already published.
 * There are **no word lists** in this file on purpose. A second, drifting copy
 * of the blocklist is how two moderators end up disagreeing about the same
 * sentence; semantic judgement stays with the engine and the database list, and
 * this file is imported by the composer, by both publishing routes, and by the
 * tests without needing a network or a database.
 *
 * TWO VERDICTS, TWO AUDIENCES
 *
 * `reject` — the draft cannot be published as written. Every one of these is
 * something the author can fix in five seconds, so the message says what to fix
 * and never pretends a rule was broken in secret. A rejection is not a strike:
 * the three-strike system exists for prohibited content, not for a pasted wall
 * of text.
 *
 * `review` — publishable, but worth a human's attention. Shouting and emoji
 * floods are legitimate styles, so they are recorded in `moderation_events`
 * rather than refused.
 *
 * ORDER OF THE SERVER'S CHECKS
 *
 * The publishing routes run this after the ban and cooldown checks and before
 * the keyword/OpenAI layer: it is free, it needs no provider, and a draft it
 * rejects should never cost a provider call or a coin. See
 * `lib/moderation/feedAbuse.ts` for the server half (recent posts, account age)
 * and `docs/PUBLIC-CONTENT-MODERATION.md` for the operator view.
 */

export type AbuseKind = "post" | "reply" | "quote" | "profile";

export type AbuseCode =
  | "control_characters"
  | "flooding"
  | "word_flood"
  | "no_spacing"
  | "mention_spam"
  | "mention_repeat"
  | "link_spam"
  | "new_account_links"
  | "hashtag_spam"
  | "duplicate"
  | "near_duplicate"
  | "shouting"
  | "emoji_flood"
  | "pii_phone"
  | "pii_email"
  | "link_only";

export type AbuseViolation = {
  code: AbuseCode;
  /** Reject refuses the draft; review publishes it and records the flag. */
  severity: "reject" | "review";
  /** Internal category written to moderation_events. Never a user-facing term. */
  category: string;
  /**
   * Shown to the author when the draft is refused. Safe to be specific: these
   * are formatting problems, not hidden policy matches, and a vague message
   * here produces a user who keeps re-sending the same refused text.
   */
  message: string;
};

export type AbuseVerdict = {
  /** `reject` wins over `review`; `review` wins over `allow`. */
  verdict: "allow" | "review" | "reject";
  /** Reject-severity violations, in the order they were found. */
  rejections: AbuseViolation[];
  /** Publishable-but-flagged violations. */
  reviews: AbuseViolation[];
};

/** Per-surface limits. Replies are tighter than posts: a reply reaches someone. */
export const ABUSE_LIMITS: Record<AbuseKind, { mentions: number; mentionRepeats: number; links: number; hashtags: number }> = {
  post: { mentions: 5, mentionRepeats: 2, links: 3, hashtags: 8 },
  reply: { mentions: 3, mentionRepeats: 1, links: 1, hashtags: 4 },
  quote: { mentions: 3, mentionRepeats: 2, links: 2, hashtags: 4 },
  profile: { mentions: 1, mentionRepeats: 1, links: 1, hashtags: 2 },
};

/** Accounts younger than this may not publish links yet — the classic spam ramp. */
export const NEW_ACCOUNT_HOURS = 24;

/** Consecutive identical characters that stop looking like typing. */
const MAX_CHAR_RUN = 12;
/** Consecutive identical words ("buy buy buy buy ..."). */
const MAX_WORD_RUN = 8;
/** A body with no whitespace at all, longer than this, is not readable prose. */
const MAX_UNBROKEN = 80;
/** Back-to-back posts this similar (on this many words) are repeat spam. */
const NEAR_DUPLICATE_SIMILARITY = 0.85;
const NEAR_DUPLICATE_TOKENS = 8;

/**
 * Characters that render as nothing or reorder the line: zero-width spaces and
 * joiners, bidi overrides, word joiners and the BOM. They have no legitimate use
 * in a 500-character post and are the standard way to defeat word matching.
 */
const HIDDEN_CHARACTERS = /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/u;

const EMOJI = /\p{Extended_Pictographic}/gu;
const MENTION = /(^|[^\p{L}\p{N}_@])@([\p{L}\p{N}_]{2,30})/gu;
const HASHTAG = /(^|[\s.,;:!?()[\]{}"'])#([\p{L}\p{N}_]{1,60})/gu;
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"']+|\b[a-z0-9-]+\.(?:com|net|org|io|co|me|app|xyz|link|shop|info|site|online|click|live|store|vip|top|biz|ru|tk|ml|ga|cf|gq)\b(?:\/[^\s<>"']*)?/gi;

function matches(text: string, pattern: RegExp): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(pattern)) {
    /* Group 2 exists for mentions/hashtags (group 1 is the boundary); links have
       no groups, so fall back to the whole match. */
    found.push(String(match[2] ?? match[0]).toLowerCase());
  }
  return found;
}

/**
 * A stable comparison form: NFKC, lowercased, punctuation removed, whitespace
 * collapsed. Two drafts with the same fingerprint are the same post.
 */
export function draftFingerprint(body: string): string {
  return String(body ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function words(fingerprint: string): Set<string> {
  return new Set(fingerprint.split(" ").filter((word) => word.length >= 3));
}

/** How close two drafts are, 0..1, by shared words. 1 means identical words. */
export function draftSimilarity(a: string, b: string): number {
  const left = words(draftFingerprint(a));
  const right = words(draftFingerprint(b));
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  return shared / (left.size + right.size - shared);
}

export type AbuseContext = {
  kind: AbuseKind;
  /** The account's own recent bodies (last 24h), newest first. Optional. */
  recentBodies?: ReadonlyArray<string | null | undefined> | null;
  /**
   * Age of the account in hours, when known. `null`/absent skips the new-account
   * link rule rather than guessing — an unknown age must not lock anybody out.
   */
  accountAgeHours?: number | null;
};

/** Judge one draft. Pure: same input, same verdict, no I/O. */
export function analyzeFeedDraft(body: string, context: AbuseContext): AbuseVerdict {
  const text = String(body ?? "");
  const limits = ABUSE_LIMITS[context.kind] ?? ABUSE_LIMITS.post;
  const rejections: AbuseViolation[] = [];
  const reviews: AbuseViolation[] = [];
  const reject = (code: AbuseCode, category: string, message: string) =>
    rejections.push({ code, severity: "reject", category, message });

  if (!text.trim()) return { verdict: "allow", rejections, reviews };

  if (HIDDEN_CHARACTERS.test(text)) {
    reject("control_characters", "obfuscation", "This contains hidden characters that can't be published. Remove them and try again.");
  }

  /* Runs of one character. Whitespace is excluded so indentation and code blocks
     are untouched; emoji are excluded because a row of hearts is affection, not
     flooding. */
  const charRun = text.match(/(\S)\1{11,}/u);
  if (charRun && !/\p{Extended_Pictographic}/u.test(charRun[1])) {
    reject("flooding", "spam", `That repeats "${charRun[1]}" too many times. Shorter runs read better and publish.`);
  }

  const repeatedWords = text.match(/(\S+)(?:\s+\1){7,}/iu);
  if (repeatedWords) {
    reject("word_flood", "spam", "That repeats the same word too many times. Say it once.");
  }

  const compact = text.replace(/\s+/g, "");
  if (!/\s/u.test(text.trim()) && compact.length > MAX_UNBROKEN) {
    reject("no_spacing", "spam", "That's one unbroken block of text. Add spaces so people can read it.");
  }

  const mentions = matches(text, MENTION);
  if (mentions.length > limits.mentions) {
    reject("mention_spam", "mention_spam", `Too many mentions — up to ${limits.mentions} per ${context.kind === "reply" ? "reply" : "post"}.`);
  }
  if (mentions.length) {
    const counts = new Map<string, number>();
    for (const handle of mentions) counts.set(handle, (counts.get(handle) ?? 0) + 1);
    const repeated = [...counts.entries()].find(([, count]) => count > limits.mentionRepeats);
    if (repeated) {
      reject("mention_repeat", "mention_spam", `@${repeated[0]} is mentioned ${repeated[1]} times. One mention is enough.`);
    }
  }

  const links = matches(text, LINK);
  if (links.length > limits.links) {
    reject("link_spam", "link_spam", `Too many links — up to ${limits.links} per ${context.kind === "reply" ? "reply" : "post"}.`);
  }
  if (links.length && context.kind !== "profile" && typeof context.accountAgeHours === "number" && context.accountAgeHours < NEW_ACCOUNT_HOURS) {
    reject("new_account_links", "link_spam", "New accounts can't publish links yet. Links unlock after 24 hours on Whisper.");
  }

  const hashtags = matches(text, HASHTAG);
  if (hashtags.length > limits.hashtags) {
    reject("hashtag_spam", "hashtag_spam", `Too many hashtags — up to ${limits.hashtags} per ${context.kind === "reply" ? "reply" : "post"}.`);
  }

  /* Repeat publishing. The author already has this text in the feed; posting it
     again is how a timeline gets buried. */
  const fingerprint = draftFingerprint(text);
  if (fingerprint) {
    for (const recent of context.recentBodies ?? []) {
      if (!recent) continue;
      const other = draftFingerprint(String(recent));
      if (!other) continue;
      if (other === fingerprint) {
        reject("duplicate", "duplicate", "You already posted this. Edit the original instead of posting it again.");
        break;
      }
      const shared = Math.min(words(fingerprint).size, words(other).size);
      if (shared >= NEAR_DUPLICATE_TOKENS && draftSimilarity(text, String(recent)) >= NEAR_DUPLICATE_SIMILARITY) {
        reject("near_duplicate", "duplicate", "That's almost the same as something you just posted. Change a few words or edit the original.");
        break;
      }
    }
  }

  /* Style, not policy: recorded for humans, never refused. */
  const letters = text.replace(/[^\p{L}]/gu, "");
  const capitals = text.replace(/[^\p{Lu}]/gu, "");
  if (letters.length >= 30 && capitals.length / letters.length > 0.7) {
    reviews.push({ code: "shouting", severity: "review", category: "shouting", message: "Most of this is in capitals." });
  }
  if ((text.match(EMOJI) ?? []).length > 24) {
    reviews.push({ code: "emoji_flood", severity: "review", category: "emoji", message: "This post is mostly emoji." });
  }

  /* Doxxing pressure and link-only spam are recorded, not refused: a phone
     number can be a business line and a link can be the whole point. The three
     reviews below are what an operator sees in the queue, not what the author is
     told — cutting a legitimate post in half is worse than flagging it. */
  const digits = text.replace(/\D/g, "");
  if (/(?:\+?\d[\d\s().-]{6,}\d)/.test(text) && digits.length >= 10 && digits.length <= 15) {
    reviews.push({ code: "pii_phone", severity: "review", category: "pii", message: "This contains what looks like a phone number." });
  }
  if (/\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i.test(text)) {
    reviews.push({ code: "pii_email", severity: "review", category: "pii", message: "This contains an email address." });
  }
  const prose = (text.replace(LINK, " ").match(/\p{L}/gu) ?? []).length;
  if (links.length > 0 && prose < 12) {
    reviews.push({ code: "link_only", severity: "review", category: "link_spam", message: "This is mostly a link." });
  }

  const verdict = rejections.length ? "reject" : reviews.length ? "review" : "allow";
  return { verdict, rejections, reviews };
}

/**
 * The one sentence a refused author sees when the caller has nothing better: the
 * first rejection's message. Kept here so the server and both composers cannot
 * word the same refusal three different ways.
 */
export function abuseMessage(verdict: AbuseVerdict): string {
  return verdict.rejections[0]?.message
    ?? "This can't be published as written. Adjust it and try again.";
}
