import GlobalSpringMotion from "@/components/GlobalSpringMotion";
import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { siteOrigin } from "@/lib/postUrl";
import { SITE_DESCRIPTION, siteGraph } from "@/lib/seo";
import NextTopLoader from "nextjs-toploader";
import "./globals.css";
import "./requested-effects.css";
import "./live-chrome.css";
import AppExperienceBoundary from "@/components/AppExperienceBoundary";
import ToastProvider from "@/components/ToastProvider";
import ThemeProvider from "@/components/ThemeProvider";
import ClickHaptics from "@/components/ClickHaptics";
import TypingSparks from "@/components/TypingSparks";
import LanguagePreferenceSync from "@/components/LanguagePreferenceSync";
import OpenInAppBanner from "@/components/OpenInAppBanner";
import { APPLE_APP_ID } from "@/lib/appConfig";

/* Typography intentionally uses the native UI stack declared in globals.css.
   Pulling Inter from Google during `next build` made otherwise valid production
   builds depend on a third-party host being reachable; the native stack is
   instant, private, and has the same variable-weight support on modern devices. */

/* metadataBase resolves every relative OG/Twitter image path in the app. Left
   unset, Next falls back to http://localhost:3000 — so a profile link shared
   from production pointed the scraper at localhost and rendered no preview at
   all. The origin (canonical https://whi-sper.me, NEXT_PUBLIC_SITE_URL
   override) is defined once in lib/siteUrl.ts; this file only consumes it. */
export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  applicationName: "Whisper",
  /* A plain string, deliberately not a `template`. Segment metadata in this
     app already spells its own suffix ("… — Whisper", "Whisper | @name"), and
     a template would append a second brand to every shared card title. */
  title: "Whisper — Anonymous Messaging",
  /* The homepage's own metadata lives here because `app/page.tsx` is a client
     component and cannot export it. Every OTHER public page declares its own
     title, description and canonical through `lib/seo.ts` (`pageMetadata`);
     without that, each one inherited this canonical and told crawlers its real
     version was the homepage — which is how a site stays half-indexed. */
  description: SITE_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "Whisper",
    title: "Whisper — Anonymous Messaging",
    description: "Anonymous messages, honestly. Get your whisper link and see what people really think.",
    images: [{ url: "/og-image.png", width: 1200, height: 630, alt: "Whisper" }],
  },
  keywords: [
    "anonymous messaging app",
    "anonymous messages",
    "receive anonymous messages",
    "post anonymously",
    "anonymous questions",
    "Whisper",
  ],
  twitter: {
    card: "summary_large_image",
    title: "Whisper — Anonymous Messaging",
    description: "Anonymous messages, honestly. Get your whisper link and see what people really think.",
    images: ["/og-image.png"],
  },
  /* The signed-in product is not a search result: individual screens have no
     standalone value and some carry a username. The public landing page,
     profiles and shared posts declare their own policy explicitly. */
  robots: { index: true, follow: true },
  /* iOS native smart banner, ONLY when a real App Store id is configured
     (NEXT_PUBLIC_APPLE_APP_ID). An invented id would banner a stranger's
     app; unset means no tag at all. The in-page banner
     (components/OpenInAppBanner.tsx) covers Android and unconfigured iOS. */
  ...(APPLE_APP_ID
    ? { other: { "apple-itunes-app": `app-id=${APPLE_APP_ID}` } }
    : {}),
};

/* Next reads viewport only from its own export; a `viewport` key inside
   `metadata` is accepted by the type but then discarded, which is what the build
   warned about once per route. The values are unchanged — viewportFit "cover" is
   what lets the shell paint into the iOS safe areas, and the scale locks are what
   stop Android zooming the page when the chat input takes focus. */
/* Structured data: who this site is, in the form crawlers read — the site, the
   publisher, and the application itself (Live in `lib/seo.ts`, which is also
   what the discovery pages use for their own WebPage/FAQ/HowTo graphs).
   Absolute URLs come from the same canonical origin as metadataBase, so the new
   domain is described, never the retired one. */
export const viewport: Viewport = {
  themeColor: "#000000",
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
  viewportFit: "cover",
  /* Deliberately no `interactiveWidget` override. `resizes-content` would fix the
     Android keyboard for the chat composer, but it changes the layout viewport on
     all ~45 routes — every `position: fixed` bottom bar would rise to sit above
     the keyboard instead of hiding behind it. `lib/useViewportFrame` measures
     `visualViewport` instead, which shrinks under Chrome's default
     `resizes-visual` as well as under iOS, and only on the screens that opt in. */
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body>
        <script
          type="application/ld+json"
          // Static, server-built JSON (no user input) — safe to inject as-is.
          dangerouslySetInnerHTML={{ __html: JSON.stringify(siteGraph(siteOrigin())) }}
        />
        <GlobalSpringMotion>
        {/* Runs before first paint, which is the whole point: the stored
            preference has to be on <html> before the browser paints, or a
            light-theme user watches a dark screen repaint itself after
            hydration. This used to hardcode "dark" and ignore the preference
            entirely, so that flash happened on every single load.

            Kept deliberately dependency-free and inline — an import here would
            be a network round trip in front of the first paint. It mirrors
            STORAGE_KEY and the media query in components/ThemeProvider.tsx;
            the two must stay in step. */}
        <Script id="theme-init" strategy="beforeInteractive">{`
          try {
            var stored = localStorage.getItem("whisper-theme");
            /* The stored value belongs to the DEVICE, so it paints whether or not
               somebody is signed in. This is as far back as the reported bug went:
               the rule used to be "logged-out is ALWAYS dark", gated on finding an
               sb-*-auth-token key by scanning every localStorage entry on the way
               to the first paint — which both cost the scan and threw a chosen
               theme away on the sign-in screen, before React had even loaded. The
               scan is gone: a preference that survives sign-out cannot also
               depend on a session, and dark remains only what a device that was
               never asked shows. */
            /* Two dark themes only: legacy light/system migrate to dark. */
            var pref = stored === "mono" ? "mono" : "dark";
            if (stored !== pref) { try { localStorage.setItem("whisper-theme", pref); } catch {} }
            document.documentElement.dataset.themePreference = pref;
            document.documentElement.dataset.theme = pref;
            document.documentElement.style.colorScheme = "dark";
          } catch {}

          /* Inside the Capacitor shell, mark the document before the first
             paint. The app's landing page is this same web build, so its
             "download the app" CTAs would otherwise be rendered, hydrated and
             then removed — a visible flash of an offer to download the thing
             the user is already holding. globals.css hides
             [data-download-app] under this class; React (lib/useIsNativeApp.ts)
             then removes them from the DOM for real. */
          try {
            var cap = window.Capacitor;
            var byBridge = !!(cap && typeof cap.isNativePlatform === "function" && cap.isNativePlatform());
            /* The shell sets this user agent (android/app capacitor.config.ts,
               overrideUserAgent) and it is readable from the very first tick,
               while the bridge object depends on injection timing. Either one
               means the app. */
            var byUserAgent = (navigator.userAgent || "").indexOf("WhisperApp/") !== -1;
            if (byBridge || byUserAgent) {
              document.documentElement.classList.add("is-native-app");
              document.documentElement.dataset.nativeApp = "true";
            }
          } catch {}
        `}</Script>
        {/* Paystack's inline.js is NOT loaded here. `window.PaystackPop` is read
            in exactly one place — app/premium/page.tsx — so mounting the script
            in the root layout meant every one of the app's ~48 routes fetched,
            parsed and executed a third-party payment SDK that all but one of
            them never calls. It now loads on /premium itself. */}
        {/* Departure feedback for navigations. The arrival fade lives in
            app/template.tsx; between them a route change is never silent.
            `showSpinner` off — the bar alone is enough, and the corner spinner
            collides with the chat header on mobile. */}
        <NextTopLoader
          color="var(--theme-accent-purple)"
          height={2}
          shadow={false}
          showSpinner={false}
          speed={260}
          easing="cubic-bezier(0.22, 1, 0.36, 1)"
          zIndex={2000}
        />
        <ClickHaptics />
        <LanguagePreferenceSync />
        {/* Both are delegated listeners on `document`, mounted once: taps get a
            haptic, keystrokes get caret sparks. Neither renders anything, and
            neither needs a single line of wiring in the 31 fields and hundreds of
            buttons they cover. */}
        <TypingSparks />
        <ThemeProvider>
          <OpenInAppBanner />
          <ToastProvider>
            <AppExperienceBoundary>{children}</AppExperienceBoundary>
          </ToastProvider>
        </ThemeProvider>
      </GlobalSpringMotion>
      </body>
    </html>
  );
}


