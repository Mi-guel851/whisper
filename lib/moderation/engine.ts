import { getSupabaseAdmin } from "@/lib/supabase/admin";

/**
 * Server-side moderation for public-feed content.
 *
 * This module is imported ONLY from API route handlers (never from a client
 * component), and it runs in three layers:
 *
 *   1. Normalization — unicode fold, case fold, leetspeak map, repeated-letter
 *      collapse and separator handling, so "f.u.c.k", "F U C K", "fuuuck",
 *      "fvck" and "k-i-l-l" all land on the same canonical form as the plain
 *      word. See the Normalization section below for the four forms.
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
 *
 * THIS IS NOT THE LAST LINE OF DEFENCE. The same algorithm is enforced by the
 * BEFORE INSERT OR UPDATE trigger on `public_feed_posts`
 * (supabase/migrations/202609250001_strict_blocked_keyword_enforcement.sql),
 * because a signed-in client can INSERT into that table directly and never
 * call an API route at all. Keep the two in step.
 */

export type ModerationVerdict = {
  verdict: "allow" | "block" | "review";
  /** Internal only — written to moderation_events, never shown to users. */
  category: string | null;
  reason: string | null;
  confidence: number;
};

type KeywordRule = {
  keyword: CanonicalKeyword;
  category: string;
  severity: "block" | "review";
};

/* --------------------------------------------------------------------------
 * Normalization
 *
 * The same four canonical forms are computed for the user's text and for every
 * keyword, and the four matching tests below compare them. Nothing here knows
 * what any particular keyword is — the pipeline is data-driven, so a one-word
 * term and a whole phrase go through exactly the same rules.
 *
 * This is a mirror of the SQL in
 * supabase/migrations/202609250001_strict_blocked_keyword_enforcement.sql.
 * The two layers must agree: the TypeScript engine runs first (so a blocked
 * post never costs the author a coin), and the database trigger runs last (so
 * a client that skips the API entirely is still refused). If they disagree,
 * one of them is a hole.
 *
 *   folded     unicode-folded, case-folded, leet-folded. Separators intact.
 *              "Kï.LL 1" -> "ki.ll i"
 *   collapsed  folded, with every run of a repeated letter reduced to one.
 *              "kkiiillll" -> "kil", "killllll" -> "kill"
 *   bounded    collapsed, every run of non-letters replaced by one space, and
 *              a space on each end. Whole-word / whole-phrase matching with no
 *              regex and therefore no metacharacter surprises.
 *              "I will kill you" -> " i wil kil you "
 *   obfuscated the letters-only form, computed ONLY over letters the user
 *              typed one at a time; every run of two or more letters is
 *              blanked first. That is what makes "k i l l" -> "kil" without
 *              turning the whole paragraph into one giant letter blob in
 *              which every four-letter sequence is a coincidence.
 *              "ok ill" -> "", "look ill" -> "", "k i l l" -> "kil"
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
 * Stage 1 — case, unicode and leet folding. Separators are deliberately kept:
 * they are what stage 3 needs to see.
 */
function foldText(input: string): string {
  const decomposed = String(input ?? "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "");
  let folded = "";
  for (const ch of decomposed.toLowerCase()) {
    folded += LEET_MAP[ch] ?? ch;
  }
  return folded;
}

/**
 * Stage 2 — every run of the same letter collapses to a single letter. This is
 * the anti-elongation form: "kiiiill", "kkkiiillllll" and "kill" all become
 * "kil". Applied to BOTH the keyword and the text, so both sides of every
 * comparison share one canonical spelling.
 */
function collapseLetters(text: string): string {
  return text.replace(/([a-z])\1+/g, "$1");
}

/** Letters only. */
function packText(text: string): string {
  return text.replace(/[^a-z]/g, "");
}

/**
 * Stage 4 — the obfuscation form. Every run of two or more letters is blanked
 * first, so only letters the user actually typed one at a time survive; then
 * the separators go and repeats collapse.
 *
 *   "k i l l"   -> "kil"
 *   "k-i-l-l"   -> "kil"
 *   "k-i-l-li"  -> "kili"   (the leet-folded "!" becomes a trailing i)
 *   "ok ill"    -> ""       — two real words, not a spelled-out term
 *   "look ill"  -> ""
 *   "skill"     -> ""
 *
 * Without the blanking step this would concatenate an entire paragraph into
 * one string and match four-letter keywords by pure coincidence; blanking
 * only single letters is what keeps it honest. The multi-letter-run spellings
 * ("kk ii ll") are test 3's job, not this one's.
 */
function obfuscatedForm(folded: string): string {
  return collapseLetters(packText(folded.replace(/[a-z]{2,}/g, " ")));
}

/**
 * Stage 3 — the stretch/separator tolerant pattern.
 *
 * Every letter of the keyword becomes `x+` (one or more, so "killllll",
 * "kiiiill" and "kkkiiillllll" are absorbed) and every gap between letters
 * becomes `[^a-z]*` (so "k-i-l-l", "k.i.l.l" and "k i l l" are absorbed). The
 * whole span must sit on a letter boundary at both ends, which is what stops
 * "look ill" and "skill" from being read as "kill": the k inside those words is
 * glued to the letters around it.
 *
 * The input is already letters-only (packText), so no escaping is needed — but
 * an empty keyword yields no pattern at all.
 */
function stretchPattern(packedKeyword: string): RegExp | null {
  if (!packedKeyword) return null;
  const body = packedKeyword
    .split("")
    .map((ch) => `${ch}+`)
    .join("[^a-z]*");
  return new RegExp(`(?:^|[^a-z])${body}(?:$|[^a-z])`);
}

/** Every run of non-letters becomes one space, with a space on each end. */
function boundedForm(text: string): string {
  return ` ${text.replace(/[^a-z]+/g, " ")} `;
}

/** The canonical forms of one piece of text, computed once per call. */
type MatchForms = {
  /** Unicode + case + leet folded. Separators intact. */
  folded: string;
  /** All repeats collapsed to one letter — the anti-elongation form. */
  collapsed: string;
  /** Word-bounded form of `collapsed`. */
  bounded: string;
  /** Short-run clusters only — see obfuscatedForm. */
  obfuscated: string;
};

function buildForms(input: string): MatchForms {
  const folded = foldText(input);
  const collapsed = collapseLetters(folded);
  return {
    folded,
    collapsed,
    bounded: boundedForm(collapsed),
    obfuscated: obfuscatedForm(folded),
  };
}

/** A keyword canonicalized the same way the text is. */
type CanonicalKeyword = {
  folded: string;
  collapsed: string;
  bounded: string;
  /** Letters only, repeats collapsed. Empty for a keyword with no letters. */
  packed: string;
  /** Letters only, repeats intact — the real spelling of the term. */
  spelled: string;
  /** A phrase keeps separators after folding; a single word does not. */
  isPhrase: boolean;
  stretch: RegExp | null;
};

function canonicalKeyword(keyword: string): CanonicalKeyword {
  const folded = foldText(String(keyword ?? "").trim());
  const collapsed = collapseLetters(folded);
  const spelled = packText(folded);
  return {
    folded,
    collapsed,
    bounded: boundedForm(collapsed),
    packed: collapseLetters(spelled),
    spelled,
    isPhrase: /[^a-z]/.test(folded),
    /* Built from the UNCOLLAPSED letters. The keyword "free vbucks" is two
       e's; a user who spells it "f r e e" writes two e's too. Collapsing the
       keyword first would leave one `e+` in the pattern and that spacing
       would sail straight through. */
    stretch: stretchPattern(spelled),
  };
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
 * classic self-harm directives. Evaluated against the folded and collapsed
 * forms (never the packed one) so they keep their word boundaries.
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
      .filter((rule) => rule.keyword.collapsed.length > 0);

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
 *
 * One rule, four tests, in cost order. Every test runs against forms the
 * keyword was canonicalized into by the SAME pipeline, so "kill" and "KiLl"
 * and "kkkiiillllll" and "k-i-l-l" are all the same string by the time they
 * meet. No test is an exact string equality — that is the whole point.
 *
 * These four tests are the same four the database trigger runs, in the same
 * order, on the same forms. Keep them in step.
 * ------------------------------------------------------------------------ */

/**
 * A keyword hits when:
 *
 *   1. it appears as a whole word or whole phrase in the collapsed text
 *      ("this sentence contains kill", "I will KiLl you"), or
 *   2. it appears anywhere inside the collapsed text as a substring, which is
 *      what catches a keyword welded to other letters, or
 *   3. its letters appear in order, each stretched and separated by any
 *      non-letters, on a letter boundary — "killllll", "kiiiill",
 *      "kkkiiillllll", "k-i-l-l", "k.i.l.l", "k i l l", or
 *   4. (single words of four letters or more) it survives in the obfuscation
 *      form, i.e. the user really did space the letters out.
 *
 * Test 2 is the safety net the previous version relied on alone; tests 1, 3
 * and 4 are what make the repeated-character and separator variants land.
 */
function keywordHits(rule: KeywordRule, forms: MatchForms): boolean {
  const keyword = rule.keyword;

  /* 1. Whole word / whole phrase. Both sides are collapsed, so a doubled
        letter in either is invisible here, and both are space-bounded, so the
        match cannot start or end in the middle of a word. */
  if (forms.bounded.includes(keyword.bounded)) return true;

  /* 2. Substring anywhere. "akillb", "skillet", "pornography". */
  if (forms.collapsed.includes(keyword.collapsed)) return true;

  /* 3. Stretch + separator tolerant, on both the folded and the collapsed
        text. The folded form absorbs "k-i-l-l" and "f r e e"; the collapsed
        form absorbs a letter the user inserted in the middle ("kiiiiys"),
        because collapsing leaves the keyword's own letters in order with
        nothing extra between them. */
  if (keyword.stretch && (keyword.stretch.test(forms.folded) || keyword.stretch.test(forms.collapsed))) {
    return true;
  }

  /* 4. Short-run cluster packing. Only single words, and only four letters or
        more — a two-letter keyword packed into a blob of short words is a
        false-positive factory, and a phrase has no business being packed. The
        length guard reads the real spelling ("kill" is four letters) because
        it is a statement about how specific the term is, not about its
        canonical form; the comparison itself is collapsed-to-collapsed. */
  if (!keyword.isPhrase && keyword.spelled.length >= 4 && forms.obfuscated.includes(keyword.packed)) {
    return true;
  }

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

  const forms = buildForms(input);

  /* Layer 1: built-in patterns (highest confidence). Tested against both the
     folded and the collapsed form so elongation cannot dodge them either. */
  for (const rule of BUILT_IN_PATTERNS) {
    if (rule.pattern.test(forms.folded) || rule.pattern.test(forms.collapsed)) {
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
          reason: `Matched blocklist term [${rule.keyword.collapsed.length} chars]`,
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
