/**
 * PUBLIC POST URLS.
 *
 * The origin lives in `lib/siteUrl.ts` (canonical `https://whi-sper.me`,
 * `NEXT_PUBLIC_SITE_URL` override). These helpers only add the path shapes the
 * share cards, canonical tags and Open Graph tags need, so a post's shared URL
 * and its `<link rel="canonical">` are the same string by construction.
 *
 * Never derive a public share link from `window.location`: preview hosts and
 * local WebViews are not stable addresses, and the page's canonical URL must
 * match the shared URL.
 */
import { siteOrigin } from "./siteUrl";

export { siteOrigin };

export function publicPostUrl(id: string): string {
  return `${siteOrigin()}/post/${encodeURIComponent(id)}`;
}

export function publicPostPhotoUrl(id: string, version: string): string {
  // The image proxy is public ONLY for ordinary photos; it checks the live row
  // before serving private Storage/Cloudinary bytes. A version changes the URL
  // when the caption or primary image changes (social crawlers cache by URL).
  return `${siteOrigin()}/api/feed/photo?post=${encodeURIComponent(id)}&v=${version}`;
}

export function captionCardUrl(id: string, version: string): string {
  return `${siteOrigin()}/api/og/post/${encodeURIComponent(id)}?v=${version}`;
}
