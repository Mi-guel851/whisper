/**
 * Lightweight, dependency-free language heuristics for public feed content.
 *
 * This is a pragmatic first-pass detector (script ranges + common stopwords),
 * not an ML classifier. It is used to store `detected_language` on public posts
 * and to give the feed ranker / translation UI a soft signal. Unknown/ambiguous
 * text returns null so callers can treat it neutrally instead of guessing wrong.
 *
 * Returned tags are BCP-47 primary language subtags in lowercase ("en", "pt").
 */

const SCRIPT_RULES: Array<{ lang: string; re: RegExp }> = [
  {lang:"ja",re:/[\u3040-\u30ff]/u}, {lang:"ko",re:/[\uac00-\ud7af\u1100-\u11ff]/u},
  {lang:"he",re:/[\u0590-\u05ff]/u}, {lang:"el",re:/[\u0370-\u03ff]/u},
  {lang:"th",re:/[\u0e00-\u0e7f]/u}, {lang:"ta",re:/[\u0b80-\u0bff]/u},
  {lang:"te",re:/[\u0c00-\u0c7f]/u}, {lang:"ml",re:/[\u0d00-\u0d7f]/u},
  {lang:"gu",re:/[\u0a80-\u0aff]/u}, {lang:"pa",re:/[\u0a00-\u0a7f]/u},
  {lang:"kn",re:/[\u0c80-\u0cff]/u}, {lang:"hy",re:/[\u0530-\u058f]/u}, {lang:"ka",re:/[\u10a0-\u10ff]/u},
];

// Small stopword profiles for common Latin-script languages. Kept intentionally
// small and high-signal; we only return a language when confidence is clear.
const LATIN_PROFILES: Array<{ lang: string; words: Set<string> }> = [
  { lang: "en", words: new Set(["the","and","you","that","for","with","this","was","are","have","not","but","what","your","from","they","just","like","about","been"]) },
  { lang: "es", words: new Set(["que","los","las","por","para","con","una","del","este","esta","pero","como","más","todo","muy","cuando","también","porque","donde","hola"]) },
  { lang: "pt", words: new Set(["que","não","para","com","uma","por","mais","como","mas","foi","ele","ela","isso","esse","esta","muito","quando","também","aqui","você"]) },
  { lang: "fr", words: new Set(["les","des","pour","pas","une","que","est","dans","qui","avec","sur","plus","mais","nous","vous","cette","tout","comme","fait","être"]) },
  { lang: "de", words: new Set(["und","der","die","das","nicht","ist","ich","ein","eine","mit","auf","für","den","dass","sich","sie","auch","wie","aber","wir"]) },
  { lang: "it", words: new Set(["che","per","con","una","sono","non","questo","questa","come","più","ma","anche","della","tutto","fatto","qui","loro","quando","perché","ciao"]) },
  { lang: "nl", words: new Set(["het","een","van","dat","niet","met","voor","zijn","maar","ook","als","nog","wel","naar","heb","heeft","deze","waar","wat","meer"]) },
  { lang: "tr", words: new Set(["bir","ve","bu","için","ama","ile","çok","daha","ben","sen","gibi","değil","var","yok","olan","bana","kadar","sonra","şey","mi"]) },
  { lang: "id", words: new Set(["yang","dan","ini","itu","dengan","untuk","tidak","dari","ada","saya","kamu","jadi","akan","sudah","juga","kalau","bisa","apa","lagi","karena"]) },
  { lang: "pl", words: new Set(["nie","jest","się","jak","ale","dla","tak","to","że","tym","mam","tego","czy","tylko","już","może","być","kiedy","bardzo","przez"]) },
  { lang: "ro", words: new Set(["și","care","este","din","pentru","mai","sunt","dar","cum","aici","este","asta","lui","sau","fost","foarte","tot","cand","bine","ceva"]) },
  { lang: "sv", words: new Set(["och","att","det","som","inte","för","med","har","jag","den","till","är","på","men","ett","var","kan","hon","han","så"]) },
  { lang: "vi", words: new Set(["không","một","những","của","là","có","được","trong","cho","người","tôi","anh","em","này","đã","với","khi","như","cũng","rất"]) }, // Vietnamese uses Latin but with many diacritics; often caught by words
  { lang: "tl", words: new Set(["ang","mga","sa","ng","na","ko","ka","ito","hindi","ako","lang","naman","may","pero","siya","yung","kung","para","din","mo"]) },
  { lang: "sw", words: new Set(["kwa","na","ya","ni","wa","katika","hii","kuwa","lakini","kama","sana","yako","watu","hiyo","sisi","pia","hapa","kila","zaidi","wake"]) },
  { lang: "yo", words: new Set(["ni","ti","fẹ́","ṣé","wọ́n","kan","pé","sí","kò","náà","bí","lè","ọjọ́","jù","rẹ̀","àwa","ẹni","tí","máa","ọ̀rọ̀"]) },
  { lang: "ha", words: new Set(["da","ya","ba","na","ce","za","wannan","sai","amma","don","ina","kai","shi","ita","mu","su","cikin","wani","yana","kuma"]) },
  { lang: "ig", words: new Set(["na","bụ","mụ","ya","anyị","ihe","anyị","mụ","gụ","ka","nke","anyị","nwere","ga","si","anyị","dị","bụ","ma","ebe"]) },
  { lang: "af", words: new Set(["die","en","nie","het","vir","wat","met","dit","jy","ek","is","van","maar","ook","kan","sal","hy","sy","ons","hulle"]) },
  {lang:"ru",words:new Set(["это","что","для","очень","меня","есть","было","когда","только","сегодня"])},
  {lang:"ar",words:new Set(["هذا","هذه","التي","الذي","ولكن","هناك","اليوم","نحن","على","من"])},
  {lang:"fa",words:new Set(["این","است","برای","شما","خود","اما","یک","امروز","من","را"])},
  {lang:"ur",words:new Set(["ہے","ہیں","کے","کی","کو","اور","میں","یہ","لیکن","آج"])},
  {lang:"hi",words:new Set(["है","हैं","और","यह","नहीं","मुझे","लेकिन","आप","क्या","लिए"])},
  {lang:"mr",words:new Set(["आहे","आणि","नाही","माझे","तुम्ही","मला","पण","होते","आम्ही"])},
  {lang:"ne",words:new Set(["छ","छन्","यो","हो","मेरो","तपाईं","रहेको","मलाई","हामी"])},
];

export function normalizeLanguageTag(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim().toLowerCase();
  if (!trimmed) return null;
  // Accept BCP-47-ish tags like "en-US", "pt_BR", "en"
  const primary = trimmed.split(/[-_]/)[0];
  if (!/^[a-z]{2,3}$/.test(primary)) return null;
  return primary;
}

export function normalizeLanguageList(values: ReadonlyArray<string | null | undefined> | null | undefined): string[] {
  if (!values) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const v of values) {
    const n = normalizeLanguageTag(v);
    if (!n || seen.has(n)) continue;
    seen.add(n);
    out.push(n);
  }
  return out;
}

function tokenizeLatin(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/@[a-z0-9_.-]+/g, " ")
    .replace(/[^\p{L}\p{M}\s']/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && t.length <= 24);
}

/**
 * Detect the dominant language of a text. Returns a primary language tag or
 * null when the signal is too weak to be useful for ranking/UX.
 */
export function detectLanguage(text: string | null | undefined): string | null {
 const signal = (text ?? "").slice(0,4000).normalize("NFC").replace(/https?:\/\/\S+/gi," ").replace(/@[a-z0-9_.-]+/gi," ");
 const letters = signal.match(/\p{L}/gu) ?? []; if(letters.length<4) return null;
 const count=(re:RegExp)=>(signal.match(new RegExp(re.source,"gu"))??[]).length;
 const dominant=(n:number)=>n>=3&&n/letters.length>=.7;
 // Scripts shared by several languages do not identify a language on their own.
 const cyr=count(/[\u0400-\u04ff]/u);
 if(dominant(cyr)) { if(/[ў]/iu.test(signal)) return "be"; if(/[їєґ]/iu.test(signal)) return "uk"; }
 const han=count(/[\u4e00-\u9fff]/u);
 if(han>=6&&dominant(han)){
  const distinct=(re:RegExp)=>new Set(signal.match(new RegExp(re.source,"gu"))??[]).size;
  if(distinct(/[这们为说时会吗让还没个]/u)>=2)return "zh-hans";
  if(distinct(/[這們為說時會嗎讓還沒個]/u)>=2)return "zh-hant";
  if(distinct(/[的了在是有我你不]/u)>=4)return "zh";
 }
 for(const rule of SCRIPT_RULES){const n=count(rule.re);if(dominant(n)||(rule.lang==="ja"&&n>=2&&dominant(n+count(/[\u4e00-\u9fff]/u))))return rule.lang;}
 const tokens=tokenizeLatin(signal); if(tokens.length<3)return null;
 const unique=new Set(tokens);
 const scores=LATIN_PROFILES.map(p=>({lang:p.lang,hits:[...unique].filter(t=>p.words.has(t)).length})).sort((a,b)=>b.hits-a.hits);
 const best=scores[0],next=scores[1];
 return best&&best.hits>=2&&best.hits-(next?.hits??0)>=2&&best.hits/tokens.length>=.12?best.lang:null;
}

/** True when post language is known and clearly different from the viewer's. */
export function isForeignLanguage(
  postLanguage: string | null | undefined,
  viewerLanguages: ReadonlyArray<string | null | undefined> | string | null | undefined,
): boolean {
  const post = normalizeLanguageTag(postLanguage);
  if (!post) return false;
  const viewer = Array.isArray(viewerLanguages)
    ? normalizeLanguageList(viewerLanguages)
    : normalizeLanguageList([viewerLanguages as string | null | undefined]);
  if (viewer.length === 0) return false;
  return !viewer.includes(post);
}

export function preferredLanguageFromNavigator(): string | null {
  if (typeof navigator === "undefined") return null;
  const candidates = [
    ...(Array.isArray(navigator.languages) ? navigator.languages : []),
    navigator.language,
  ];
  for (const c of candidates) {
    const n = normalizeLanguageTag(c);
    if (n) return n;
  }
  return null;
}

/* -------------------------------------------------------------------------- *
 * WHEN TO OFFER A TRANSLATION — the X-style rule
 *
 * A translation control on every post is noise: an English reader looking at
 * English posts gets a button that returns the same text, and a two-letter post
 * ("gm") gets one too because no detector can classify it. X offers the control
 * only when it is confident the post is in a language the reader does not read,
 * and that is the policy implemented here — one function, used by the web feed
 * and the native feed so the two cannot drift.
 *
 * WHY A SCRIPT FALLBACK
 *
 * `detectLanguage` deliberately returns null when the signal is weak (see the
 * note at the top of this file), and it has no profile for every script people
 * actually post in. A confident language is therefore not the only reason to
 * offer a translation: a Bengali or Korean post read by an English speaker is
 * obviously foreign even when no language tag is produced. Comparing scripts
 * catches those without inventing a language, and it can never fire for text
 * written in the reader's own script.
 * -------------------------------------------------------------------------- */

export type Script =
  | "latin" | "cyrillic" | "arabic" | "hebrew" | "greek" | "devanagari"
  | "bengali" | "gurmukhi" | "gujarati" | "tamil" | "telugu" | "kannada"
  | "malayalam" | "thai" | "ethiopic" | "hangul" | "japanese" | "han";

/** Ordered: kana before han (a Japanese sentence is mostly kanji + kana). */
const SCRIPT_RANGES: Array<{ script: Script; re: RegExp }> = [
  { script: "japanese", re: /[\u3040-\u30ff]/u },
  { script: "hangul", re: /[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/u },
  { script: "han", re: /[\u4e00-\u9fff\u3400-\u4dbf]/u },
  { script: "cyrillic", re: /[\u0400-\u04ff]/u },
  { script: "arabic", re: /[\u0600-\u06ff\u0750-\u077f\u08a0-\u08ff\ufb50-\ufdff\ufe70-\ufeff]/u },
  { script: "hebrew", re: /[\u0590-\u05ff]/u },
  { script: "greek", re: /[\u0370-\u03ff]/u },
  { script: "devanagari", re: /[\u0900-\u097f]/u },
  { script: "bengali", re: /[\u0980-\u09ff]/u },
  { script: "gurmukhi", re: /[\u0a00-\u0a7f]/u },
  { script: "gujarati", re: /[\u0a80-\u0aff]/u },
  { script: "tamil", re: /[\u0b80-\u0bff]/u },
  { script: "telugu", re: /[\u0c00-\u0c7f]/u },
  { script: "kannada", re: /[\u0c80-\u0cff]/u },
  { script: "malayalam", re: /[\u0d00-\u0d7f]/u },
  { script: "thai", re: /[\u0e00-\u0e7f]/u },
  { script: "ethiopic", re: /[\u1200-\u137f]/u },
  { script: "latin", re: /[A-Za-z\u00c0-\u024f\u1e00-\u1eff]/u },
];

/** The script a language is normally written in (primary subtag). */
const LANGUAGE_SCRIPTS: Record<string, Script> = {
  en: "latin", es: "latin", fr: "latin", pt: "latin", de: "latin", it: "latin",
  nl: "latin", pl: "latin", ro: "latin", sv: "latin", da: "latin", nb: "latin",
  no: "latin", fi: "latin", cs: "latin", sk: "latin", hu: "latin", hr: "latin",
  tr: "latin", id: "latin", ms: "latin", fil: "latin", tl: "latin", vi: "latin",
  sw: "latin", yo: "latin", ha: "latin", ig: "latin", af: "latin", sq: "latin",
  ru: "cyrillic", uk: "cyrillic", be: "cyrillic", bg: "cyrillic", sr: "cyrillic", mk: "cyrillic",
  ar: "arabic", fa: "arabic", ur: "arabic", ps: "arabic", ku: "arabic",
  he: "hebrew", yi: "hebrew",
  el: "greek",
  hi: "devanagari", mr: "devanagari", ne: "devanagari",
  bn: "bengali", pa: "gurmukhi", gu: "gujarati", ta: "tamil", te: "telugu",
  kn: "kannada", ml: "malayalam", th: "thai", am: "ethiopic",
  ko: "hangul", ja: "japanese", zh: "han", "zh-hans": "han", "zh-hant": "han",
};

/**
 * Tags that name the same language or script family. Filipino is officially
 * `fil`; posts and device locales still say `tl`. Treating them as different
 * made the feed offer a Filipino reader a translation of their own language.
 */
const LANGUAGE_EQUIVALENTS: Record<string, string> = { tl: "fil", iw: "he", in: "id", ji: "yi" };

/** The primary subtag with legacy codes folded onto the modern one. */
export function equivalentLanguage(tag: string | null | undefined): string | null {
  const primary = normalizeLanguageTag(tag);
  return primary ? LANGUAGE_EQUIVALENTS[primary] ?? primary : null;
}

/** The script a language tag is normally written in, or null when unknown. */
export function scriptForLanguage(tag: string | null | undefined): Script | null {
  const base = equivalentLanguage(tag);
  return base ? LANGUAGE_SCRIPTS[base] ?? null : null;
}

/**
 * The dominant script of a text: at least 3 letters and more than half of them
 * in that script. Mixed posts ("this is wild 日本") keep the script of the
 * majority, which is what the reader is being asked to translate.
 */
export function dominantScript(text: string | null | undefined): Script | null {
  const body = (text ?? "").replace(/https?:\/\/\S+/gi, " ").replace(/@[a-z0-9_.-]+/gi, " ");
  const letters = (body.match(/\p{L}/gu) ?? []).length;
  if (letters < 3) return null;
  let best: { script: Script; n: number } | null = null;
  for (const { script, re } of SCRIPT_RANGES) {
    const n = (body.match(new RegExp(re.source, "gu")) ?? []).length;
    if (!best || n > best.n) best = { script, n };
  }
  if (!best || best.n < 3 || best.n / letters <= 0.5) return null;
  return best.script;
}

/**
 * Should this post offer a translation to a reader who reads `viewerLanguages`?
 *
 * `true` only when the post is confidently in another language, or written in a
 * script the reader's languages do not use. Everything else — the reader's own
 * language, an unclassifiable two-word post, a post with no letters — gets no
 * control. Callers still decide whether the reader is allowed to translate at
 * all (sign-in); this is only the "is it worth offering" question.
 */
/**
 * Does a reader who reads `languages` read `tag`?
 *
 * `readableLanguage` compares primary subtags, which is right but strict: `tl`
 * and `fil`, `iw` and `he` are the same language under two tags, and a script
 * comparison is more forgiving than a tag comparison for `zh-Hans` readers.
 */
export function viewerReadsLanguage(
  tag: string | null | undefined,
  languages: ReadonlyArray<string | null | undefined>,
): boolean {
  const base = equivalentLanguage(tag);
  if (!base) return false;
  const script = scriptForLanguage(tag);
  return languages.some((candidate) => {
    if (equivalentLanguage(candidate) !== base) return false;
    const candidateScript = scriptForLanguage(candidate);
    return !script || !candidateScript || script === candidateScript;
  });
}

export function shouldOfferTranslation(
  body: string | null | undefined,
  detectedLanguage: string | null | undefined,
  viewerLanguages: ReadonlyArray<string | null | undefined> | string | null | undefined,
  minLetters = 8,
): boolean {
  const text = body ?? "";
  const letters = (text.match(/\p{L}/gu) ?? []).length;
  if (letters < minLetters) return false;

  const viewers = normalizeLanguageList(
    typeof viewerLanguages === "string" ? [viewerLanguages] : viewerLanguages ?? [],
  );
  if (viewers.length === 0) return false;

  const detected = normalizeLanguageTag(detectedLanguage) ?? detectLanguage(text);
  if (detected) return !viewerReadsLanguage(detected, viewers);

  /* No confident language: script comparison is the honest fallback. It can
     only ever say "these are written differently", never "this is Spanish". */
  const script = dominantScript(text);
  if (!script) return false;
  const viewerScripts = viewers.map(scriptForLanguage).filter((value): value is Script => Boolean(value));
  return viewerScripts.length > 0 && !viewerScripts.includes(script);
}
