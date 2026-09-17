"use client";

import { useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  subscribeNavBadges,
  getNavBadges,
  getNavBadgesServerSnapshot,
} from "@/lib/nav/navBadges";
import { House, Compass, MessageCircle, User, Gem, type LucideIcon } from "lucide-react";

/**
 * The bottom tab bar.
 *
 * Full-bleed, X style: the bar runs edge to edge along the bottom of every
 * screen rather than floating as a detached pill. The surface is the app's own
 * nav lacquer (`--theme-nav-bg`) with a hairline top border, so it reads as
 * chrome, not content — and it inverts with the theme like everything else.
 *
 * Thirteen pages each render their own copy of this rather than sharing one
 * from a layout, so it unmounts and remounts on every tab switch. It therefore
 * holds no state of its own: the badge counts, the realtime subscriptions and
 * the presence handshake all live in `lib/nav/navBadges`, which outlives any
 * single mount. Remounting this component now costs a render and nothing else —
 * no queries, no channel joins, and no badges blanking to zero on the way in.
 *
 * Width behaviour: the *surface* is always full-bleed, but the *items* cap at
 * `max-w-3xl` on large screens — six tabs stretched across a 27-inch monitor
 * would be a hike, not a nav. On phones the row is the full width.
 */

/* Static shape, hoisted out of render. Only the badge numbers change. */
type BadgeKey = "feed" | "chats" | "whispers";

type NavItem = {
  href: string;
  /** `null` renders the ghost image instead of a stroke icon. */
  icon: LucideIcon | null;
  label: string;
  presenceDot: boolean;
  badge: BadgeKey | null;
};

const ITEMS: NavItem[] = [
  { href: "/dashboard", icon: House, label: "Home", presenceDot: false, badge: null },
  { href: "/discover", icon: Compass, label: "Discover", presenceDot: true, badge: "feed" },
  { href: "/inbox", icon: MessageCircle, label: "Inbox", presenceDot: false, badge: "chats" },
  { href: "/notifications", icon: null, label: "Whispers", presenceDot: false, badge: "whispers" },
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
    () => ({ feed: badges.feed, chats: badges.chats, whispers: badges.whispers }),
    [badges.feed, badges.chats, badges.whispers]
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
                className={`app-tabbar-item group relative flex min-w-0 flex-col items-center justify-center gap-0.5 px-1 pb-1 pt-2 text-[10px] font-bold transition duration-300 ease-out focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] active:scale-95${
                  active ? " is-active" : ""
                }`}
              >
                {/* The active marker: a short gradient bar above the icon, X's
                    filled-icon idea translated into Whisper's gradient voice. */}
                <span className="app-tabbar-marker" aria-hidden />
                <div
                  className="relative flex h-9 w-9 items-center justify-center rounded-2xl transition-all duration-300 ease-out"
                  style={{
                    background: active
                      ? "linear-gradient(135deg, var(--theme-accent-from), var(--theme-accent-to))"
                      : "transparent",
                    color: active ? "var(--theme-accent-contrast)" : "var(--theme-nav-inactive)",
                    boxShadow: active
                      ? "0 8px 22px color-mix(in srgb, var(--theme-accent-from) 32%, transparent)"
                      : undefined,
                  }}
                >
                  {Icon ? (
                    <Icon
                      size={20}
                      strokeWidth={active ? 2.6 : 2.1}
                      className="transition-colors duration-300"
                    />
                  ) : (
                    <Image
                      src="/ghost.png"
                      alt="Whispers"
                      width={20}
                      height={20}
                      className={`transition duration-300 ${active ? "drop-shadow" : "opacity-70 grayscale"}`}
                    />
                  )}

                  {item.presenceDot && badges.friendOnline && (
                    <span
                      className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border-2 bg-green-400"
                      style={{ borderColor: "var(--theme-nav-solid)" }}
                    />
                  )}

                  {badge > 0 && (
                    <span className="absolute -right-1.5 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-rose-500 px-1 text-[9px] font-black text-white shadow-lg shadow-rose-500/30">
                      {badge > 9 ? "9+" : badge}
                    </span>
                  )}
                </div>

                <span
                  className="app-tabbar-label truncate transition-colors duration-300"
                  style={{ color: active ? "var(--theme-nav-active-text)" : "var(--theme-nav-inactive)" }}
                >
                  {item.label}
                </span>
              </Link>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
