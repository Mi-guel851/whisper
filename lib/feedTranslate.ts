/**
 * Best-effort post translation for the public feed.
 *
 * X puts "Translate post" behind its per-post menu; this module is Whisper's
 * equivalent. It uses the same MyMemory translation endpoint the support
 * widget already calls, so no new vendor, no new key, no new privacy surface —
 * a public post's text is already public.
 *
 * Rules, in order of importance:
 *
 *  1. **Cache everything.** A translation is stored per (post, language) pair
 *     in memory for the tab and in sessionStorage across reloads. Reopening a
 *     translated post never hits the network twice.
 *  2. **Never leave the card worse.** The source text stays mounted; the
 *     translation renders below it with its own toggle. A failed request shows
 *     a one-line error and the source text stands — the failure is silent-ish
 *     on purpose, because a translation is an enhancement, never the content.
 *  3. **ASCII posts skip the trip.** If the body has no non-ASCII characters
 *     and the browser's language is English, there is nothing to translate and
 *     no request is made.
 */

const MY_MEMORY_URL = "https://api.mymemory.translated.net/get";

type TranslateResult = {
  ok: boolean;
  /** Translated text. Present only when `ok` is true. */
  text: string;
  /** Source language the service detected, e.g. "FR". Present on success. */
  detected: string | null;
};

/** Tab-lifetime cache: `${postId}:${lang}` → result. */
const memory = new Map<string, TranslateResult>();

function sessionKey(postId: string, lang: string) {
  return `whisper:feed-translation:${postId}:${lang}`;
}

function readSession(postId: string, lang: string): TranslateResult | null {
  try {
    const raw = sessionStorage.getItem(sessionKey(postId, lang));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as TranslateResult;
    if (typeof parsed?.text !== "string") return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeSession(postId: string, lang: string, result: TranslateResult) {
  try {
    sessionStorage.setItem(sessionKey(postId, lang), JSON.stringify(result));
  } catch {
    /* Storage full or unavailable — the memory cache still serves this tab. */
  }
}

/** The user's preferred language as a MyMemory `langpair` target. */
export function translateTargetLang(): string {
  if (typeof navigator === "undefined") return "EN";
  const tag = (navigator.language || "en").toUpperCase();
  /* MyMemory wants ISO-639-1 ("PT") but browsers report BCP-47 ("PT-BR").
     The bare subtag is the right target either way. */
  return tag.split("-")[0] || "EN";
}

/**
 * Whether a translation trip could possibly help. Prefer the server-detected
 * language when available; fall back to script heuristics. The goal is to
 * surface translation when the post is likely foreign to the reader, without
 * noisy offers for same-language posts.
 */
export function translationWorthwhile(
  body: string,
  target = translateTargetLang(),
  detectedLanguage?: string | null,
): boolean {
  if (!body.trim()) return false;
  const targetPrimary = (target || "en").toLowerCase().split(/[-_]/)[0];
  const detected = (detectedLanguage || "").toLowerCase().split(/[-_]/)[0];
  if (detected) return detected !== targetPrimary;
  if (targetPrimary !== "en") return true;
  return /[^\x00-\x7F]/.test(body);
}

export function cachedTranslation(postId: string, lang: string): TranslateResult | null {
  const key = `${postId}:${lang}`;
  const hit = memory.get(key);
  if (hit) return hit;
  const stored = readSession(postId, lang);
  if (stored) memory.set(key, stored);
  return stored;
}

/**
 * Translate a post body, cached. Concurrent calls for the same (post, lang)
 * share one in-flight request.
 */
const inflight = new Map<string, Promise<TranslateResult>>();

export function translateFeedPost(
  postId: string,
  body: string,
  lang = translateTargetLang()
): Promise<TranslateResult> {
  const key = `${postId}:${lang}`;
  const cached = memory.get(key) ?? readSession(postId, lang);
  if (cached) {
    if (!memory.has(key)) memory.set(key, cached);
    return Promise.resolve(cached);
  }
  const running = inflight.get(key);
  if (running) return running;

  const request = (async (): Promise<TranslateResult> => {
    try {
      const url =
        `${MY_MEMORY_URL}?q=${encodeURIComponent(body.slice(0, 500))}` +
        `&langpair=auto|${encodeURIComponent(lang)}`;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`translate ${response.status}`);
      const payload = (await response.json()) as {
        responseStatus?: number;
        responseData?: { translatedText?: string };
      };
      const text = payload?.responseData?.translatedText;
      if (payload?.responseStatus !== 200 || typeof text !== "string" || !text.trim()) {
        throw new Error("translate rejected");
      }
      const detected =
        typeof (payload as { responseDetails?: unknown }).responseDetails === "string"
          ? ((payload as { responseDetails: string }).responseDetails || null)
          : null;
      const result: TranslateResult = { ok: true, text: text.trim(), detected };
      memory.set(key, result);
      writeSession(postId, lang, result);
      return result;
    } catch {
      /* Cached as a failure too: a post whose translation failed once should
         not retry on every expand — the user asked once, the answer was no. */
      const result: TranslateResult = { ok: false, text: "", detected: null };
      memory.set(key, result);
      return result;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, request);
  return request;
}
