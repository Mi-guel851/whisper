/** A share must lead to an individual anonymous inbox, never the app homepage. */
export function userShareUrl(value: string | null | undefined): string | null {
  try {
    const url = new URL(value?.trim() ?? "");
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || !/^\/u\/[^/]+\/?$/.test(url.pathname)) return null;
    url.search = "";
    url.hash = "";
    return url.href;
  } catch { return null; }
}
export function cardShareCaption(headline: string, destination: string): string {
  const url = userShareUrl(destination);
  if (!url) throw new Error("Your Whisper link is not ready. Set a username on your profile and try again.");
  return headline.includes(url) ? headline : `${headline.trim()}\n\n${url}`;
}
