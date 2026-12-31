"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { APP_STORE_READY, APP_STORE_URL, PLAY_STORE_READY, PLAY_STORE_URL } from "@/lib/appConfig";
import { isNativeShell } from "@/lib/useIsNativeApp";
import {
  BANNER_DISMISS_KEY,
  bannerDeepLink,
  mobilePlatform,
  shouldShowOpenInAppBanner,
  type MobilePlatform,
} from "@/shared/appLinkRouting";

/**
 * "OPEN IN APP" SMART BANNER — the X-style replacement for claiming
 * browsing surfaces in the OS link filter.
 *
 * `/u/<name>`, `/post/<id>`, `/people/<id>` and `/public-feed` stay on the
 * web when tapped in a mobile browser (only /post/ /chat/ /call/ are
 * claimed App Links); this banner OFFERs the app instead of hijacking the
 * navigation. Rules (pure logic in shared/appLinkRouting.ts, unit-tested):
 *
 *   - mobile browsers only (Android/iOS UA), never desktop;
 *   - never inside the Capacitor shell (already in the app);
 *   - never on auth / payment / admin surfaces;
 *   - dismissible, with a 7-day localStorage cooldown;
 *   - the button deep-links (Android intent:// with browser fallback to
 *     this page or the configured store; iOS whisper:// scheme with a
 *     timed store fallback only when a store URL is configured). No
 *     auto-redirect, ever: nothing happens without a tap.
 *
 * Colours are theme tokens only, so both dark themes hold AA: card surface
 * with primary/secondary text, and an inverted pill (theme text as fill,
 * accent-contrast as ink — white-on-black in mono, never invisible).
 */
export default function OpenInAppBanner() {
  const pathname = usePathname() ?? "";
  const [platform, setPlatform] = useState<MobilePlatform>(null);
  const fallbackTimer = useRef<number | null>(null);

  useEffect(() => {
    let dismissedAt: number | null = null;
    try {
      const raw = window.localStorage.getItem(BANNER_DISMISS_KEY);
      const parsed = raw ? Number(raw) : NaN;
      dismissedAt = Number.isFinite(parsed) ? parsed : null;
    } catch {
      /* Storage unavailable (private mode): show, dismissal just won't stick. */
    }
    const show = shouldShowOpenInAppBanner({
      pathname,
      userAgent: window.navigator.userAgent,
      isNativeShell: isNativeShell(),
      dismissedAt,
      now: Date.now(),
    });
    setPlatform(show ? mobilePlatform(window.navigator.userAgent) : null);
  }, [pathname]);

  useEffect(
    () => () => {
      if (fallbackTimer.current !== null) window.clearTimeout(fallbackTimer.current);
    },
    []
  );

  if (!platform) return null;

  const storeUrl =
    platform === "android"
      ? PLAY_STORE_READY
        ? PLAY_STORE_URL
        : null
      : APP_STORE_READY
        ? APP_STORE_URL
        : null;

  const dismiss = () => {
    try {
      window.localStorage.setItem(BANNER_DISMISS_KEY, String(Date.now()));
    } catch {
      /* See above. */
    }
    setPlatform(null);
  };

  const openApp = () => {
    const link = bannerDeepLink({
      platform,
      pathname,
      search: window.location.search,
      storeUrl,
    });
    if (platform === "ios" && storeUrl) {
      /* If the scheme opens the app this page is backgrounded and the
         timer is cleared on visibilitychange; if nothing happens the app
         is not installed and the store is the honest destination. */
      const onVisibility = () => {
        if (document.hidden && fallbackTimer.current !== null) {
          window.clearTimeout(fallbackTimer.current);
          fallbackTimer.current = null;
        }
        document.removeEventListener("visibilitychange", onVisibility);
      };
      document.addEventListener("visibilitychange", onVisibility);
      fallbackTimer.current = window.setTimeout(() => {
        document.removeEventListener("visibilitychange", onVisibility);
        if (!document.hidden) window.location.href = storeUrl;
      }, 1600);
    }
    window.location.href = link;
  };

  return (
    <div
      role="region"
      aria-label="Open in the Whisper app"
      data-open-in-app-banner=""
      style={{
        position: "fixed",
        top: "max(10px, env(safe-area-inset-top))",
        left: 10,
        right: 10,
        zIndex: 900,
        display: "flex",
        alignItems: "center",
        gap: 10,
        padding: "10px 10px 10px 14px",
        borderRadius: 18,
        background: "var(--theme-card)",
        border: "1px solid var(--theme-border-strong)",
        boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
        color: "var(--theme-text)",
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: 15, fontWeight: 700, lineHeight: 1.25 }}>
          Open in the Whisper app
        </p>
        <p
          style={{
            margin: "2px 0 0",
            fontSize: 13,
            lineHeight: 1.35,
            color: "var(--theme-text-secondary)",
          }}
        >
          Faster chats, calls and notifications.
        </p>
      </div>
      <button
        type="button"
        onClick={openApp}
        style={{
          flexShrink: 0,
          minHeight: 44,
          padding: "0 18px",
          borderRadius: 999,
          border: "none",
          background: "var(--theme-text)",
          color: "var(--theme-accent-contrast)",
          fontSize: 14,
          fontWeight: 700,
          cursor: "pointer",
        }}
      >
        Open app
      </button>
      <button
        type="button"
        onClick={dismiss}
        aria-label="Dismiss — stay on the website"
        style={{
          flexShrink: 0,
          width: 44,
          height: 44,
          borderRadius: 999,
          border: "none",
          background: "transparent",
          color: "var(--theme-text-secondary)",
          fontSize: 18,
          lineHeight: 1,
          cursor: "pointer",
        }}
      >
        ×
      </button>
    </div>
  );
}
