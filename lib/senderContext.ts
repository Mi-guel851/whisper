/** Broad device/browser labels from a REQUEST-REPORTED user-agent. They are
 * not attested hardware or identity. Only the trusted send handler calls this
 * parser; the old client-side capture/IP endpoint is deliberately retired.
 * No raw user-agent string is written to Supabase. */
export type DeviceDescription = { device: string; browser: string };

/** The separator `app/notifications/page.tsx` splits `sender_device` on. */
export const DEVICE_SEPARATOR = " • ";

export function formatDevice(parts: DeviceDescription): string {
  return [parts.device, parts.browser].filter(Boolean).join(DEVICE_SEPARATOR);
}

/**
 * Device family and browser from a user-agent string.
 *
 * Order is load-bearing in both ladders and is the reason this is not a
 * one-liner:
 *
 *   - Android tablets must be tested before Android phones, because every
 *     Android UA contains "Android" and only phones contain "Mobile".
 *   - Samsung Internet, Edge and Opera all embed "Chrome" in their UA, so
 *     checking Chrome first would report all three as Chrome. Chrome must come
 *     last among the Chromium family.
 *   - Every Chromium UA also contains "Safari", so Safari must be last overall.
 *
 * `touchPoints` exists because of one case the string genuinely cannot answer:
 * Safari on iPadOS 13+ may report a Macintosh user-agent with no iPad token
 * and no "Mobile" token, so the UA reports Mac even when the hardware is iPad. `maxTouchPoints`
 * is the only signal that separates them, and it exists solely in the browser —
 * which is why it is a parameter rather than something read inside here. The
 * server omits it and calls such a device a Mac, because guessing would be worse
 * than being coarse on a fact somebody paid for.
 *
 * Returns human-readable names because they are shown verbatim to whoever paid
 * for the hint — "Android phone", not "Linux armv8l".
 */
export function describeUserAgent(
  ua: string | null | undefined,
  touchPoints?: number
): DeviceDescription {
  const agent = ua || "";

  let device = "Unknown Device";
  if (/\bAndroid\b/i.test(agent)) {
    device = /\bMobile\b/i.test(agent) ? "Android phone" : "Android tablet";
  } else if (/\biPhone\b/i.test(agent)) {
    device = "iPhone";
  } else if (/\biPad\b/i.test(agent)) {
    device = "iPad";
  } else if (/\biPod\b/i.test(agent)) {
    device = "iPod touch";
  } else if (/\bCrOS\b/i.test(agent)) {
    device = "Chromebook";
  } else if (/\bMacintosh\b/i.test(agent)) {
    /* A Mac reports at most one touch point; an iPad in desktop mode reports
       five. Without the hint this is a Mac, which is the honest answer to give
       when there is nothing in the request that says otherwise. */
    device = touchPoints && touchPoints > 1 ? "iPad" : "Mac computer";
  } else if (/\bWindows\b/i.test(agent)) {
    device = "Windows PC";
  } else if (/\bLinux\b/i.test(agent)) {
    device = "Linux device";
  }

  let browser = "Unknown Browser";
  /* `Edg/` desktop, `EdgA/` Android, `EdgiOS/` iOS, `Edge/` legacy EdgeHTML — one
     pattern for all four, and it has to run first because every modern Edge UA
     also contains "Chrome" and "Safari". */
  if (/\bEdge?(?:iOS|A)?\//i.test(agent)) browser = "Edge";
  else if (/SamsungBrowser/i.test(agent)) browser = "Samsung Internet";
  else if (/\bOPR\/|\bOPT\/|\bOpera\b/i.test(agent)) browser = "Opera";
  else if (/\bYaBrowser\b/i.test(agent)) browser = "Yandex";
  else if (/\bFocus\/|\bFxiOS\/|\bFirefox\//i.test(agent)) browser = "Firefox";
  else if (/\bChrome\/|\bCriOS\//i.test(agent)) browser = "Chrome";
  else if (/\bSafari\//i.test(agent)) browser = "Safari";

  return { device, browser };
}
