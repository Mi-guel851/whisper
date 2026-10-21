/** The deployed web origin (also used by the native shell). Never derive a public
 * share link from window.location: preview hosts and local WebViews are not
 * stable addresses, and the page's canonical URL must match the shared URL. */
const PRODUCTION_ORIGIN = "https://whisper-anonymous.vercel.app";

export function siteOrigin(): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) {
    try {
      const url = new URL(configured);
      if (
        url.protocol === "https:" &&
        url.hostname &&
        !url.username && !url.password &&
        (!url.port || url.port === "443") &&
        url.pathname === "/" && !url.search && !url.hash
      ) return url.origin;
    } catch {
      // An invalid configuration must not emit a javascript: or relative OG URL.
    }
  }
  return PRODUCTION_ORIGIN;
}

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
