import { clearFilterToken, dayStartIso, parseSearchQuery, type FeedFilterKey } from "./feedSearchFilters";

export function parsePremiumSearch(raw: string) {
  const tokens = raw.trim().slice(0, 100).match(/-?"[^"]*"|[^\s]+/gu) ?? [];
  const quoted = tokens.filter(token => /^-?"/.test(token));
  const ordinary = tokens.filter(token => !/^-?"/.test(token));
  const base = parseSearchQuery(ordinary.map(token => token.replace(/^after:/i, "since:").replace(/^before:/i, "until:")).join(" "));
  const before = ordinary.find(token => /^before:/i.test(token))?.slice(7);
  if (before && dayStartIso(before) && base.until) base.until = `${before}T00:00:00.000Z`;
  const phrases = quoted.filter(token => token.startsWith('"')).map(token => token.slice(1, -1).trim()).filter(Boolean).slice(0, 8);
  const words = base.text.split(/\s+/u).filter(Boolean);
  const excluded = [...words.filter(token => token.startsWith("-")).map(token => token.slice(1)),
    ...quoted.filter(token => token.startsWith('-"')).map(token => token.slice(2, -1).trim())].filter(Boolean).slice(0, 8);
  const positive = words.filter(token => !token.startsWith("-"));
  return { ...base, text: [...positive, ...phrases].join(" "), phrases, excluded,
    highlightTerms: [...phrases, ...positive].filter(term => !term.includes(":")) };
}
export function clearPremiumFilter(raw: string, key: FeedFilterKey): string {
  const clean = key === "since" ? raw.replace(/(^|\s)after:[^\s]+/gi, " ")
    : key === "until" ? raw.replace(/(^|\s)before:[^\s]+/gi, " ") : raw;
  return clearFilterToken(clean, key).trim();
}
/** Literal text spans, never HTML. Regex punctuation in a query is escaped. */
export function searchHighlightParts(text: string, terms: readonly string[]) {
  const words = [...new Set(terms.filter(Boolean))].sort((a, b) => b.length - a.length).slice(0, 8);
  if (!words.length) return [{ text, match: false }];
  const pattern = new RegExp(words.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "giu");
  const parts: { text: string; match: boolean }[] = [];
  let cursor = 0;
  for (const found of text.matchAll(pattern)) {
    const start = found.index!;
    if (start > cursor) parts.push({ text: text.slice(cursor, start), match: false });
    parts.push({ text: found[0], match: true }); cursor = start + found[0].length;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), match: false });
  return parts;
}
export function explicitSearchHandle(query: string): string | null {
  const clean = query.trim();
  const match = /^@([a-z0-9_.]{3,24})$/i.exec(clean) ?? /^https?:\/\/[^/]+\/u\/([a-z0-9_.]{3,24})\/?(?:\?.*)?$/i.exec(clean);
  return match?.[1]?.toLowerCase() ?? null;
}
