/**
 * The native Home tab is the web `/dashboard`, read from the web sources.
 *
 * `whisper-native/tests/home-parity.test.mjs` pins the native side on its own.
 * This guard closes the loop the other way round: it walks the web dashboard's
 * own components, harvests every piece of static copy they render, and requires
 * the native home to carry it — same words, allowing only for casing (the web
 * uppercases several labels in CSS) and for the line breaks JSX introduces.
 *
 * So a copy edit on either side of the port fails here until both sides move
 * together, which is the whole point of a parity guard.
 *
 * Mapped surface by surface (2026-10 redesign):
 *
 *   AnonymousLinkHero   → AnonymousLinkHero + StreakChip + QRCodeSheet
 *   HomeStatsRow        → HomeStatsRow
 *   PublicFeedComposeBar→ PublicFeedComposeBar
 *   dashboard/page.tsx  → the home screen's own section headings
 *   PublicFeedPreview   → the home preview list + AppHomePostCard
 *   DashboardRightRail  → AppHomeRail (premium · people)
 *   DiscoverPeopleCard  → AppHomeRail (people)
 *   RecentMessages      → AppHomeDetails (activity panel)
 *   DailyWhisperCard    → AppHomeDetails (daily prompt)
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

let passed = 0;
function ok(name) {
  passed += 1;
  console.log(`  ok   ${name}`);
}

/* Every JSX text node with at least two words: interpolations and attribute
   values are skipped, so only copy a human reads is compared. */
function copyIn(source) {
  const found = new Set();
  for (const match of source.matchAll(/>([A-Za-z][^<>{}]{2,80}?)\s*</g)) {
    const text = match[1].replace(/\s+/g, " ").trim();
    if (text.split(" ").length < 2) continue;
    found.add(text);
  }
  return [...found];
}

/* Casing and punctuation are the only latitude: the web transforms some labels
   with CSS and JSX can split one sentence across several text nodes. */
function carries(nativeSource, phrase) {
  const words = phrase.split(/\s+/).map((word) => word.replace(/[.*+?^${}()|[\\]\\\\]/g, "\\$&"));
  const pattern = new RegExp(words.join("[^A-Za-z0-9]{0,24}"), "i");
  return pattern.test(nativeSource);
}

const web = {
  hero: await read("components/dashboard/AnonymousLinkHero.tsx"),
  stats: await read("components/dashboard/HomeStatsRow.tsx"),
  compose: await read("components/dashboard/PublicFeedComposeBar.tsx"),
  page: await read("app/dashboard/page.tsx"),
  preview: await read("components/dashboard/PublicFeedPreview.tsx"),
  feedHook: await read("components/dashboard/useDashboardFeed.ts"),
  rail: await read("components/dashboard/DashboardRightRail.tsx"),
  peopleRail: await read("components/dashboard/HomePeopleRail.tsx"),
  people: await read("components/dashboard/DiscoverPeopleCard.tsx"),
  recent: await read("components/RecentMessages.tsx"),
  daily: await read("components/DailyWhisperCard.tsx"),
};

const native = {
  hero: await read("whisper-native/components/home/AnonymousLinkHero.tsx"),
  chip: await read("whisper-native/components/home/StreakChip.tsx"),
  qr: await read("whisper-native/components/home/QRCodeSheet.tsx"),
  stats: await read("whisper-native/components/home/HomeStatsRow.tsx"),
  compose: await read("whisper-native/components/home/PublicFeedComposeBar.tsx"),
  post: await read("whisper-native/components/home/AppHomePostCard.tsx"),
  rail: await read("whisper-native/components/home/AppHomeRail.tsx"),
  peopleRail: await read("whisper-native/components/home/HomePeopleRail.tsx"),
  details: await read("whisper-native/components/home/AppHomeDetails.tsx"),
  home: await read("whisper-native/app/(tabs)/feed.tsx"),
};

console.log("the native home carries every word the dashboard renders");

const SURFACES = [
  ["the hero", web.hero, [native.hero, native.chip, native.qr]],
  ["the stats row", web.stats, [native.stats]],
  ["the compose bar", web.compose, [native.compose]],
  ["the dashboard's own section headings", web.page, [native.home, native.details]],
  ["the public-feed preview", web.preview, [native.home, native.post, native.compose]],
  ["the people rail", web.peopleRail, [native.peopleRail]],
  ["the right rail", web.rail, [native.rail]],
  ["discover people", web.people, [native.rail]],
  ["the activity panel", web.recent, [native.details]],
  ["the daily prompt", web.daily, [native.details]],
];

for (const [name, webSource, sources] of SURFACES) {
  const joined = sources.join("\n");
  const copy = copyIn(webSource);
  const missing = copy.filter((phrase) => !carries(joined, phrase));
  assert.deepEqual(missing, [], `${name} is missing ${JSON.stringify(missing)}`);
  ok(`${name} carries all ${copy.length} of its phrases`);
}

console.log("\nthe dashboard's numbers and shapes travel with the words");

/* The three tiles, word for word, and the ticker anatomy both platforms
   share: a crypto-style caret delta (today minus yesterday) beside the value
   and a seven-bar week sparkline under it. */
for (const label of ["Messages received", "Link visits", "Whispers sent"]) {
  assert.ok(carries(native.stats, label), `the tiles carry ${label}`);
}
assert.ok(carries(web.stats, "<Triangle") && carries(web.stats, "rotate-180"), "the web tiles use a filled caret, flipped when falling");
assert.ok(carries(native.stats, "caret-up") && carries(native.stats, "caret-down"), "the native tiles use Ionicons carets");
for (const marker of ["weekBuckets", "dayDelta", "WeekBars"]) {
  assert.ok(carries(web.stats, marker), `the web tiles carry ${marker}`);
  assert.ok(carries(native.stats, marker), `the native tiles carry ${marker}`);
}
assert.ok(!web.stats.includes("new today"), "the wordy trend line is gone from the web tiles");
assert.ok(!native.stats.includes("new today"), "and from the native tiles");
ok("the stats rows carry the three metrics with crypto carets and week bars");

/* The streak chip rides in the hero's top row on both clients. */
assert.match(native.hero, /<StreakChip \/>/);
assert.match(native.hero, /styles\.topRow/);
assert.match(web.hero, /<StreakChip \/>/);
ok("the hero carries the streak chip on both platforms");

/* The link: vanity path in mono, clipboard copy, share sheet, QR sheet. */
assert.match(web.hero, /whisper\.app\/ask\//);
assert.match(native.hero, /whisper\.app\/ask\//);
assert.match(web.hero, /QRCodeSVG/);
assert.match(native.qr, /react-native-qrcode-svg/);
ok("the hero carries the same link, copy, share and QR story");

/* The feed: newest-first, twenty roots, live over realtime, one publish route. */
assert.match(web.feedHook, /DASHBOARD_FEED_SIZE = 20/);
assert.match(web.feedHook, /dashboard-feed-live/);
assert.match(native.home, /home-feed-live/);
assert.match(web.compose, /\/api\/coins\/feed-post/);
assert.match(native.compose, /createFeedPost/);
assert.match(native.home, /No public whispers here yet/);
ok("the feed keeps its first page, its liveness and its one publish route");

/* The panel and the prompt are the two richest cards, and their copy lives
   inside interpolations the harvester above deliberately skips — so the phrases
   are listed here, verbatim from the web components. */
for (const phrase of ["Latest whispers", "View all", "Anonymous", "No whispers yet 👻", "Photo"]) {
  assert.ok(carries(native.details, phrase), `the activity panel carries “${phrase}”`);
}
for (const phrase of ["Today's Whisper", "Your Prompt", "Back to today", "Generate a prompt", "Share", "Copy", "Anonymous"]) {
  assert.ok(carries(native.details, phrase), `the daily prompt carries “${phrase}”`);
}
assert.match(native.details, /ShareMessageCard/);
ok("the activity panel and the prompt carry the web cards' own copy and share card");

/* The disclosures are the dashboard's two <details> rows. */
for (const detail of ["To see your recent whispers", "Daily prompt"]) {
  assert.ok(native.details.includes(detail), `the disclosures keep “${detail}”`);
}
ok("the two disclosures keep their web rows");

/* The rail's ladder: premium, people — in that order. The ghost's
   "Whisper is listening" card is gone from both clients (2026-10-23). */
const premium = native.rail.slice(native.rail.indexOf("export function AppHomePremium"), native.rail.indexOf("export function AppHomePeople"));
const people = native.rail.slice(native.rail.indexOf("export function AppHomePeople"));
assert.ok(carries(premium, "Whisper Premium") && carries(premium, "Explore Premium"), "the first card is the upgrade card");
assert.ok(carries(people, "Discover people") && carries(people, "View friends and requests"), "the second is people");
assert.ok(!native.rail.includes("AppHomeListening"), "the listening card is gone from the rail");
assert.ok(!native.rail.includes("Whisper is listening"), "its copy is gone too");
assert.ok(!web.rail.includes("Whisper is listening"), "and gone from the web rail as well");
let previous = -1;
for (const marker of ["<AppHomePremium", "<AppHomePeople"]) {
  const position = native.home.indexOf(marker);
  assert.ok(position > previous, `${marker} follows the previous card`);
  previous = position;
}
ok("the rail runs premium → people");

/* The screenshot's page order, on both clients: cover hero → people rail →
   compose + feed; the live ticker closes the page above the disclosures. */
for (const [label, source, markers] of [
  ["native home", native.home, ["<AnonymousLinkHero", "<HomePeopleRail", "<PublicFeedComposeBar", "<HomeStatsRow"]],
  ["web page", web.page, ["<AnonymousLinkHero", "<HomePeopleRail", "<PublicFeedPreview", "<HomeStatsRow"]],
]) {
  let previous = -1;
  for (const marker of markers) {
    const position = source.indexOf(marker);
    assert.ok(position > previous, `${label}: ${marker} follows the previous section`);
    previous = position;
  }
}
ok("both homes run hero → people rail → feed → ticker");

console.log("\nTHE DASHBOARD HOME PARITY GUARDS PASSED");
console.log(`(${passed} assertions)`);
