export type TextLinkPart = { text: string; href?: string };
/** Plain text stays plain text. Only explicit web links and www domains open;
 * never interpret HTML, credentials, custom schemes, or adjacent word fragments. */
export function webLink(value: string): string | null {
  if (value.length > 2048 || /[\u0000-\u0020\u007f\\<>]/u.test(value)) return null;
  try {
    const url = new URL(/^www\./i.test(value) ? `https://${value}` : value);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !url.hostname.includes('.')) return null;
    return url.href;
  } catch { return null; }
}
export function textLinks(text: string): TextLinkPart[] {
  const parts: TextLinkPart[] = [];
  const regex = /(?:https?:\/\/|www\.)[^\s<>"'`]+/giu;
  let last = 0;
  for (const match of text.matchAll(regex)) {
    const index = match.index!;
    if (index && /[\p{L}\p{N}_@/:]/u.test(text[index - 1])) continue;
    if (match[0].length > 2048) continue;
    let candidate = match[0].replace(/[.,!?;:…。，、！？；：”’»]+$/u, '');
    const counts: Record<string, number> = {};
    for (const char of candidate) counts[char] = (counts[char] ?? 0) + 1;
    for (;;) {
      const tail = candidate.at(-1) ?? '';
      const open = ({ ')': '(', ']': '[', '}': '{' } as Record<string, string>)[tail];
      if (!open || (counts[tail] ?? 0) <= (counts[open] ?? 0)) break;
      counts[tail]--; candidate = candidate.slice(0,-1).replace(/[.,!?;:…。，、！？；：”’»]+$/u,'');
    }
    const href = webLink(candidate);
    if (!href) continue;
    if (index > last) parts.push({ text: text.slice(last,index) });
    parts.push({ text: candidate, href }); last = index + candidate.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
export function firstTextLink(text: string): string | null {
  return textLinks(text).find(part => part.href)?.href ?? null;
}
