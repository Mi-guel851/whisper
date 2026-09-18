"use client";

import { useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  subscribeNavBadges,
  getNavBadges,
  getNavBadgesServerSnapshot,
} from "@/lib/nav/navBadges";
import { House, Compass, MessageCircle, User, Gem, Ghost, type LucideIcon } from "lucide-react";

/**
 * The bottom tab bar — a liquid glass dock.
 *
 * On phones the dock is full-bleed along the bottom edge: the dense chrome
 * glass the feed header uses (~86% film behind a real backdrop blur, a
 * specular top edge and a hairline border), so it reads as a physical sheet
 * over the page rather than flat paint, while nothing scrolling underneath
 * stays legible through it.
 *
 * On desktop (≥64rem) the same bar lifts off the edge into a floating,
 * centred pill — the Apple-dock silhouette — with the elevated glass film,
 * a full hairline border and a deep cast shadow. All six destinations, the
 * badge store and the active treatment survive the shape change; the active
 * tab swaps its 20x2px underline pill for a soft accent-tinted chip, which
 * reads as "lit" from every side inside a rounded dock.
 *
 * Each item is an 18px stroke icon over a 9px label inside a 44px tap target
 * (48px on the dock), and the Whispers tab keeps its red dot lit at all
 * times.
 *
 * Thirteen pages each render their own copy of this rather than sharing one
 * from a layout, so it unmounts and remounts on every tab switch. It therefore
 * holds no state of its own: the badge counts, the realtime subscriptions and
 * the presence handshake all live in `lib/nav/navBadges`, which outlives any
 * single mount. Remounting this component now costs a render and nothing else —
 * no queries, no channel joins, and no badges blanking to zero on the way in.
 *
 * Width behaviour: the dock caps at 46rem on large screens — six tabs
 * stretched across a 27-inch monitor would be a hike, not a nav. On phones
 * the row is the full width.
 */

/* Static shape, hoisted out of render. Only the badge numbers change.
   Whispers is deliberately not a counted badge any more: its tab wears a
   persistent dot, so the store's whispers count is read elsewhere (sidebar,
   topbar) and not here. */
type BadgeKey = "feed" | "chats";

type NavItem = {
  href: string;
  icon: LucideIcon;
  label: string;
  presenceDot: boolean;
  badge: BadgeKey | null;
  /** Whispers wears a persistent dot instead of a count — see below. */
  dot?: boolean;
};

const ITEMS: NavItem[] = [
  { href: "/dashboard", icon: House, label: "Home", presenceDot: false, badge: null },
  { href: "/discover", icon: Compass, label: "Discover", presenceDot: true, badge: "feed" },
  { href: "/inbox", icon: MessageCircle, label: "Inbox", presenceDot: false, badge: "chats" },
  { href: "/notifications", icon: Ghost, label: "Whispers", presenceDot: false, badge: null, dot: true },
  { href: "/profile", icon: User, label: "Profile", presenceDot: false, badge: null },
  { href: "/premium", icon: Gem, label: "Coins", presenceDot: false, badge: null },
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
            const Icon = item.icon;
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
                className={`app-tabbar-item group relative flex min-w-0 flex-col items-center justify-center gap-1 px-1 pb-1.5 pt-2 text-[9px] font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] active:scale-95${
                  active ? " is-active" : ""
                }`}
              >
                <span
                  className="app-tabbar-icon relative flex h-6 w-6 items-center justify-center"
                  style={{ color: active ? "var(--theme-accent-purple)" : "var(--theme-text-muted)" }}
                >
                  <Icon size={18} strokeWidth={active ? 2.4 : 2} aria-hidden />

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
                    <span className="app-tabbar-count">
                      {badge > 9 ? "9+" : badge}
                    </span>
                  )}
                </span>

                <span
                  className="app-tabbar-label truncate"
                  style={{ color: active ? "var(--theme-accent-purple)" : "var(--theme-text-muted)" }}
                >
                  {item.label}
                </span>

                {/* The active marker: a 20px gradient pill, centred under the
                    label — the underline the spec asks for, in brand voice. */}
                <span className="app-tabbar-pill" aria-hidden />
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
