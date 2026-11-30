import type { MetadataRoute } from "next";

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
    icons: [
      { src: "/icon.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
      { src: "/ghost.png", sizes: "512x512", type: "image/png", purpose: "any" },
    ],
  };
}
