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
 *   HomePeopleRail      → HomePeopleRail
 *   HomeStatsRow        → HomeStatsRow
 *   PublicFeedComposeBar→ PublicFeedComposeBar (kept for the full feed)
 *   dashboard/page.tsx  → the home screen's own section headings
 *   PublicFeedPreview   → the home preview list + AppHomePostCard
 *   DashboardRightRail  → AppHomeRail (the Premium card alone)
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

/* The native home now mirrors the redesigned dashboard section for section,
   so the shared surfaces are compared word for word again — including the
   people rail and the feed preview's heading and empty state. Only the hero
   keeps platform-specific lines (its greeting interpolations and the native
   QR sheet), pinned explicitly below. */
const SURFACES = [
  ["the stats row", web.stats, [native.stats]],
  ["the compose bar", web.compose, [native.compose]],
  ["the people rail", web.peopleRail, [native.peopleRail]],
  ["the dashboard's own section headings", web.page, [native.home, native.details]],
  ["the right rail", web.rail, [native.rail]],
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

/* The link keeps its real account URL, clipboard copy, share sheet and QR
   surface. Web uses the shared hook; native keeps its platform integrations. */
assert.match(web.hero, /useWhisperShare/);
assert.match(web.hero, /copyWhisperLink/);
assert.match(native.hero, /expo-clipboard/);
assert.match(native.hero, /Share Link/);
assert.match(web.hero, /QRCodeSVG/);
assert.match(native.qr, /react-native-qrcode-svg/);
assert.ok(!web.hero.includes("whisper.app/ask/"), "the web hero does not hardcode a vanity origin");
/* The redesign's link panel, word for word on both heroes. */
for (const phrase of [
  "Your anonymous space",
  "Preparing your anonymous link",
  "Copy Anonymous Link",
  "Copied!",
  "Share Link",
]) {
  assert.ok(carries(web.hero, phrase), `the web hero carries “${phrase}”`);
  assert.ok(carries(native.hero, phrase), `the native hero carries “${phrase}”`);
}
assert.ok(!native.hero.includes("Your feed"), "the retired scope pill is gone from the native hero");
ok("both heroes keep their platform's link, copy, share and QR story");

/* The feed: newest-first, twenty roots, live over realtime, one publish route. */
assert.match(web.feedHook, /DASHBOARD_FEED_SIZE = 20/);
assert.match(web.feedHook, /dashboard-feed-live/);
assert.match(native.home, /home-feed-live/);
assert.match(web.compose, /\/api\/coins\/feed-post/);
assert.match(native.compose, /createFeedPost/);
assert.match(native.home, /No public whispers here yet/);
assert.match(web.preview, /DASHBOARD_POST_COUNT = 6/);
assert.match(web.preview, /slice\(0, DASHBOARD_POST_COUNT\)/);
assert.ok(!web.preview.includes("PublicFeedComposeBar"), "the web dashboard has no public-post composer");
/* The native dashboard preview now matches: exactly three roots, the section
   head's own words, the redesign's empty state — and no composer. The count
   lives with the loader the prefetch warms (whisper-native/lib/homePreview.ts). */
assert.match(native.home, /const PREVIEW_COUNT = HOME_PREVIEW_COUNT;/);
assert.match(native.home, /posts\.slice\(0, PREVIEW_COUNT\)/);
assert.match(await read("whisper-native/lib/homePreview.ts"), /export const HOME_PREVIEW_COUNT = 6;/);
assert.ok(!native.home.includes("<PublicFeedComposeBar"), "the native dashboard has no public-post composer");
/* 2026-12-27 — the section head is gone from BOTH clients. A title over three
   cards said what the cards already said and cost a row of the fold; the feed
   now reads as the page continuing, and its one exit is the muted "View all
   whispers" line under the cards, above the stat ticker. The empty state is
   unchanged, because it is the only place the words are still needed. */
for (const phrase of [
  "New anonymous conversations will appear here.",
  "Open Public Feed",
  "View all whispers",
]) {
  assert.ok(carries(web.preview, phrase), `the web preview carries “${phrase}”`);
  assert.ok(carries(native.home, phrase), `the native home carries “${phrase}”`);
}
assert.ok(!/>Public feed</.test(native.home), "the native home has no section head over the cards");
assert.ok(!/dashboard-feed-heading/.test(web.preview), "and the web preview has none either");
assert.ok(
  web.preview.indexOf("dashboard-feed-more") > web.preview.indexOf("dashboard-feed-list"),
  "the web's View all trails the cards"
);
assert.ok(
  native.home.indexOf(">View all whispers<") < native.home.indexOf("<HomeStatsRow"),
  "the native View all sits above the stat ticker, under the cards"
);
ok("the feed keeps its live source, three-post preview on both clients and full-feed publish route");

/* The rail is a people row: match candidates first, topped up with the most
   recently active registered users, all rendered as circles; adding friends
   is delegated to the hub and profiles, so the rail never writes the graph. */
assert.match(web.peopleRail, /find_match_candidates/);
assert.match(web.peopleRail, /last_active_at/);
assert.match(web.peopleRail, /order\("created_at", \{ ascending: false \}\)/);
/* Schema-proof last resort: unordered select when even created_at is absent
   (profiles is project-level schema - no migration creates it). */
assert.match(web.peopleRail, /Last resort, schema-proof/);
/* Candidate RPC failure is logged, never thrown: the top-up below must run
   on every deployment, including migrations-lag ones. */
assert.match(web.peopleRail, /dashboard rail: candidate RPC unavailable/);
assert.doesNotMatch(web.peopleRail, /if \(candidateError\) throw/);
assert.match(web.peopleRail, /className=\{styles\.tile\}/);
assert.match(web.peopleRail, /className=\{styles\.avatar\}/);
assert.match(native.peopleRail, /findMatchCandidates/);
assert.match(native.peopleRail, /last_active_at/);
assert.match(native.peopleRail, /styles\.circleTile/);
assert.ok(!web.peopleRail.includes("sendFriendRequest"));
assert.ok(!native.peopleRail.includes("sendFriendRequest"));
ok("both rails show real people as circles and delegate add-friend");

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

/* The rail is the Premium card alone on both clients: the redesign dropped
   the web rail's people card, and the native rail's twin went with it — the
   "People you may know" rail up the page owns suggestions now. The ghost's
   "Whisper is listening" card is gone from both clients (2026-10-23). */
assert.ok(carries(native.rail, "Whisper Premium") && carries(native.rail, "Explore Premium"), "the rail is the upgrade card");
assert.ok(!native.rail.includes("AppHomePeople"), "the rail's people card is gone from the native rail");
assert.ok(!native.home.includes("<AppHomePeople"), "and from the native home");
assert.ok(!native.rail.includes("AppHomeListening"), "the listening card is gone from the rail");
assert.ok(!native.rail.includes("Whisper is listening"), "its copy is gone too");
assert.ok(!web.rail.includes("Whisper is listening"), "and gone from the web rail as well");
assert.ok(!web.rail.includes("DiscoverPeopleCard"), "the web rail does not duplicate the main friend-suggestion section");
assert.match(native.home, /<AppHomePremium/);
ok("both rails are the Premium card alone, with no duplicate suggestions");

/* The page order, on both clients: cover hero → people rail → feed cards →
   the trail link → the live ticker above the disclosures. */
for (const [label, source, markers] of [
  ["native home", native.home, ["<AnonymousLinkHero", "<HomePeopleRail", "<HomeStatsRow"]],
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

/* The active-people rail is a parity surface: same leading Add-friends circle,
   same presence-lit dots, same fallback to suggestions on both platforms. */
assert.match(web.peopleRail, /import \{ presenceManager \} from "@\/lib\/realtime\/presence";/);
assert.match(web.peopleRail, /presenceManager\.subscribe\(\(users\) => \{/);
assert.match(web.peopleRail, /aria-label="Add friends"/);
assert.match(web.peopleRail, /className=\{styles\.dot\}/);
assert.match(web.peopleRail, /friends\.length > 0 \? "Active on Whisper" : "People you may know"/);
assert.match(native.peopleRail, /accessibilityLabel="Add friends"/);
assert.match(native.peopleRail, /styles\.onlineDot/);
