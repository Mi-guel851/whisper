import type { MetadataRoute } from "next";

import { PLAY_STORE_READY, PLAY_STORE_URL } from "@/lib/appConfig";

/**
 * PWA MANIFEST.
 *
 * `id` and `start_url` are same-origin paths, so the manifest resolves against
 * whichever origin served it — `https://whi-sper.me` in production. Nothing in
 * here needs (or should contain) an absolute host: a hardcoded production
 * origin would make a preview install point its own shortcuts at production,
 * and would have to be edited again on the next domain move.
 *
 * Install identity is per-origin: a PWA installed from the old Vercel host is
 * a different app to the browser and does not migrate. That is expected — see
 * docs/DOMAIN-MIGRATION.md ("Browser storage and installed PWAs").
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Whisper — Anonymous Messaging",
    short_name: "Whisper",
    description: "Anonymous messages, honestly. Get your whisper link and see what people really think.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "portrait-primary",
    background_color: "#080812",
    theme_color: "#080812",
    lang: "en",
    dir: "ltr",
    categories: ["social", "communication"],
    /* The native app's own launcher icon (the same 1024px art whisper-native
       ships as `assets/icon.png`), not the ghost mascot. Google's search
       result, the installed PWA and every browser tab read this icon — the
       brand a searcher sees has to match the app they install. Two entries
       over the same file: the spec would allow the combined purpose
       "any maskable" in one entry, but the manifest route's types accept a
       single purpose each, and the artwork is full-bleed — it survives the
       maskable safe-zone crop as well as an unmasked "any" use. */
    /* Point Chrome at the native app ONLY when a real Play listing is
       configured; prefer_related_applications stays false so the PWA
       install offer is never hijacked by an unconfigured store link. */
    ...(PLAY_STORE_READY
      ? {
          related_applications: [
            { platform: "play", url: PLAY_STORE_URL, id: "com.whisper.app" },
          ],
          prefer_related_applications: false,
        }
      : {}),
    icons: [
      { src: "/icon.png", sizes: "1024x1024", type: "image/png", purpose: "any" },
      { src: "/icon.png", sizes: "1024x1024", type: "image/png", purpose: "maskable" },
    ],
  };
}
