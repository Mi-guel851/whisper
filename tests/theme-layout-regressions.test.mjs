import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");
const withoutComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

const [
  css,
  inbox,
  bottomNavigation,
  dashboardTopbar,
  feedMenu,
  profileContent,
  profilePage,
] = await Promise.all([
  read("app/globals.css"),
  read("components/inbox/InboxScreen.tsx"),
  read("components/BottomNavigation.tsx"),
  read("components/dashboard/DashboardTopbar.tsx"),
  read("components/feed/FeedPostMenu.tsx"),
  read("components/profile/ProfileContent.tsx"),
  read("app/profile/page.tsx"),
]);

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

console.log("theme and responsive-layout regressions");

ok(
  "dashboard topbar renders the normal Whisper logo instead of the SVG mark",
  dashboardTopbar.includes('import Logo from "@/components/Logo"') &&
    dashboardTopbar.includes("<Logo compact showTagline={false} />") &&
    !withoutComments(dashboardTopbar).includes("LogoMark")
);

ok(
  "bottom navigation stays full-width and does not move the whole tab on press",
  css.includes(".app-tabbar-row {\n  max-width: 80rem;") &&
    !css.includes("max-width: 46rem") &&
    !bottomNavigation.includes("active:scale-95") &&
    css.includes(".app-tabbar-item:active .app-tabbar-icon")
);

ok(
  "desktop inbox owns a fixed viewport with separate list and preview scrollports",
  ["inbox-page", "inbox-workspace", "inbox-list-scroll", "inbox-preview-slot"].every((name) =>
    inbox.includes(name)
  ) &&
    /@media \(min-width: 64rem\)[\s\S]*?\.inbox-page \{[\s\S]*?overflow: hidden;/.test(css) &&
    /\.inbox-list-scroll \{[\s\S]*?overflow-y: auto;[\s\S]*?overscroll-behavior: contain;/.test(css) &&
    /\.inbox-preview-thread \{[\s\S]*?overflow-y: auto;[\s\S]*?overscroll-behavior: contain;/.test(css)
);

ok(
  "post menu follows the explicit app theme without OS dark-mode utilities",
  !withoutComments(feedMenu).includes("dark:") &&
    feedMenu.includes("feed-post-menu-sheet") &&
    feedMenu.includes('role="dialog"') &&
    css.includes(".feed-post-menu-icon")
);

ok(
  "profile content uses semantic surfaces and reads as one column",
  /* The 2026-10-27 timeline redesign replaced the two-column gallery with a
     single-column reading timeline; only the media tab keeps a grid. */
  profileContent.includes('background: "var(--theme-card)"') &&
    profileContent.includes('color: "var(--theme-text)"') &&
    profileContent.includes('className="profile-timeline mt-2 flex flex-col"') &&
    profileContent.includes("grid grid-cols-3 gap-1.5") &&
    !profileContent.includes("grid-cols-2") &&
    profilePage.includes("max-w-7xl")
);

ok(
  "public feed uses the available desktop canvas",
  css.includes("--feed-column-max: clamp(64rem, 88vw, 90rem)")
);

ok(
  "white-opacity utilities resolve to theme ink while dark islands opt back into white",
  css.includes(".text-white\\/60 { color: var(--bridge-text-muted) !important; }") &&
    css.includes('.call-surface,\n[data-surface="dark"]')
);

console.log("\nTHEME + LAYOUT GUARDS PASSED");
