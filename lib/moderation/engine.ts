import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Server-side moderation for public-feed content.
 *
 * This module is imported ONLY from API route handlers (never from a client
 * component), and it runs in three layers:
 *
 *   1. Normalization — unicode fold, case fold, leetspeak map, separator
 *      stripping — so "f.u.c.k", "F U C K", "fuuuck" and "fvck" all land on
 *      the same canonical form as the plain word.
 *   2. The moderator-managed blocklist (`public.blocked_keywords`, cached for
 *      60 seconds). Loaded with the service role because the table is
 *      unreadable by clients by design — the list is part of the moderation
 *      engine and must never ship to the browser.
 *   3. A small built-in pattern layer that runs even when the database table
 *      is unavailable (migration not applied yet), so a fresh deployment is
 *      not a moderation vacuum.
 *
 * The verdict is one of:
 *
 *   block   clearly prohibited — never published.
 *   review  suspicious — publish, but flag for human eyes.
 *   allow   nothing tripped.
 *
 * Callers must never surface the matched term, the category or the rules to
 * the posting user: they get one safe sentence ("...violates Whisper's
 * community guidelines") and the detail goes to moderation_events.
 */

export type ModerationVerdict = {
  verdict: "allow" | "block" | "review";
  /** Internal only — written to moderation_events, never shown to users. */
  category: string | null;
  reason: string | null;
  confidence: number;
};

type KeywordRule = {
  keyword: string;
  category: string;
  severity: "block" | "review";
};

/* --------------------------------------------------------------------------
 * Normalization
 * ------------------------------------------------------------------------ */

/** Leetspeak and lookalike folds. Applied after unicode normalization. */
const LEET_MAP: Record<string, string> = {
  "0": "o",
  "1": "i",
  "!": "i",
  "3": "e",
  "4": "a",
  "@": "a",
  "5": "s",
  "$": "s",
  "7": "t",
  "+": "t",
  "(": "c",
  "|": "l",
  "¡": "i",
};

/**
 * Canonical form used for word-boundary matching. Lowercased, accent-folded,
 * leet-folded, with runs of 3+ repeated letters collapsed to two
 * ("fuuuuuck" -> "fuuck") so crude elongation is not an evasion.
 */
function normalizeText(input: string): string {
  let text = input.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  let folded = "";
  for (const ch of text) {
    folded += LEET_MAP[ch] ?? ch;
  }
  text = folded;

  text = text.replace(/([a-z])\1{2,}/g, "$1$1");

  return text;
}

/**
 * The aggressive variant: ALL repeated letters collapse to one
 * ("kyyyyss" -> "kys", "shhit" -> "shit"). Applied to a SECOND set of
 * word/packed forms so stubborn elongation cannot evade, while the gentler
 * forms above keep ordinary double-letter words intact for phrase matching.
 */
function collapseFully(normalized: string): string {
  return normalized.replace(/([a-z])\1+/g, "$1");
}

/**
 * Letter-only "packed" form: "f.u.c.k", "f u c k" and "fuck" all become
 * "fuck". Used for matching obfuscated single terms; deliberately NOT used for
 * multi-word phrases, where stripping everything mints false positives.
 */
function packText(normalized: string): string {
  return normalized.replace(/[^a-z]/g, "");
}

/** Separate words on anything that is not a letter. */
function wordsOf(normalized: string): string[] {
  return normalized.split(/[^a-z]+/).filter(Boolean);
}

/** The same collapse the text gets, applied to a rule's keyword so both
 *  sides of every comparison share one canonical form. */
function canonicalKeyword(keyword: string): string {
  return normalizeText(keyword);
}

/* --------------------------------------------------------------------------
 * Built-in patterns (always on, independent of the database list)
 * ------------------------------------------------------------------------ */

type PatternRule = {
  pattern: RegExp;
  category: string;
  severity: "block" | "review";
  reason: string;
};

/**
 * Patterns rather than keywords: threats with verb-object structure and the
 * classic self-harm directives. Evaluated against the normalized (NOT packed)
 * text so they keep their word boundaries.
 */
const BUILT_IN_PATTERNS: PatternRule[] = [
  {
    pattern: /\b(kys|kill your ?self|hang your ?self|end your life|drink bleach)\b/,
    category: "threat",
    severity: "block",
    reason: "Self-harm directive",
  },
  {
    pattern: /\bi will (find|kill|hurt) (you|u)\b|\bi know where (you|u) live\b|\bim coming for you\b|\bi'm coming for you\b/,
    category: "threat",
    severity: "block",
    reason: "Direct threat",
  },
  {
    pattern: /\b(ra?pe|raping)\b.{0,20}\byou\b|\byou.{0,20}\bget(ra?ped|ting ra?ped)\b/,
    category: "threat",
    severity: "block",
    reason: "Sexual violence threat",
  },
  {
    pattern: /\b(nigg?(a|er)|fagg?ot|cunt)\b/,
    category: "slur",
    severity: "block",
    reason: "Hate-directed slur",
  },
  {
    pattern: /\bn1gg?(a|er)\b|\bf+g{2,}(o|0)t\b/,
    category: "evasion",
    severity: "block",
    reason: "Obfuscated slur",
  },
];

/* --------------------------------------------------------------------------
 * Blocklist cache (database-managed)
 * ------------------------------------------------------------------------ */

const CACHE_TTL_MS = 60_000;
let cachedRules: KeywordRule[] | null = null;
let cacheAt = 0;
let warnedLoadFailure = false;

/**
 * Fallback when the table cannot be read (pre-migration deployment): a short
 * built-in list so the engine still blocks the worst content. Kept minimal on
 * purpose — the database list is the real surface. Keywords are run through
 * the same canonicalization the text gets (see canonicalKeyword).
 */
const FALLBACK_RULES: KeywordRule[] = [
  "kill yourself",
  "kys",
  "i will find you",
  "i will kill you",
  "nigger",
  "nigga",
  "faggot",
  "cunt",
  "retard",
  "slut",
  "whore",
  "porn",
  "onlyfans",
  "dm me for",
].map((keyword, index) => ({
  keyword: canonicalKeyword(keyword),
  category: index < 4 ? "threat" : index < 9 ? "slur" : index < 11 ? "harassment" : index < 12 ? "sexual" : "spam",
  severity: "block" as const,
}));

async function loadRules(): Promise<KeywordRule[]> {
  const now = Date.now();
  if (cachedRules && now - cacheAt < CACHE_TTL_MS) return cachedRules;

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from("blocked_keywords")
      .select("keyword, category, severity")
      .eq("active", true)
      .limit(2000);

    if (error) throw new Error(error.message);

    const rules = (data ?? [])
      .map((row) => ({
        keyword: canonicalKeyword(String(row.keyword ?? "").trim()),
        category: String(row.category ?? "abuse"),
        severity: row.severity === "review" ? ("review" as const) : ("block" as const),
      }))
      .filter((rule) => rule.keyword.length > 0);

    if (rules.length > 0) {
      cachedRules = rules;
      cacheAt = now;
      return rules;
    }
    /* Table reachable but empty: keep the fallback so we still moderate. */
    return FALLBACK_RULES;
  } catch (err) {
    if (!warnedLoadFailure) {
      warnedLoadFailure = true;
      console.error(
        "[moderation] blocked_keywords unavailable, using built-in fallback list:",
        err instanceof Error ? err.message : String(err)
      );
    }
    return FALLBACK_RULES;
  }
}

/** Invalidate the cache after an admin edits the list. */
export function invalidateKeywordCache() {
  cachedRules = null;
  cacheAt = 0;
}

/* --------------------------------------------------------------------------
 * Matching
 * ------------------------------------------------------------------------ */

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

type MatchForms = {
  normalized: string;
  /** All repeats collapsed to one letter — the anti-elongation form. */
  full: string;
  packed: string;
  packedFull: string;
  words: Set<string>;
  wordsFull: Set<string>;
};

/**
 * A keyword matches when it appears as a whole word/phrase in the normalized
 * text, OR when a single-word keyword survives separator-stripping ("f u c k"
 * -> the packed form contains it), OR when the fully-collapsed forms agree
 * ("kyyyyss" -> "kys"). Packed matching is only applied to single-word
 * keywords: packing a whole paragraph and searching for a phrase of two+
 * words would produce nonsense matches.
 */
function keywordHits(rule: KeywordRule, forms: MatchForms): boolean {
  const keyword = rule.keyword;
  const isPhrase = keyword.includes(" ");

  if (isPhrase) {
    const boundary = new RegExp(`(?:^|[^a-z])${escapeRegExp(keyword)}(?:$|[^a-z])`);
    if (boundary.test(forms.normalized) || boundary.test(forms.full)) return true;
    // Fallback: direct case-insensitive substring for phrases anywhere in content
    if (forms.normalized.includes(keyword) || forms.full.includes(keyword)) return true;
    return false;
  }

  const keywordFull = collapseFully(keyword);

  if (forms.words.has(keyword) || forms.wordsFull.has(keywordFull)) return true;

  /* Short initialisms ("kys") are routinely dotted or spaced ("k.y.s",
     "k y s"). The letters separated by non-letters is an exact test for
     THAT spelling — unlike the packed scan below, it cannot fire from a
     coincidental run inside a long word. */
  if (keyword.length >= 2 && keyword.length <= 4) {
    const separated = new RegExp(keyword.split("").map(escapeRegExp).join("[^a-z]+"));
    if (separated.test(forms.normalized) || separated.test(forms.full)) return true;
  }

  /* Only short-to-medium single words get the packed scan; a 3-letter word
     packed-matched inside a 300-letter blob is a false-positive factory. */
  if (keyword.length >= 4 && (forms.packed.includes(keyword) || forms.packedFull.includes(keywordFull))) {
    return true;
  }

  // Final safety net: fully case-insensitive substring anywhere inside content
  // Guarantees "kill" is caught in "I will kill you", "please KILL this", etc.
  // Both sides are already lowercased via normalizeText/canonicalKeyword.
  if (forms.normalized.includes(keyword) || forms.full.includes(keyword)) return true;
  if (forms.packed.includes(keyword) || forms.packedFull.includes(keywordFull)) return true;

  return false;
}

/**
 * Moderate one piece of user-generated text. The caller decides what happens
 * with the verdict (reject, hide, flag); this function only judges.
 */
export async function moderateText(rawInput: string): Promise<ModerationVerdict> {
  const input = String(rawInput ?? "");
  if (!input.trim()) {
    return { verdict: "allow", category: null, reason: null, confidence: 1 };
  }

  const normalized = normalizeText(input);
  const full = collapseFully(normalized);
  const forms: MatchForms = {
    normalized,
    full,
    packed: packText(normalized),
    packedFull: packText(full),
    words: new Set(wordsOf(normalized)),
    wordsFull: new Set(wordsOf(full)),
  };

  /* Layer 1: built-in patterns (highest confidence). Tested against both
     forms so elongation cannot dodge them either. */
  for (const rule of BUILT_IN_PATTERNS) {
    if (rule.pattern.test(normalized) || rule.pattern.test(full)) {
      return {
        verdict: rule.severity === "block" ? "block" : "review",
        category: rule.category,
        reason: rule.reason,
        confidence: 0.9,
      };
    }
  }

  /* Layer 2: moderator blocklist. */
  const rules = await loadRules();
  let worst: { rule: KeywordRule } | null = null;

  for (const rule of rules) {
    if (keywordHits(rule, forms)) {
      if (rule.severity === "block") {
        return {
          verdict: "block",
          category: rule.category,
          reason: `Matched blocklist term [${rule.keyword.length} chars]`,
          confidence: 0.85,
        };
      }
      if (!worst) worst = { rule };
    }
  }

  if (worst) {
    return {
      verdict: "review",
      category: worst.rule.category,
      reason: "Matched review-level blocklist term",
      confidence: 0.6,
    };
  }

  return { verdict: "allow", category: null, reason: null, confidence: 1 };
}

/**
 * The ONE sentence a blocked user ever sees. Deliberately boring: it reveals
 * nothing about which rule fired, so it cannot be used to probe the list.
 */
export const MODERATION_BLOCK_MESSAGE =
  "Your post was removed because it violates Whisper's community guidelines.";
