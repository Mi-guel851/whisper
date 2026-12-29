"use client";

import Image from "next/image";
import Link from "next/link";
import DownloadAndroidButton from "./DownloadAndroidButton";

const legal = [
  { href: "/privacy", label: "Privacy" },
  { href: "/terms", label: "Terms" },
  { href: "/community-guidelines", label: "Guidelines" },
  { href: "/help-center", label: "Help" },
];

/**
 * The discovery pages, linked from every public page's footer.
 *
 * These exist so the questions people type — "anonymous messaging app", "how to
 * receive anonymous messages", "how to post anonymously" — land on a page that
 * answers them. A page nobody links to is a page crawlers treat as an orphan, so
 * the footer carries them rather than hiding them behind the sitemap.
 */
const learn = [
  { href: "/anonymous-messaging-app", label: "Anonymous messaging app" },
  { href: "/receive-anonymous-messages", label: "Receive anonymous messages" },
  { href: "/post-anonymously", label: "Post anonymously" },
];

export default function Footer() {
  return (
    <footer
      className="px-4 py-10 sm:px-8"
      style={{ borderTop: "1px solid var(--hairline)" }}
    >
      {/* One slim line for the native app — the loud offer already happened
          above; the footer only keeps the door open. */}
      <div className="mx-auto mb-8 flex max-w-7xl flex-col items-center gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.03] px-4 py-3.5 backdrop-blur sm:flex-row sm:justify-between">
        <p
          className="text-center text-xs font-semibold sm:text-left"
          style={{ color: "var(--bridge-text-muted)" }}
        >
          <span className="font-extrabold" style={{ color: "var(--bridge-text)" }}>
            Whisper for Android
          </span>{" "}
          — same whispers, instant push notifications.
        </p>
        <DownloadAndroidButton
          variant="ghost"
          size="sm"
          lockup="store"
          label="Download Android app — Get it on Google Play"
        />
      </div>
      <div className="mx-auto flex max-w-7xl flex-col items-center gap-6 md:flex-row md:justify-between">
        <div className="flex items-center gap-2.5">
          <Image src="/brand-mark.png" alt="" width={28} height={28} />
          <span
            className="font-bold"
            style={{ color: "var(--bridge-text)" }}
          >
            Whisper
          </span>
        </div>

        <nav
          aria-label="Learn about Whisper"
          className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2"
        >
          {learn.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="nav-link text-sm font-medium"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <nav className="flex flex-wrap items-center justify-center gap-x-6 gap-y-2">
          {legal.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="nav-link text-sm font-medium"
            >
              {item.label}
            </Link>
          ))}
        </nav>

        {/* Rendered client-side, so the year can't go stale in a static build.
            `suppressHydrationWarning` because a build that straddles New Year's
            would otherwise mismatch. */}
        <p
          className="text-sm"
          style={{ color: "var(--bridge-text-muted)" }}
          suppressHydrationWarning
        >
          © {new Date().getFullYear()} Whisper. Anonymous messaging, done right.
        </p>
      </div>
    </footer>
  );
}
