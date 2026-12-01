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

console.log("\nall four tabs exist and switch with state, not reloads");

for (const label of ["Home", "Discover", "Inbox", "Whispers"]) {
  ok(`the ${label} tab is in the tab bar`, new RegExp(`label: "${label}"`).test(app));
}
/* Coins left the bar (§4): the panel stays, but the nav has no slot for it —
   it opens from the profile's coin strip. */
ok("Coins is no longer a tab in the bar", !/label: "Coins"/.test(app));
ok("the coins panel still exists and is reached from the profile strip",
  /activeTab === "coins"/.test(app) && /onClick=\{\(\) => switchTab\("coins"\)\}/.test(app));
ok("tabs are real tabs with selected state", /role="tablist"/.test(app) && /aria-selected=/.test(app));
ok(
  "switching tabs is a state change — no links, no reloads",
  /const \[activeTab, setActiveTab\] = useState<TabId>/.test(app) &&
    /onClick=\{\(\) => switchTab\(tab\.id\)\}/.test(app)
);
ok("the Whispers tab always carries its red notification dot", /wwa-tab-dot/.test(app) && /wwa-tab-dot/.test(css));
/* The premium pass moved the tab row from a text-only sticky bar under the site
   navbar to a real bottom navigation: icon over label, 44px tap targets, and a
   2px x 20px gradient pill under the active tab instead of a full-width
   underline. These three assertions encode that contract. */
ok(
  "the active tab is lilac and its marker is a 2px x 20px gradient pill",
  /\.wwa-tab\.is-active \{[^}]*color: #a78bfa;/.test(css) &&
    /\.wwa-tab-pill \{[^}]*width: 20px;[^}]*height: 2px;[^}]*linear-gradient\(90deg, #22d3ee, #3b82f6, #a855f7\);/.test(css) &&
    /\.wwa-tab\.is-active \.wwa-tab-pill \{\s*opacity: 1;\s*\}/.test(css)
);
ok(
  "each tab is an icon over a 9px label with a 48px minimum tap target",
  /<span className="wwa-tab-icon">/.test(app) &&
    /<span className="wwa-tab-label">\{tab\.label\}<\/span>/.test(app) &&
    /\.wwa-tab \{[^}]*min-height: 48px;[^}]*font-size: 9px;/.test(css)
);
ok(
  "the bar is bottom chrome: app background, hairline top border, safe-area padding",
  /\.wwa-tabbar \{[^}]*background: #0a0a0f;[^}]*border-top: 0\.5px solid #1e1e28;/.test(css) &&
    /\.wwa-tabbar \{[^}]*padding: 5px 8px calc\(14px \+ env\(safe-area-inset-bottom, 0px\)\);/.test(css) &&
    /\.wwa-tab \{[^}]*transition: color 150ms ease, background-color 150ms ease, border-color 150ms ease;/.test(css)
);
ok(
  "the app bar is 52px, flat app background, hairline underline, no blur",
  /\.wwa-navbar \{[^}]*height: 52px;[^}]*background: #0a0a0f;[^}]*border-bottom: 0\.5px solid #1e1e28;/.test(css) &&
    !/backdrop-filter/.test(css)
);
ok(
  "the logo is a gradient mark with an inline ghost glyph beside the wordmark",
  /<span className="wwa-logo" aria-hidden="true">\s*<WwaIcon name="ghost" size=\{16\} \/>/.test(app) &&
    /\.wwa-logo \{[^}]*background: linear-gradient\(135deg, #22d3ee, #3b82f6, #a855f7\);/.test(css) &&
    /<span className="wwa-wordmark">Whisper<\/span>/.test(app)
);
ok(
  "the app bar carries search, bell and avatar spaced 14px apart",
  /wwa-nav-actions \{[^}]*gap: 14px;/.test(css) &&
    /name="search" size=\{18\}/.test(app) &&
    /name="bell" size=\{18\}/.test(app) &&
    /className="wwa-nav-avatar"/.test(app)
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
  "Whispers from across the app, live right now.",
  "YOUR SPACE",
  "Wallet Address",
  "via Paystack",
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
  /* Written as the entity the JSX source carries, because this guard reads the
     raw file: the card is one line tall, so the copy was shortened to fit. */
  "Connect, chat &amp; meet new friends.",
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
  "whi-sper.me/u/fonzie",
  "Anonymous whisper",
  "Unlock hint −40 coins",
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
  "Copied ✓",
  "No whispers yet",
  "Share my link",
  "POPULAR",
  "Buy now",
  "Added ✓",
  "Charged via Paystack",
  "Wallet History",
  "4 of 20+",
  "Unlock hint",
  "Coin purchase",
  "−40",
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
/* Copy confirmations hold for 1.5s; the buy button's "Added ✓" receipt for
   1.2s — both per the interaction spec. */
ok("copy confirmations reset after 1.5s", (app.match(/1500/g) || []).length >= 2);
ok("the buy confirmation resets after 1.2s", /\[pack\.id\]: false \}\)\), 1200\);/.test(app));

console.log("\nthe design system is hardcoded literals, never variables");

for (const literal of [
  "#22d3ee",
  "#3b82f6",
  "#a855f7",
  "linear-gradient(135deg, #22d3ee, #3b82f6, #a855f7)",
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
/* The bar is no longer sticky chrome at the top of the scroller — it is the
   shell's bottom navigation, a flex sibling of the scroller (asserted above),
   so it can never cut content off. */
ok(
  "the tab bar is shell chrome, not an overlay",
  /\.wwa-tabbar \{[^}]*flex: none;[^}]*z-index: 30;/.test(css) &&
    /\.wwa-panels \{[^}]*padding-bottom: 28px;/.test(css)
);
ok(
  "tab switches fade and rise 4px in 150ms",
  /@keyframes wwaFadeSlide \{\s*from \{\s*opacity: 0;\s*transform: translateY\(4px\);/.test(css) &&
    /\.wwa-panel \{[^}]*animation: wwaFadeSlide 150ms ease;/.test(css)
);
ok(
  "feed filters fade their content in 100ms",
  /@keyframes wwaFeedIn/.test(css) &&
    /\.wwa-feed-list \{[^}]*animation: wwaFeedIn 100ms ease;/.test(css) &&
    /<div className="wwa-feed-list" key=\{feedFilter\}>/.test(app)
);
ok(
  "the glow orbs are inert and painted beneath the card content",
  (app.match(/className="wwa-(hero|wallet)-orb/g) || []).length === 4 &&
    new RegExp("\\.wwa-(hero|wallet)-orb \\{[^}]*pointer-events: none;").test(css) &&
    /\.wwa-hero-orb \{[^}]*z-index: 0;/.test(css) &&
    /\.wwa-hero-inner \{[^}]*z-index: 1;/.test(css) &&
    /\.wwa-wallet-orb \{[^}]*z-index: 0;/.test(css) &&
    /\.wwa-wallet-inner \{[^}]*z-index: 1;/.test(css)
);
ok(
  "the live badges pulse at 1.5s",
  /animation: wwaPulse 1\.5s ease infinite;/.test(css)
);
ok(
  "the POPULAR pack is a 1px brand border on the darkest surface",
  /\.wwa-pack\.is-popular \{[^}]*border: 1px solid #7c3aed;[^}]*background: #12091f;/.test(css) &&
    /border-radius: 0 14px 0 14px;/.test(css)
);
ok(
  "cards step their border up on hover, 150ms",
  /\.wwa-card \{[^}]*transition: border-color 150ms ease;/.test(css) &&
    (css.match(/border-color: #2a2a3a;/g) || []).length >= 5
);
ok(
  "the tab content scrolls inside a hidden scrollbar",
  /\.wwa-scroll \{[^}]*overflow-y: auto;[^}]*scrollbar-width: none;/.test(css) &&
    /\.wwa-scroll::-webkit-scrollbar \{\s*display: none;\s*\}/.test(css)
);
ok("readability caps at a centered 900px", /max-width: 900px;/.test(css));
ok("narrow screens get their own tuning block", /@media \(max-width: 600px\)/.test(css) && /\.wwa-page \{\s*padding-top: 88px;/.test(css));

/* The premium pass introduces 9-10px type for micro-labels, uppercase section
   labels and timestamps — the sizes the spec calls for. Body copy does not
   move: it stays at 13px and above. Both halves of that rule are asserted. */
console.log("\n9px micro-labels, but body copy never drops below 13px");

const fontSizes = [...css.matchAll(/font-size:\s*([\d.]+)px/g)].map((m) => Number(m[1]));
ok(`every font-size is >= 9px (found ${fontSizes.length} declarations)`, fontSizes.length > 0);
for (const size of fontSizes) {
  assert.ok(size >= 9, `font-size ${size}px is below the 9px micro-label floor`);
}
console.log(`  ok   smallest size is ${Math.min(...fontSizes)}px`);

for (const [selector, floor] of [
  [".wwa-post-body", 13],
  [".wwa-whisper-preview-line", 13],
  [".wwa-sent-text", 13],
  [".wwa-whisper-revealed", 13],
  [".wwa-feature-title", 14],
  [".wwa-tap-title", 13],
  [".wwa-pack-amount", 22],
  [".wwa-wallet-balance", 34],
  [".wwa-hero-title", 26],
  [".wwa-search input", 13],
]) {
  const block = new RegExp(`\\${selector.replace(".", "")} \\{[^}]*font-size: ([\\d.]+)px;`);
  const match = css.match(new RegExp(`${selector.replace(/[.]/g, "\\.")} \\{[^}]*font-size: ([\\d.]+)px;`));
  assert.ok(match, `${selector} declares a font-size`);
  assert.ok(
    Number(match[1]) >= floor,
    `${selector} is ${match[1]}px, below its ${floor}px floor`
  );
}
console.log("  ok   every reading-surface selector holds its floor");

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

console.log("\nDISCOVER LEADS WITH THE PUBLIC FEED, ON BOTH PLATFORMS");

/* THE ORDER IS THE DESIGN (2026-11-18). Discover is the tab that decides what a
   new account opens first, and the feed is what Whisper is — so `Public Feed`
   leads the Featured rail, then `Friends`, then `Whisper Games`, on the site
   and in the app. Both lists are static, so the pin is the literal order of the
   three titles; a reorder is a product decision and should have to edit this
   test to happen. */
const [webDiscover, nativeDiscover] = await Promise.all([
  read("app/discover/page.tsx"),
  read("whisper-native/app/(tabs)/discover.tsx"),
]);

function tileOrder(source) {
  const start = source.indexOf("HERO_TILES");
  const block = source.slice(start, source.indexOf("];", start));
  return [...block.matchAll(/title:\s*"([^"]+)"/g)].map((match) => match[1]);
}

const expected = ["Public Feed", "Friends", "Whisper Games"];
assert.deepEqual(tileOrder(webDiscover), expected, "web Featured rail order");
assert.deepEqual(tileOrder(nativeDiscover), expected, "native Featured rail order");
console.log("  ok   Public Feed leads the Featured rail on both platforms");

/* One source for the rail's copy: the native tiles say what the web tiles say,
   so a phone cannot describe a screen the site describes differently. */
const webCopy = [...webDiscover.matchAll(/desc:\s*"([^"]+)"/g)].map((m) => m[1]);
const nativeCopy = [...nativeDiscover.matchAll(/desc:\s*"([^"]+)"/g)].map((m) => m[1]);
for (const line of webCopy) {
  assert.ok(nativeCopy.includes(line), `native Featured copy includes "${line}"`);
}
console.log("  ok   every Featured description matches the site");

console.log("\nWEBAPP TABS GUARDS PASSED");
