"use client";

import { useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  subscribeNavBadges,
  getNavBadges,
  getNavBadgesServerSnapshot,
} from "@/lib/nav/navBadges";
import BottomNavIcon, { type BottomNavIconName } from "@/components/navigation/BottomNavIcon";

/**
 * The bottom tab bar — a polished floating glass dock on mobile.
 *
 * The six destinations, route matching, realtime badges and persistent
 * Whispers dot are unchanged. Only the presentation is owned here: shared
 * dimensional glyphs, their active treatment, and the dock's touch targets.
 *
 * Thirteen pages each render their own copy of this rather than sharing one
 * from a layout, so it unmounts and remounts on every tab switch. It therefore
 * holds no state of its own: the badge counts, the realtime subscriptions and
 * the presence handshake all live in `lib/nav/navBadges`, which outlives any
 * single mount. Remounting this component costs a render and nothing else — no
 * queries, no channel joins, and no badges blanking to zero on the way in.
 *
 * Mobile uses an inset floating dock with safe-area clearance. The desktop
 * bottom navigation keeps its full-width footprint.
 */

/* Static shape, hoisted out of render. Only the badge numbers change.
   Whispers is deliberately not a counted badge any more: its tab wears a
   persistent dot, so the store's whispers count is read elsewhere (sidebar,
   topbar) and not here. */
type BadgeKey = "feed" | "chats";

type NavItem = {
  href: string;
  icon: BottomNavIconName;
  label: string;
  presenceDot: boolean;
  badge: BadgeKey | null;
  /** Whispers wears a persistent dot instead of a count — see below. */
  dot?: boolean;
};

const ITEMS: NavItem[] = [
  { href: "/dashboard", icon: "home", label: "Home", presenceDot: false, badge: null },
  { href: "/discover", icon: "discover", label: "Discover", presenceDot: true, badge: "feed" },
  { href: "/inbox", icon: "inbox", label: "Inbox", presenceDot: false, badge: "chats" },
  { href: "/notifications", icon: "whispers", label: "Whispers", presenceDot: false, badge: null, dot: true },
  { href: "/profile", icon: "profile", label: "Profile", presenceDot: false, badge: null },
  { href: "/premium", icon: "coins", label: "Coins", presenceDot: false, badge: null },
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
    () => ({ feed: badges.feed, chats: badges.chats }),
    [badges.feed, badges.chats]
  );

  return (
    <div className="app-tabbar-wrap pointer-events-none fixed inset-x-0 bottom-0 z-50">
      <nav aria-label="Primary navigation" className="app-tabbar pointer-events-auto">
        <div className="app-tabbar-row mx-auto grid w-full max-w-3xl grid-cols-6 items-stretch">
          {ITEMS.map((item) => {
            const badge = item.badge ? counts[item.badge] : 0;
            const active =
              pathname.startsWith(item.href) ||
              (item.href === "/discover" &&
                (pathname.startsWith("/friends") || pathname.startsWith("/active")));

            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch
                aria-current={active ? "page" : undefined}
                aria-label={badge > 0 ? `${item.label}, ${badge} unread` : item.label}
                className={`app-tabbar-item group relative flex min-w-0 flex-col items-center justify-center gap-1 px-1 pb-1.5 pt-2 text-[9px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px]${
                  active ? " is-active" : ""
                }`}
              >
                <span
                  className="app-tabbar-icon relative flex h-7 w-7 items-center justify-center"
                  data-nav-icon={item.icon}
                >
                  <BottomNavIcon name={item.icon} />

                  {item.presenceDot && badges.friendOnline && (
                    <span
                      className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 bg-green-400"
                      style={{ borderColor: "var(--theme-bg)" }}
                    />
                  )}

                  {/* Always-on dot, not a count: the Whispers tab is where the
                      app's activity lands, and the spec keeps it lit. */}
                  {item.dot && <span className="app-tabbar-dot" aria-hidden />}

                  {!item.dot && badge > 0 && (
                    <span className="app-tabbar-count" aria-hidden="true">
                      {badge > 9 ? "9+" : badge}
                    </span>
                  )}
                </span>

                <span className="app-tabbar-label truncate">
                  {item.label}
                </span>

                {/* The active marker remains decorative; active-state styling
                    is also carried by the dimensional icon housing. */}
                <span className="app-tabbar-pill" aria-hidden />
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
