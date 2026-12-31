"use client";

import { useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  subscribeNavBadges,
  getNavBadges,
  getNavBadgesServerSnapshot,
} from "@/lib/nav/navBadges";
import NativeTabGlyph, { type NativeTabName } from "@/components/navigation/NativeTabGlyph";

/**
 * The primary dock — the phone app's tab bar, ported to the web.
 *
 * This is `whisper-native/app/(tabs)/_layout.tsx`'s `GlassTabBar`: one opaque,
 * full-bleed surface with a hairline top edge and five equal segments; a 22px
 * glyph over a 9px/700 label; the focused glyph filled with the brand ramp, its
 * label in the dock accent, and a 16×2.5 ramp indicator under it; the Whispers
 * tab resting on the app's ghost mark with its persistent activity dot; the
 * counted tabs carrying the solid pink chip.
 *
 * Three things are deliberately web-side, because the browser is not the phone:
 *
 *   - the segments are real `<Link>`s, so they prefetch, right-click and open in
 *     a new tab, and each carries `aria-current="page"`;
 *   - the focused segment swallows its own tap, which is what the native bar
 *     does (`if (!route || focused) return;`) — a tab never re-navigates onto
 *     itself;
 *   - the row is centred in an 80rem rail on wide displays; on a phone it is
 *     edge to edge, exactly like the device.
 *
 * The dock holds no state: thirteen pages each render their own copy, so the
 * badge counts, realtime subscriptions and presence handshake live in
 * `lib/nav/navBadges`, which outlives any single mount.
 */

type BadgeKey = "feed" | "whispersCombined";

type NavItem = {
  href: string;
  icon: NativeTabName;
  label: string;
  presenceDot: boolean;
  badge: BadgeKey | null;
  /** Whispers wears a persistent dot instead of a count — see below. */
  dot?: boolean;
};

const ITEMS: NavItem[] = [
  { href: "/dashboard", icon: "home", label: "Home", presenceDot: false, badge: null },
  { href: "/discover", icon: "discover", label: "Discover", presenceDot: true, badge: "feed" },
  /* Inbox merged into Whispers (segments Whispers | Inbox | Alerts);
     badge is all three combined. No Inbox dock icon. */
  { href: "/notifications", icon: "whispers", label: "Whispers", presenceDot: false, badge: "whispersCombined" },
  { href: "/profile", icon: "profile", label: "Profile", presenceDot: false, badge: null },
];

export default function BottomNavigation() {
  const pathname = usePathname();
  const badges = useSyncExternalStore(
    subscribeNavBadges,
    getNavBadges,
    getNavBadgesServerSnapshot
  );

  /* Resolved once per badge change rather than per item per render. */
  const counts = useMemo(
    () => ({ feed: badges.feed, whispersCombined: badges.whispers + badges.chats + badges.alerts }),
    [badges.feed, badges.whispers, badges.chats, badges.alerts]
  );

  return (
    <div className="app-tabbar-wrap pointer-events-none fixed inset-x-0 bottom-0 z-50">
      <nav aria-label="Primary navigation" className="app-tabbar pointer-events-auto">
        <div className="app-tabbar-row mx-auto grid w-full grid-cols-4 items-stretch">
          {ITEMS.map((item) => {
            const badge = item.badge ? counts[item.badge] : 0;
            const active =
              pathname.startsWith(item.href) ||
              (item.href === "/notifications" && pathname.startsWith("/inbox")) ||
              (item.href === "/discover" &&
                (pathname.startsWith("/friends") || pathname.startsWith("/active")));

            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch
                aria-current={active ? "page" : undefined}
                aria-label={badge > 0 ? `${item.label}, ${badge} unread` : item.label}
                onClick={(event) => {
                  /* The focused tab is inert, like the native one. */
                  if (active) event.preventDefault();
                }}
                className={`app-tabbar-item group relative flex min-w-0 flex-col items-center justify-center${
                  active ? " is-active" : ""
                }`}
              >
                <span className="app-tabbar-icon">
                  <NativeTabGlyph name={item.icon} active={active} size={22} />

                  {item.presenceDot && badges.friendOnline && (
                    <span className="app-tabbar-presence" aria-hidden="true" />
                  )}

                  {/* Always-on dot, not a count: the Whispers tab is where the
                      app's activity lands, and the spec keeps it lit. */}
                  {item.dot && <span className="app-tabbar-dot" aria-hidden="true" />}

                  {!item.dot && badge > 0 && (
                    <span className="app-tabbar-count notification-count" aria-hidden="true">
                      {badge > 9 ? "9+" : badge}
                    </span>
                  )}
                </span>

                <span className="app-tabbar-label truncate">{item.label}</span>

                <span className="app-tabbar-pill" aria-hidden="true" />
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
