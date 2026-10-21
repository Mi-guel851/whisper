import { describeUserAgent } from "@/lib/senderContext";

/** Derived at SEND time, on the trusted web API host. No raw IP/UA leaves this
 * function or enters Supabase. Header values are not an IP geolocation service
 * unless the deployment operator has explicitly confirmed a Vercel edge ingress. */
export type WhisperObservation = {
  country: string | null;
  region: string | null;
  device: string | null;
  browser: string | null;
  location_source: "vercel-edge" | "unavailable";
  device_source: "request-user-agent" | "client-reported" | "unavailable";
};

function countryName(code: string | null): string | null {
  if (!code || !/^[A-Z]{2}$/i.test(code)) return null;
  const upper = code.toUpperCase();
  if (upper === "ZZ" || upper === "XX") return null;
  try {
    const name = new Intl.DisplayNames(["en"], { type: "region" }).of(upper);
    return name && name !== upper ? name : null;
  } catch { return null; }
}

export function observeWhisper(headers: Headers, nativePlatform: unknown): WhisperObservation {
  // x-vercel-ip-* values MUST be stamped/overwritten by the trusted ingress.
  // A dev server, reverse proxy or non-Vercel deployment must NOT accept these
  // client-forgeable HTTP headers as observations. Never trust X-Forwarded-For.
  const trustedEdge = process.env.VERCEL === "1" && process.env.WHISPER_TRUST_VERCEL_GEO === "1";
  const code = trustedEdge ? headers.get("x-vercel-ip-country")?.toUpperCase() ?? null : null;
  const country = countryName(code);
  const subdivision = trustedEdge ? headers.get("x-vercel-ip-country-region") : null;
  const region = country && code && subdivision && /^[A-Z0-9]{1,4}$/i.test(subdivision)
    ? `${code}-${subdivision.toUpperCase()}` : null;

  // The send client can only SELF-REPORT a broad OS family; this does not
  // authenticate a native app. The web UA is also client-reported. Label both
  // accordingly in the paid view, never promise identity verification.
  let device: string | null;
  let browser: string | null;
  let device_source: WhisperObservation["device_source"];
  if (nativePlatform === "ios" || nativePlatform === "android") {
    device = nativePlatform === "ios" ? "iOS device" : "Android device";
    browser = "App (reported)";
    device_source = "client-reported";
  } else {
    const parsed = describeUserAgent(headers.get("user-agent"));
    device = parsed.device === "Unknown Device" ? null : parsed.device;
    browser = parsed.browser === "Unknown Browser" ? null : parsed.browser;
    device_source = device || browser ? "request-user-agent" : "unavailable";
  }
  return {
    country,
    region,
    device,
    browser,
    location_source: country ? "vercel-edge" : "unavailable",
    device_source,
  };
}
