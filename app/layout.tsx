import type { Metadata, Viewport } from "next";
import Script from "next/script";
import { siteOrigin } from "@/lib/postUrl";
import NextTopLoader from "nextjs-toploader";
import "./globals.css";
import ToastProvider from "@/components/ToastProvider";
import ThemeProvider from "@/components/ThemeProvider";
import NotificationProvider from "@/components/NotificationProvider";
import PushNotificationsProvider from "@/components/PushNotificationsProvider";
import ClickHaptics from "@/components/ClickHaptics";
import TypingSparks from "@/components/TypingSparks";
import AppUrlHandler from "@/components/AppUrlHandler";
import NativeShell from "@/components/NativeShell";
import ServiceWorkerRegistrar from "@/components/ServiceWorkerRegistrar";
import PageSnapshotter from "@/components/PageSnapshotter";
import OfflineHandler from "@/components/OfflineHandler";
import WhispersAiAssistant from "@/components/ai/WhispersAiAssistant";
import SocialFollowPrompt from "@/components/SocialFollowPrompt";
import AnnouncementPrompt from "@/components/AnnouncementPrompt";
import PremiumExpirationReminder from "@/components/membership/PremiumExpirationReminder";
import BanGate from "@/components/BanGate";
import PasswordChangeGate from "@/components/PasswordChangeGate";
import AdminDebugGate from "@/components/AdminDebugGate";
import CallSessionProvider from "@/components/calls/CallSessionProvider";
import SessionKeepAlive from "@/components/SessionKeepAlive";

/* Typography intentionally uses the native UI stack declared in globals.css.
   Pulling Inter from Google during `next build` made otherwise valid production
   builds depend on a third-party host being reachable; the native stack is
   instant, private, and has the same variable-weight support on modern devices. */

/* metadataBase resolves every relative OG/Twitter image path in the app. Left
   unset, Next falls back to http://localhost:3000 — so a profile link shared
   from production pointed the scraper at localhost and rendered no preview at
   all. Same env-var-with-fallback shape as app/u/[username]/layout.tsx. */
export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin()),
  title: "Whisper",
  description: "Anonymous Messaging App",
};

/* Next reads viewport only from its own export; a `viewport` key inside
   `metadata` is accepted by the type but then discarded, which is what the build
   warned about once per route. The values are unchanged — viewportFit "cover" is
   what lets the shell paint into the iOS safe areas, and the scale locks are what
   stop Android zooming the page when the chat input takes focus. */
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
            var pref = stored === "light" || stored === "dark" || stored === "mono" || stored === "system" ? stored : "dark";
            var resolved = pref === "system"
              ? (window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light")
              : pref;
            document.documentElement.dataset.themePreference = pref;
            document.documentElement.dataset.theme = resolved;
            document.documentElement.style.colorScheme = resolved === "light" ? "light" : "dark";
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
        <OfflineHandler />
        <AppUrlHandler />
        <NativeShell />
        <ServiceWorkerRegistrar />
        {/* Only static, public legal/help pages may be saved as offline HTML.
            Chat/profile snapshots could replay a revealed name after Hide. */}
        <PageSnapshotter />
        <ClickHaptics />
        {/* Both are delegated listeners on `document`, mounted once: taps get a
            haptic, keystrokes get caret sparks. Neither renders anything, and
            neither needs a single line of wiring in the 31 fields and hundreds of
            buttons they cover. */}
        <TypingSparks />
        <ThemeProvider>
          <ToastProvider>
            <NotificationProvider>
              <PushNotificationsProvider>
                {children}
                {/* Mounted here rather than per-page for two reasons: the
                    transcript has to survive a navigation, and it must sit
                    outside app/template.tsx so the route fade can't take its
                    fixed positioning with it. It renders nothing for signed-out
                    visitors and hides itself on the marketing, auth,
                    anonymous-send and chat routes. */}
                <WhispersAiAssistant />
                {/* Mounted alongside the assistant rather than on a page, because
                    "when users open the app" is not a route — a user can land on
                    /inbox, /premium or /dashboard, and putting this on one of them
                    would mean the daily prompt fires only for people whose habit
                    happens to start there. It renders nothing for signed-out
                    visitors, nothing on the marketing, auth, anonymous-send and
                    chat routes, and nothing at all until lib/socialLinks.ts has
                    real URLs in it. */}
                <SocialFollowPrompt />
                {/* The admin-published counterpart to the prompt above. Mounted
                    for the same reason — "when a user opens the app" is not a
                    route — and it renders nothing until an announcement is
                    actually live for this account. */}
                <AnnouncementPrompt />
                <PremiumExpirationReminder />
                {/* The voice call itself, not just its ring. Mounted here
                    because a call is not a route: it is found from every path
                    that can start one (live signaling, a `call` notification
                    row, a push tap, a cold start), the full-screen overlay is
                    enforced on every screen with no exceptions, and the call
                    keeps running while the user navigates — minimized into the
                    pill that floats over whichever page they land on. Renders
                    nothing at all until a call exists. */}
                <CallSessionProvider />
                <SessionKeepAlive />
              </PushNotificationsProvider>
            </NotificationProvider>
          </ToastProvider>
        </ThemeProvider>
        {/* Sets lib/safeErrorMessage's debug flag from the session: the two
            allowlisted admin accounts read real error text in toasts, error
            states and the error boundary; every other visitor gets the gated
            sentence. Renders nothing. */}
        <AdminDebugGate />
        {/* Outside the providers, alongside BanGate and for the same reason:
            an account holding an admin-issued temporary password must not be
            able to use the app behind this. It sits BELOW BanGate
            (z-[9500] vs z-[10000]) because an account that is both banned and
            flagged should be told about the ban — "change your password" over
            the top of "you have been restricted" would be a lie about which
            one matters. Renders nothing for everyone else. */}
        <PasswordChangeGate />
        {/* Outside the providers, last in the tree, and above everything they
            render: a banned account must not be able to interact with the app
            behind this, and must not see a toast claiming an action succeeded
            over the top of it. */}
        <BanGate />
      </body>
    </html>
  );
}
