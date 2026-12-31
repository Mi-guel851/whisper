"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState, useSyncExternalStore } from "react";
import { Contrast, MessageCircle, Moon, Search } from "lucide-react";

import Logo from "@/components/Logo";
import { generatedAvatarUrl } from "@/lib/generatedAvatar";
import {
  getNavBadges,
  getNavBadgesServerSnapshot,
  subscribeNavBadges,
} from "@/lib/nav/navBadges";
import { useTheme } from "@/components/ThemeProvider";
import type { DashboardProfile } from "./types";

function TopbarAction({
  href,
  label,
  count,
  onWarm,
  children,
}: {
  href: string;
  label: string;
  count: number;
  onWarm?: () => void;
  children: React.ReactNode;
}) {
  return (
    <Link href={href} prefetch className="dashboard-top-action" aria-label={label} onPointerDown={onWarm} onMouseEnter={onWarm}>
      {children}
      {count > 0 && <span className="notification-count">{count > 9 ? "9+" : count}</span>}
    </Link>
  );
}

export default function DashboardTopbar({ profile }: { profile: DashboardProfile }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const { resolvedTheme, toggleTheme } = useTheme();
  /* Warm the inbox route the moment the header mounts so the chat
     icon opens /inbox same-frame (rows paint cache-first there). */
  useEffect(() => { router.prefetch("/inbox"); }, [router]);
  const badges = useSyncExternalStore(
    subscribeNavBadges,
    getNavBadges,
    getNavBadgesServerSnapshot
  );

  /* The bar is opaque whether or not the page has moved — but once it has, it
     says so. `data-scrolled` is what turns the hairline into a lifted edge; the
     background itself never changes, so the hero can slide underneath without
     ever reading *through* the header (the report that started this: a scrolled
     dashboard showed the hero's eyebrow and streak chip through the bar). */
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const read = () => setScrolled(window.scrollY > 4);
    read();
    window.addEventListener("scroll", read, { passive: true });
    return () => window.removeEventListener("scroll", read);
  }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = query.trim();
    router.push(value ? `/feed-search?q=${encodeURIComponent(value)}` : "/feed-search");
  }

  return (
    <header className="dashboard-topbar" data-scrolled={scrolled ? "true" : "false"}>
      <Link href="/dashboard" className="dashboard-brand" aria-label="Whisper home">
        {/* The real Whisper asset stays consistent with the desktop sidebar;
            this slot no longer substitutes an inline SVG for the brand. */}
        <Logo compact showTagline={false} />
      </Link>

      <form id="dashboard-search" className="dashboard-global-search" role="search" onSubmit={submit}>
        <Search size={17} aria-hidden />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search whispers, topics…"
          aria-label="Search public whispers"
        />
        <kbd>Enter</kbd>
      </form>

      <div className="dashboard-top-actions">
        <button type="button" className="dashboard-top-action dashboard-search-toggle" aria-label="Search whispers" onClick={() => router.push("/feed-search")}>
          <Search size={18} />
        </button>
        <button type="button" className="dashboard-top-action dashboard-theme-toggle" onClick={toggleTheme} aria-label={`Use ${resolvedTheme === "mono" ? "dark coloured" : "black and white"} theme`}>
          {resolvedTheme === "mono" ? <Moon size={18} /> : <Contrast size={18} />}
        </button>
        {/* DM entry: opens /inbox instantly (prefetched above + on
            press-in). No bell here — alerts live under the Whispers
            nav tab's Alerts segment, whose badge already counts them.
            This icon's badge is the DM unread count. */}
        <TopbarAction href="/inbox" label="Open messages" count={badges.chats} onWarm={() => router.prefetch("/inbox")}>
          <MessageCircle size={18} />
        </TopbarAction>
        <Link href="/profile" className="dashboard-top-profile" aria-label="Open your profile">
          {/* Circular frame between the gradient ring and the photo: fixed
              square, clips its child, so the image can never escape the ring
              or dictate the container's size. */}
          <span className="dashboard-top-avatar">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={profile.avatar_url || generatedAvatarUrl(profile.id)} alt="" />
          </span>
        </Link>
      </div>
    </header>
  );
}
