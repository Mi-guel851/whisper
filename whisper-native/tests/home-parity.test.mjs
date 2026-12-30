/**
 * The Home tab IS the web home — and the web home is the dashboard.
 *
 * The 2026-10 redesign leads with the anonymous link: the hero card carries
 * the user's shareable link, the people rail suggests new faces, the stats
 * row answers "is anybody using it", and the public feed preview shows its
 * first three roots under a "Community" kicker — post creation stays on the
 * full feed, never here. The web twins live in `components/dashboard/*`;
 * `tests/dashboard-home-parity.test.mjs` closes the loop the other way round.
 *
 *   hero      "Good evening," · the streak chip · "{name}" beside a slowly
 *             rotating sparkle · "Different minds. Same world." ·
 *             the "Your anonymous space" link panel: the link itself (or
 *             "Preparing your anonymous link…") + the inline QR button ·
 *             "Share Link" / "Copy Anonymous Link" → "Copied!"
 *   people    "People you may know" · "View all" · add-friend tiles
 *             ("Add Friend" → "Sending…" → "Requested") · the redesign's
 *             empty state through to the friends hub
 *   stats     "Messages received" · "Link visits" · "Whispers sent", each a
 *             ticker tile: value · crypto caret delta · seven-day week bars
 *   feed      no section head at all (2026-12-27): the preview's cards ARE the
 *             section, live; offline, the reconnect card stands in for them.
 *             The feed's exit — "View all whispers" — trails the cards in the
 *             footer, a muted one-line link above the stat ticker, never a
 *             gradient pill over the list
 *   details   "Activity & recent whispers" · "Need something to share?"
 *   rail      "Whisper Premium" — the redesign dropped the people card
 *
 * The web toasts or links out from these controls; every one of them lands on
 * its real native destination here, which is what the routing test pins.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const home = read("../app/(tabs)/feed.tsx");
const hero = read("../components/home/AnonymousLinkHero.tsx");
const presence = read("../components/WhisperPresenceMark.tsx");
const qr = read("../components/home/QRCodeSheet.tsx");
const stats = read("../components/home/HomeStatsRow.tsx");
const compose = read("../components/home/PublicFeedComposeBar.tsx");
const details = read("../components/home/AppHomeDetails.tsx");
const rail = read("../components/home/AppHomeRail.tsx");
const people = read("../components/home/HomePeopleRail.tsx");
const post = read("../components/home/AppHomePostCard.tsx");

test("home uses one scroll owner with a fixed header and the redesigned section order", () => {
  assert.match(home, /\{chrome\}[\s\S]*<FlashList/);
  assert.doesNotMatch(home, /stickyHeaderIndices/);
  assert.match(home, /ListHeaderComponent=\{homeSections\}/);
  assert.match(home, /ListFooterComponent=\{footer\}/);
  assert.doesNotMatch(home, /<ScrollView/, "the list is the only scroll owner");
  const sequence = [
    "<ProfileNudgeCard",
    "<AnonymousLinkHero",
    "<HomePeopleRail",
    "<OfflineReconnectCard",
    "<AppHomeDetails",
    "<AppHomePremium",
  ];
  let previous = -1;
  for (const marker of sequence) {
    const position = home.indexOf(marker, previous + 1);
    assert.ok(position > previous, `${marker} follows the previous section`);
    previous = position;
  }
  /* The stat ticker closes the page: it now lives in the footer, above the
     disclosures and the rail cards. */
  /* The redesign moved post creation off the dashboard: the compose bar and
     the rail's people card are gone from Home, and the preview renders
     exactly its three roots. */
  assert.doesNotMatch(home, /<PublicFeedComposeBar/, "the dashboard has no composer");
  assert.doesNotMatch(home, /<AppHomePeople/, "the rail is the Premium card alone");
  /* The preview's count and query live with the prefetch that warms the same
     envelope (lib/homePreview.ts); the screen still caps its list by it. */
  const previewSource = read("../lib/homePreview.ts");
  assert.match(previewSource, /export const HOME_PREVIEW_COUNT = 6;/);
  assert.match(home, /const PREVIEW_COUNT = HOME_PREVIEW_COUNT;/);
  assert.match(home, /posts\.slice\(0, PREVIEW_COUNT\)/);
  /* The 2026-12-27 pass: no "Public feed" heading, and the feed's "View all"
     is no longer a gradient pill over the cards — it is one muted line under
     them, read before the ticker because that line is where the feed ends and
     the reader's own numbers begin. */
  assert.doesNotMatch(home, />Public feed</, "the section head is gone");
  assert.doesNotMatch(home, /feedViewAll/, "the gradient pill is gone with it");
  assert.ok(
    home.indexOf(">View all whispers<") > home.indexOf("const footer = ("),
    "the feed's exit lives in the footer, under the cards"
  );
  assert.ok(home.indexOf(">View all whispers<") < home.indexOf("<HomeStatsRow"), "and above the ticker");
  assert.ok(home.indexOf("<HomeStatsRow") < home.indexOf("<AppHomeDetails"), "the ticker sits above the disclosures");
  /* The cards are the list items: rendered between the header sections and
     the footer, by the one FlashList — through the memoized cell since the
     2026-10-28 performance pass (renderItem is a useCallback, so unrelated
     screen state no longer repaints every mounted card). */
  assert.match(home, /renderItem=\{renderPost\}/);
  assert.match(home, /const renderPost = useCallback\([\s\S]{0,500}?<HomePostCell/);
  /* The retired /app panel: no coin strip, no LIVE teaser, no Explore cards. */
  assert.doesNotMatch(home, /AppHomeCoins|AppHomeLiveCard|AppHomeExplore/);
});

test("every section keeps the redesign's own words", () => {
  for (const copy of [
    "Good morning,",
    "Good afternoon,",
    "Good evening,",
    "Different minds. Same world.",
    "Your anonymous space",
    "Preparing your anonymous link",
    "publicProfileLabel",
    "Copied!",
    "Copy Anonymous Link",
    "Share Link",
    "QR code",
    "<StreakChip />",
  ]) {
    assert.ok(hero.includes(copy), `the hero keeps “${copy}”`);
  }
  assert.ok(!hero.includes("whisper.app"), "the hero does not hardcode a vanity origin");
  assert.match(qr, /react-native-qrcode-svg/);
  assert.match(qr, /Your QR code/);
  for (const copy of ["Messages received", "Link visits", "Whispers sent"]) {
    assert.ok(stats.includes(copy), `the tiles keep “${copy}”`);
  }
  for (const copy of ["caret-up", "caret-down", "weekBuckets", "dayDelta"]) {
    assert.ok(stats.includes(copy), `the ticker keeps “${copy}”`);
  }
  for (const copy of ["Public feed", "Share a thought anonymously..."]) {
    assert.ok(compose.includes(copy), `the compose section keeps “${copy}”`);
  }
  for (const copy of [
    "View all whispers",
    "No public whispers here yet",
    "New anonymous conversations will appear here.",
    "Open Public Feed",
  ]) {
    assert.ok(home.includes(copy), `the feed section keeps “${copy}”`);
  }
  /* 2026-12-27 — the heading and its gradient pill were removed outright: the
     preview is the section, and the only way onward is the muted trailing link
     in the footer. Offline shows the reconnect card instead of a stalled or
     cached list, and still never a "saved copy" note. */
  assert.doesNotMatch(home, /Fresh thoughts from real people/);
  assert.doesNotMatch(home, /Showing a saved copy/);
  assert.match(home, /<OfflineReconnectCard/);
  assert.doesNotMatch(home, /<LinearGradient/, "the dashboard chrome carries no gradient");
  assert.match(home, /accessibilityLabel="View all public whispers"/);
  assert.match(home, /feedMoreText: \{ color: COLORS\.muted/, "the trail link is muted, not accent");
  /* Its thumb target stays full-size even though the type is small. */
  assert.match(home, /feedMore: \{[^}]*?minHeight: 44/);
  const nudge = read("../components/home/ProfileNudgeCard.tsx");
  for (const copy of ["Finish setting up your profile", "Complete profile"]) {
    assert.ok(nudge.includes(copy), `the nudge keeps “${copy}”`);
  }
  assert.ok(home.includes("<ProfileNudgeCard"), "home renders the nudge above the hero");
  for (const copy of [
    "People you may know",
    "View all",
    "Add friends",
    "Active on Whisper",
    "active now",
    "No new suggestions right now. Check the Friends hub for more people.",
    "Open people discovery",
  ]) {
    assert.ok(people.includes(copy), `the people rail keeps “${copy}”`);
  }
  for (const copy of ["findMatchCandidates", "last_active_at", "presenceManager", "ROUTES.FRIENDS"]) {
    assert.ok(people.includes(copy), `the people rail reads ${copy}`);
  }
  for (const copy of ["Real People. Anonymous.", "useBadges"]) {
    assert.ok(home.includes(copy), `the header keeps ${copy}`);
  }
  for (const copy of ["Anonymous photo", "Community poll"]) {
    assert.ok(post.includes(copy), `the card keeps “${copy}”`);
  }
  /* The redesign's preview card is live media: the votable poll and the photo
     plate (view-once receipts included) render in place, with the one-line
     notes kept as the fallback. */
  assert.match(post, /<Poll\b/);
  assert.match(post, /<PhotoWhisper/);
  /* The live-media wiring (vote, open photo) reaches the engagement hook
     through the memoized cell's stable-handler hook since the 2026-10-28
     performance pass: home hands the cell `cellActions`, and the hook is what
     calls `engagement.vote` / `engagement.openPhoto`. */
  assert.match(home, /onVote=\{cellActions\.onVote\}/);
  assert.match(home, /onOpenPhoto=\{cellActions\.onOpenPhoto\}/);
  const cellModule = read("../components/home/HomePostCell.tsx");
  assert.match(cellModule, /engagement\.vote\(post, index\)/);
  assert.match(cellModule, /engagement\.openPhoto\(post\)/);
  for (const copy of ["Activity & recent whispers", "View details", "Need something to share?", "Daily prompt"]) {
    assert.ok(details.includes(copy), `the disclosures keep “${copy}”`);
  }
  for (const copy of [
    "Latest whispers",
    "No whispers yet 👻",
    "Anonymous",
    "Photo",
    "Today's Whisper",
    "Your Prompt",
    "Back to today",
    "Generate a prompt",
  ]) {
    assert.ok(details.includes(copy), `the panels keep “${copy}”`);
  }
  for (const copy of [
    "Whisper Premium",
    "Get more coins, images, and expressive ways to connect.",
    "Explore Premium",
  ]) {
    assert.ok(rail.includes(copy), `the rail keeps “${copy}”`);
  }
  assert.ok(!rail.includes("WHISPER IS LISTENING"), "the listening card is gone from the rail");
});

test("the redesign's shapes survive the port", () => {
  // Hero: the frosted welcome card — FrostPanel prominent on the chrome tier,
  // a purple-tinted hairline, the brief's 18px radius and padding, mono link —
  // with the rotating sparkles glyph beside the name (⚡'s successor).
  assert.match(hero, /<FrostPanel\s+variant="prominent"\s+chrome/);
  /* The blue wireframe stroke is gone and the backdrop lives INSIDE the
     frost so both themes show the artwork (user-signed visual pass). */
  assert.match(hero, /glass: \{ borderRadius: 20, borderWidth: 0, overflow: "hidden" \}/);
  assert.ok(hero.indexOf("<FrostPanel") < hero.indexOf('require("../../assets/hero-backdrop.jpg")'));
  assert.match(hero, /card: \{[\s\S]*?borderRadius: 20/);
  /* Reference-scale pass 3: the hero is a compact card on both platforms -
     these numbers ARE the reference ratio; inflating them regresses the
     "top card still looking long" defect. */
  assert.match(hero, /inner: \{ padding: 16 \}/);
  assert.match(hero, /title: \{ flexShrink: 1, fontSize: 24/);
  assert.match(hero, /minHeight: 28,\s+minWidth: 28/);
  assert.match(hero, /primary: \{\s+flex: 1,\s+minHeight: 34/);
  assert.match(hero, /Menlo/);
  /* The rotating ⚡ successor is now the shared presence mark beside the name:
     the same brand glyph, breathing instead of spinning, and still decoration
     only — reduce-motion users get it standing still. */
  assert.match(hero, /<WhisperPresenceMark \/>/);
  assert.match(hero, /import \{ WhisperPresenceMark \} from "@\/components\/WhisperPresenceMark";/);
  assert.match(presence, /withRepeat\(withSequence\(withTiming\(1, \{ duration: 2500/);
  assert.match(presence, /useReducedMotion/);
  /* Focus- and visibility-aware: it stops when the app is in the background. */
  assert.match(presence, /AppState\.addEventListener\("change", state =>/);
  /* 2026-12-28: the glyph is the brand mark (`BrandMark`), renamed from the
     bitmap's old `GhostMark` export when the illustrated /ghost.png was replaced. */
  assert.match(presence, /<BrandMark size=\{24\} \/>/);
  assert.match(hero, /COLORS\.violet/);
  assert.match(hero, /hero-backdrop\.jpg/);
  /* 2026-11-19 — the active-people rail is an OPAQUE panel: "the active people
     on whisper on dashboard container shouldn't be using frosted container —
     it should be plain opaque like other cards". */
  assert.match(people, /<PlainPanel style=\{styles\.panel\}>/);
  assert.doesNotMatch(people, /FrostPanel/);
  // Stats: the app's glass tile tokens, 16px radius, tabular 20px values.
  assert.match(stats, /<FrostPanel key=\{tile\.key\} variant="subtle"/);
  assert.match(stats, /borderRadius: 16/);
  assert.match(stats, /fontSize: 20,\s+fontWeight: "800"/);
  assert.match(stats, /fontVariant: \["tabular-nums"\]/);
  // Compose: a circular brand-ramp send button on a card-surface bar.
  assert.match(compose, /borderRadius: 22/);
  assert.match(compose, /<LinearGradient/);
  // Card: the reference dashboard's thick slab — 24dp radius, 18dp padding —
  // on the same glass panel, ringed avatar, globe meta.
  /* The preview card is opaque too (PlainPanel paints the theme plate), and no
     blue-violet film (`rgba(7,9,18,…)`) survives anywhere on it. */
  assert.match(post, /<PlainPanel variant="subtle"/);
  assert.doesNotMatch(post, /rgba\(7,9,18|FrostPanel|GlassSurface/);
  assert.match(post, /glassCard: \{\s*borderRadius: 24,\s*\},/);
  assert.match(post, /card: \{ padding: 18 \}/);
  assert.match(post, /\bring\b/);
  assert.match(post, /name="globe"/);
  assert.match(post, /name="repeat"/);
});

test("no home surface is permanently dark", () => {
  /* The reported bug: the native navbar and hero stayed dark under a light
     theme. Every surface on this screen now reads a palette token, so the
     theme's own reading is the only reading. */
  const surfaces = [
    ["../app/(tabs)/feed.tsx", home],
    ["../components/home/AnonymousLinkHero.tsx", hero],
    ["../components/home/HomeStatsRow.tsx", stats],
    ["../components/home/PublicFeedComposeBar.tsx", compose],
    ["../components/home/AppHomeRail.tsx", rail],
    ["../components/home/AppHomeDetails.tsx", details],
    ["../components/home/AppHomePostCard.tsx", post],
  ];
  for (const [path, source] of surfaces) {
    assert.doesNotMatch(source, /#0a0814|#0b0a16|#0f0f1a|#13131f/, `${path} carries no hardcoded dark surface`);
  }
  /* The top bar is the page (`--theme-bg`) over a `--theme-border` hairline. */
  assert.match(home, /header: \{[\s\S]*?borderBottomWidth: 1,[\s\S]*?backgroundColor: COLORS\.surfaceSolid/);
  assert.match(home, /wordmark: \{ fontSize: 19, fontWeight: "900"/);
  /* The dock — the app's bottom navbar — is the platform's own tab bar on both
     platforms, themed through the native appearance API from a palette derived
     from the theme, never a written-by-hand slab and never a JS backdrop. */
  const dock = read("../app/(tabs)/_layout.tsx");
  const tabPolicy = read("../lib/nativeTabBar.ts");
  assert.match(dock, /<NativeTabs/);
  assert.doesNotMatch(dock, /GlassSurface/);
  assert.match(tabPolicy, /export function tabBarPalette\(\)/);
  assert.match(tabPolicy, /background: dark \? "rgba\(8,8,12,0\.72\)" : "rgba\(255,255,255,0\.78\)"/);
  /* The hero card is glass now — the theme's own tint through FrostPanel.
     The upgrade card reads palette tokens too: its fixed purple slab
     (#170a2c) leaked colour into Black & White mode. */
  assert.match(hero, /<FrostPanel\s+variant="prominent"/);
  assert.match(rail, /backgroundColor: COLORS\.card/);
  assert.match(rail, /premiumTitle: \{ color: COLORS\.text/);
});

test("every button lands on the destination the redesign means", () => {
  /* Copy goes through Expo Clipboard; the sheet through Expo Sharing with the
     RN Share API behind it; the QR opens its own sheet. */
  assert.match(hero, /Clipboard\.setStringAsync/);
  assert.match(hero, /setShareOpen\(true\)/);
  assert.match(hero, /<ShareMessageCard[^>]*template="profile"/);
  const shareCard = read("../components/ShareMessageCard.tsx");
  assert.match(shareCard, /Sharing\.shareAsync/);
  assert.match(shareCard, /text: caption/);
  assert.match(shareCard, /targetApp: platform/);
  assert.match(hero, /<QRCodeSheet/);
  /* The compose bar keeps its publish route for the full feed's composer. */
  assert.match(compose, /createFeedPost/);
  assert.match(compose, /emitOwnPost/);
  assert.match(home, /openTab\("profile", \{ pathname \}\)/);
  assert.match(home, /openPublicFeed/);
  assert.match(home, /ROUTES\.POST_DETAIL/);
  assert.match(details, /openTab\("notifications", \{ pathname \}\)/);
  /* A whisper row opens the share card, as the web's does. */
  assert.match(details, /<ShareMessageCard/);
  /* The prompt leaves with the question attached, not as a bare link. */
  assert.match(details, /Tell me anonymously 👇/);
  assert.match(rail, /ROUTES\.PREMIUM/);
  assert.match(people, /ROUTES\.FRIENDS/);
  /* Add-friend is delegated: the lead tile gates into the friends hub. */
  assert.match(people, /gate\("To add friends", \(\) => openFriends\("discover"\)\)/);
  assert.match(people, /findMatchCandidates/);
});

test("the gated controls ask for an account and the preview posts stay interactive", () => {
  for (const source of [hero, compose, details, rail, people]) {
    assert.match(source, /\{prompt\}/);
  }
  for (const callback of ["onToggleLike", "onOpen", "onToggleRepost"]) {
    assert.match(home, new RegExp(`${callback}=\\{`));
  }
  assert.doesNotMatch(home, /readOnlyActions/);
  /* The preview posts render through the memoized cell (which wraps
     AppHomePostCard) since the 2026-10-28 performance pass. */
  assert.match(home, /<HomePostCell/);
  /* No unfiltered live-prepend channel (2026-12-30 scalability fix): new
     posts arrive on refresh; own posts prepend via the own-post bus. */
  assert.doesNotMatch(home, /home-feed-live/);
  assert.match(home, /subscribeOwnPosts/);
});

test("the home rail leads with Add friends and lights active people from presence", () => {
  /* The reference row's first tile is Add Story; Whisper has no stories, so
     the slot opens the friends hub. The circles after it are the signed-in
     user's friends, ordered by the shared presence channel — the same dots
     the inbox lights — never a last-seen guess. */
  assert.match(people, /import \{ presenceManager \} from "@\/lib\/presence";/);
  assert.match(people, /presenceManager\.subscribeInterest\(/);
  assert.match(people, /\.from\("friends"\)\s*\.select\("friend_id"\)/);
  /* task 28: an in-app rail never fetches a fellow user's real identity —
     anon names resolve at render time from profiles.anon_name. */
  assert.match(people, /\.from\("profiles"\)\s*\.select\("id,username"\)/);
  assert.match(people, /const friendNames = useAnonNames\(/);
  assert.doesNotMatch(people, /display_name|avatar_url/);
  assert.match(people, /accessibilityLabel="Add friends"/);
  assert.match(people, />\s*Add friends\s*</);
  assert.match(people, /onlineIds\.has\(friend\.id\)/);
  assert.match(people, /styles\.onlineDot/);
  assert.match(people, /friends\.length > 0 \? "Active on Whisper" : "People you may know"/);
  /* The row tops up with recently active registered users so it never reads
     blank: candidates first, then the profiles table itself. */
  assert.match(people, /last_active_at/);
  assert.match(people, /order\("created_at", \{ ascending: false \}\)/);
  assert.match(people, /Last resort, schema-proof/);
  /* The load must NEVER abort before the top-up: a missing candidate RPC
     (migrations-lag deployments) and an empty candidate list both fall
     through to the registered-user fill. This throw/early-return is exactly
     what shipped a blank circle row to production. */
  assert.match(people, /let ids: string\[\] = \[\];/);
  assert.match(people, /let circle: RailProfile\[\] = \[\];/);
  assert.doesNotMatch(people, /if \(!ids\.length\) \{\s*setProfiles\(\[\]\);\s*return;/);
});
