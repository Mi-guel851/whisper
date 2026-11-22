/** Public post translations only; never pass private chat or whisper text here. */
const cache = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
export function translatePublicPost(postId: string, body: string, language: string): Promise<string> {
  const key = JSON.stringify([postId, body, language]);
  const hit = cache.get(key);
  if (hit) return Promise.resolve(hit);
  const running = pending.get(key);
  if (running) return running;
  const request = (async () => {
    try {
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(body.slice(0, 500))}&langpair=auto|${encodeURIComponent(language)}`;
      const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) throw new Error("Translation unavailable");
      const result = await response.json() as { responseStatus?: number; responseData?: { translatedText?: string } };
      const text = result.responseData?.translatedText?.trim();
      if (result.responseStatus !== 200 || !text) throw new Error("Translation unavailable");
      cache.set(key, text);
      while (cache.size > 128) cache.delete(cache.keys().next().value!);
      return text;
    } finally { pending.delete(key); }
  })();
  pending.set(key, request);
  return request;
}
