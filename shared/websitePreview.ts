import { webLink } from "./textLinks";
export type WebsitePreview = { url: string; hostname: string; title: string; description: string };
const cache = new Map<string, { value: WebsitePreview | null; expires: number }>();
let active = 0;
/** User-initiated only. No images, HTML injection, prefetch, or unbounded cache. */
export async function requestWebsitePreview(url: string, endpoint: string, token: string, signal: AbortSignal): Promise<WebsitePreview | null> {
  if (!token || signal.aborted) return null;
  const key = `${endpoint}:${url}`, hit = cache.get(key);
  if (hit && hit.expires > Date.now()) { cache.delete(key); cache.set(key, hit); return hit.value; }
  if (active >= 2) return null;
  active++;
  try {
    const response = await fetch(`${endpoint}?url=${encodeURIComponent(url)}`, { signal, headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
    const data = response.ok ? await response.json() : null;
    const value: WebsitePreview | null = data && typeof data.title === 'string' && typeof data.description === 'string' && typeof data.hostname === 'string' && typeof data.url === 'string' && webLink(data.url) ? {url:data.url,hostname:data.hostname.slice(0,253),title:data.title.slice(0,160),description:data.description.slice(0,280)} : null;
    if (!signal.aborted && value) {
      cache.delete(key); cache.set(key, { value, expires: Date.now() + 600000 });
      while (cache.size > 64) cache.delete(cache.keys().next().value!);
    }
    return value;
  } finally { active--; }
}
