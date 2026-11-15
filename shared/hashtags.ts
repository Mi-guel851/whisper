export type PostBodySegment =
  | { kind: "text"; text: string }
  | { kind: "hashtag"; tag: string; text: string }
  | { kind: "mention"; text: string };

/** Preserve the body verbatim; links and embedded word fragments stay text. */
export function parsePostBody(body: string): PostBodySegment[] {
  const segments: PostBodySegment[] = [];
  const token = /[\p{L}\p{M}\p{N}_]+/u;
  const pattern = /#[\p{L}\p{M}\p{N}_]{1,64}(?![\p{L}\p{M}\p{N}_])|@[\p{L}\p{M}\p{N}_.]{1,64}(?![\p{L}\p{M}\p{N}_.])/gu;
  let last = 0;
  for (const match of body.matchAll(pattern)) {
    const index = match.index!;
    const before = body.slice(0, index);
    const word = before.split(/\s/u).at(-1) ?? "";
    if ((index && token.test(body[index - 1])) || /(?:https?:\/\/|www\.)/i.test(word) || /[\/@]/.test(body[index - 1] ?? "")) continue;
    if (index > last) segments.push({ kind: "text", text: body.slice(last, index) });
    const text = match[0];
    segments.push(text[0] === "#" ? { kind: "hashtag", text, tag: text.slice(1).normalize("NFC").toLowerCase() } : { kind: "mention", text });
    last = index + text.length;
  }
  if (last < body.length) segments.push({ kind: "text", text: body.slice(last) });
  return segments;
}

export function extractHashtags(body: string): string[] {
  return [...new Set(parsePostBody(body).flatMap(part => part.kind === "hashtag" ? [part.tag] : []))];
}
