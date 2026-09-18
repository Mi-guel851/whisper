/**
 * Guards for the Whisper Anonymous web app (the in-page 5-tab experience).
 *
 * The contract: the site's existing top navbar is rendered untouched, and all
 * of the tabbed experience lives in the content area below it — one
 * self-contained component + one scoped stylesheet, no reloads, no external
 * assets, hardcoded brand colors. Every assertion below pins one clause of
 * that contract so a future edit cannot quietly break it.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const [page, app, css, navbar] = await Promise.all([
  read("app/app/page.tsx"),
  read("components/webapp/WhisperWebApp.tsx"),
  read("components/webapp/whisper-webapp.css"),
  read("components/Navbar.tsx"),
]);

function ok(name, check) {
  assert.ok(check, name);
  console.log(`  ok   ${name}`);
}

console.log("the site navbar stays untouched above the content area");

ok(
  "the route renders the existing Navbar component",
  /import Navbar from "@\/components\/Navbar";/.test(page) && /<Navbar \/>/.test(page)
);
ok("the navbar file knows nothing about the web app", !/wwa-|WhisperWebApp/.test(navbar));
ok(
  "the tab experience is one self-contained component below the navbar",
  /import WhisperWebApp from "@\/components\/webapp\/WhisperWebApp";/.test(page) &&
    /<WhisperWebApp \/>/.test(page) &&
    page.lastIndexOf("<Navbar />") < page.lastIndexOf("<WhisperWebApp />")
);
ok(
  "the scoped stylesheet loads from the page, not from <head> or <nav>",
  /import "@\/components\/webapp\/whisper-webapp\.css";/.test(page)
);

console.log("\nall five tabs exist and switch with state, not reloads");

for (const label of ["Home", "Discover", "Inbox", "Whispers", "Coins"]) {
  ok(`the ${label} tab is in the tab bar`, new RegExp(`label: "${label}"`).test(app));
}
ok("tabs are real tabs with selected state", /role="tablist"/.test(app) && /aria-selected=/.test(app));
ok(
  "switching tabs is a state change — no links, no reloads",
  /const \[activeTab, setActiveTab\] = useState<TabId>/.test(app) &&
    /onClick=\{\(\) => switchTab\(tab\.id\)\}/.test(app)
);
ok("the Whispers tab always carries its red notification dot", /wwa-tab-dot/.test(app) && /wwa-tab-dot/.test(css));
ok(
  "the active tab is lilac text with a solid purple underline",
  /\.wwa-tab\.is-active \{[^}]*color: #a78bfa;[^}]*border-bottom: 2px solid #7c3aed;/.test(css)
);
ok(
  "switching tabs snaps the scroller back to the top",
  /scrollRef\.current\?\.scrollTo\(\{ top: 0 \}\)/.test(app)
);

console.log("\nthe Home tab carries its embedded preview surfaces");

for (const copy of [
  "Hey, Fonzie",
  "Your inbox is open — let the honest thoughts in.",
  "YOUR SPACE",
  "Open whispers",
  "Share link",
  "Whispers",
  "+5 this week",
  "Link views",
  "+0 today",
  "Post views",
  "+6 live",
  "Public feed",
  "View all",
  "For you",
  "Trending",
  "Discussed",
  "EmberShade.5553",
  "Anonymous · 18m",
  "FadedRaven.4510",
  "Anonymous · 17h",
  "ADVICE",
  "1,279,935",
  "Whisper Coins",
  "Buy more",
  "Transfer",
  "LIVE",
  "Public feed · whispers from across the app",
]) {
  ok(`home shows “${copy}”`, app.includes(copy));
}
ok("the hero greets first and the stats follow", app.indexOf("Hey, Fonzie") < app.indexOf("+5 this week"));
ok(
  "the explore strip toasts instead of navigating away",
  (app.match(/Opening Friends…/g) || []).length >= 1 && /Opening Whisper Games…/.test(app)
);
ok("hearts toggle fill and adjust the count", /toggleLike/.test(app) && /aria-pressed=/.test(app));

console.log("\nDiscover, Inbox, Whispers and Coins carry their specified copy");

for (const copy of [
  "Your world, expanded.",
  "Search people, topics, games…",
  "Whisper Games",
  "Connect, chat and discover new people.",
  "Play, have fun and win rewards.",
  "Contact support",
  "Help center",
  "Community guidelines",
  "Privacy policy",
  "Terms of service",
  "Your anonymous messages",
  "Someone sent you a whisper",
  "Tap to reveal",
  "A little curiosity starts here.",
  "whisper.app/u/fonzie",
  "Anonymous whisper",
  "Unlock hint −5 coins",
  "Reply",
  "Received",
  "Sent",
  "Public",
  "Activity this week",
  "received",
  "public posts",
  "PREMIUM WALLET",
  "Current balance",
  "Whisper Coins · hints, image sends, inbox access",
  "WHISPERS – 7YSK – EA2V – DVB1 – QCEP",
  "Copy address",
  "Copied!",
  "POPULAR",
  "Buy now",
  "Added!",
  "Charged via Paystack",
  "Wallet History",
  "4 of 20+",
  "Unlock hint",
  "Coin purchase",
  "−5",
  "+300",
  "₦1,000",
  "₦3,000",
  "₦5,000",
  "₦10,000",
]) {
  ok(`“${copy}” is rendered`, app.includes(copy));
}
ok(
  "the segmented control is a second state switch, not a second nav",
  /const \[segment, setSegment\] = useState<WhisperSegment>/.test(app)
);
ok("the reveal, copy and buy confirmations reset after 1.5s", (app.match(/1500/g) || []).length >= 3);

console.log("\nthe design system is hardcoded literals, never variables");

for (const literal of [
  "#7c3aed",
  "#db2777",
  "linear-gradient(135deg, #7c3aed, #db2777)",
  "#0a0a0f",
  "#0f0f1a",
  "#13131f",
  "#1e1e28",
  "#2a2a3a",
  "#ffffff",
  "#888888",
  "#555555",
  "#a78bfa",
  "#22c55e",
  "#ef4444",
  "linear-gradient(135deg, #eab308, #f97316)",
]) {
  ok(`the stylesheet hardcodes ${literal}`, css.includes(literal));
}
ok("no CSS variable sneaks in for a brand color", !/var\(--/.test(css));
ok("the tab bar owns its sticky, full-width chrome", /\.wwa-tabbar \{[^}]*position: sticky;[^}]*background: #0a0a0f;/.test(css));
ok(
  "tab switches fade and rise in 150ms",
  /@keyframes wwaFadeSlide/.test(css) && /\.wwa-panel \{[^}]*animation: wwaFadeSlide 150ms ease;/.test(css)
);
ok(
  "the tab content scrolls inside a hidden scrollbar",
  /\.wwa-scroll \{[^}]*overflow-y: auto;[^}]*scrollbar-width: none;/.test(css) &&
    /\.wwa-scroll::-webkit-scrollbar \{\s*display: none;\s*\}/.test(css)
);
ok("readability caps at a centered 900px", /max-width: 900px;/.test(css));
ok("grids collapse to one column below 600px", /@media \(max-width: 600px\)/.test(css));

console.log("\ntype never drops below 11px");

const fontSizes = [...css.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => Number(m[1]));
ok(`every font-size is >= 11px (found ${fontSizes.length} declarations)`, fontSizes.length > 0);
for (const size of fontSizes) {
  assert.ok(size >= 11, `font-size ${size}px is below the 11px floor`);
}
console.log(`  ok   smallest size is ${Math.min(...fontSizes)}px`);

console.log("\neverything is inline — no external assets or icon libraries");

ok(
  "no external asset URLs anywhere in the tab experience",
  !/(src|href)\s*=\s*["']https?:\/\//.test(app) &&
    !/url\(\s*["']?https?:\/\//.test(app) &&
    !/url\(\s*["']?https?:\/\//.test(css)
);
ok("no image elements — avatars are CSS gradients", !/<img|<Image/.test(app));
ok("no icon library imports", !/lucide|react-icons|@heroicons|font-awesome/i.test(app));
ok(
  "icons are inline stroke SVG at the specified weight",
  /stroke="currentColor"/.test(app) && /strokeWidth=\{1\.8\}/.test(app)
);

console.log("\nWEBAPP TABS GUARDS PASSED");
