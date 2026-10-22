/**
 * The Home tab IS the web home — and the web home is the dashboard.
 *
 * The site's signed-in front door is `/dashboard`, and that page is what the
 * native app has to feel like: same sections, same words, same shapes, same
 * destinations. `/app`'s Home panel is a *different* surface (coins strip, LIVE
 * teaser, Explore cards) and the native home no longer carries it.
 *
 *   hero      "YOUR LITTLE CORNER OF WHISPER" · the streak chip ·
 *             "Hey, {name} ✦" · "Open whispers" / "Share my link"
 *   glance    "At a glance" + "Your activity ↗" and the three stat tiles
 *   link      "YOUR WHISPER LINK" / "A little curiosity starts here." / Copy·Share
 *   feed      "Public Whispers" + refresh + "View all" + the four sort tabs,
 *             two preview cards, or the web's empty state
 *   details   "Activity & recent whispers" · "Need something to share?"
 *   rail      "Whisper is listening" · "Whisper Premium" · "Discover people"
 *
 * The web toasts or links out from these controls; every one of them lands on
 * its real native destination here, which is what the routing test pins.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const home = read("../app/(tabs)/feed.tsx");
const hero = read("../components/home/HomeHero.tsx");
const stats = read("../components/home/GlanceStats.tsx");
const link = read("../components/home/WhisperLinkCard.tsx");
const details = read("../components/home/AppHomeDetails.tsx");
const rail = read("../components/home/AppHomeRail.tsx");
const post = read("../components/home/AppHomePostCard.tsx");

test("home uses one scroll owner with a fixed header and the dashboard section order", () => {
  assert.match(home, /\{chrome\}[\s\S]*<FlashList/);
  assert.doesNotMatch(home, /stickyHeaderIndices/);
  assert.match(home, /ListHeaderComponent=\{homeSections\}/);
  assert.match(home, /ListFooterComponent=\{footer\}/);
  const sequence = [
    "<HomeHero",
    "At a glance",
    "Your activity",
    "<GlanceStats",
    "<WhisperLinkCard",
    "Public Whispers",
    "View all",
    "FEED_SORTS.map",
    "<AppHomeDetails",
    "<AppHomeListening",
    "<AppHomePremium",
    "<AppHomePeople",
  ];
  let previous = -1;
  for (const marker of sequence) {
    const position = home.indexOf(marker, previous + 1);
    assert.ok(position > previous, `${marker} follows the previous section`);
    previous = position;
  }
  /* The retired /app panel: no coin strip, no LIVE teaser, no Explore cards. */
  assert.doesNotMatch(home, /AppHomeCoins|AppHomeLiveCard|AppHomeExplore/);
});

test("every section keeps the dashboard's own words", () => {
  for (const copy of [
    "YOUR LITTLE CORNER OF",
    "WHISPER",
    "Hey, {name} ✦",
    "Your inbox is open. Let the honest thoughts in.",
    "Open whispers",
    "Share my link",
    "<StreakChip />",
  ]) {
    assert.ok(hero.includes(copy), `the hero keeps “${copy}”`);
  }
  assert.ok(home.includes("At a glance") && home.includes("Your activity ↗"));
  for (const copy of ["Whispers", "Link views", "Post views"]) {
    assert.ok(stats.includes(copy), `the tiles keep “${copy}”`);
  }
  for (const copy of ["this week", "today", "posts live now"]) {
    assert.ok(stats.includes(copy), `the deltas keep “${copy}”`);
  }
  for (const copy of ["YOUR WHISPER LINK", "A little curiosity starts here.", "Copy", "Share"]) {
    assert.ok(link.includes(copy), `the link card keeps “${copy}”`);
  }
  for (const copy of ["Public Whispers", "View all", "No public whispers here yet", "Open Public Feed"]) {
    assert.ok(home.includes(copy), `the feed section keeps “${copy}”`);
  }
  for (const copy of ["Start an anonymous conversation in the full community feed."]) {
    assert.ok(home.includes(copy), `the empty state keeps “${copy}”`);
  }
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
  for (const copy of ["WHISPER IS LISTENING", "Whisper Premium", "Explore Premium", "Discover people", "Suggested for you", "View friends and requests"]) {
    assert.ok(rail.includes(copy), `the rail keeps “${copy}”`);
  }
  assert.match(post, /Anonymous · /);
});

test("the dashboard's shapes survive the port", () => {
  // Hero: the welcome card's 135deg ramp over a hairline, 18px — and it reads
  // the theme, because `.dashboard-welcome-card` uses `var(--theme-card)`:
  // #170a2c → #120722 with a #3d1a6e hairline in dark, a white card with a
  // violet cast in light. A permanent dark card here was the reported bug.
  assert.match(hero, /colors=\{HERO_SURFACE\[tint\]\}/);
  assert.match(hero, /dark: \["#170a2c", "#120722"\] as const/);
  assert.match(hero, /light: \["#ffffff", "#f7f3ff"\] as const/);
  assert.match(hero, /GLASS\.tint === "dark" \? "#3d1a6e" : "rgba\(109, 63, 224, 0\.18\)"/);
  assert.match(hero, /borderRadius: 18/);
  // Orbs: the welcome card's two glows, painted behind the copy — a wash of the
  // brand in dark, a tint of it in light.
  assert.match(hero, /HERO_ORB_TOP = \{ dark: "rgba\(124, 58, 237, 0\.38\)", light: "rgba\(124, 58, 237, 0\.14\)" \}/);
  assert.match(hero, /HERO_ORB_BOTTOM = \{ dark: "rgba\(219, 39, 119, 0\.2\)", light: "rgba\(219, 39, 119, 0\.08\)" \}/);
  // The card's copy is theme ink, never white-on-white in light.
  assert.match(hero, /color: COLORS\.text/);
  assert.match(hero, /color: COLORS\.muted/);
  // Tiles: the theme card, 14px, tabular value ink. The web sets 1.65rem on
  // desktop and 1.4rem on a phone; 24px is the phone reading of that pair.
  assert.match(stats, /<FrostPanel\s+key=\{tile\.key\}\s+variant="subtle"/);
  assert.match(stats, /borderRadius: 14/);
  assert.match(stats, /color: COLORS\.text, fontVariant: \["tabular-nums"\]/);
  // Link card: one flat surface with the ramp as a 1px rim.
  assert.match(link, /<FrostPanel variant="prominent"/);
  assert.match(link, /styles\.rim/);
  assert.match(link, /borderRadius: 22/);
  // Preview card: 16px, now a subtle liquid-glass panel (was a flat COLORS.card fill).
  assert.match(post, /<FrostPanel variant="subtle"/);
  assert.match(post, /borderRadius: 16/);
  // The sort tabs are the web's segmented pill, not four bare labels, and the
  // active tab is the brand ramp itself — `.is-active { background:
  // linear-gradient(...) }` — rather than a flat 22% violet.
  assert.match(home, /feedTabActive/);
  assert.match(home, /\{active \? \(\s*<LinearGradient/);
  assert.doesNotMatch(home, /rgba\(168, 85, 247, 0\.22\)/);
});

test("no home surface is permanently dark", () => {
  /* The reported bug: the native navbar and hero stayed dark under a light
     theme. Every surface on this screen now reads a palette token, so the
     theme's own reading is the only reading. This pins the specific literals
     that were the bug, in every file the home screen is made of. */
  const surfaces = [
    ["../app/(tabs)/feed.tsx", home],
    ["../components/home/HomeHero.tsx", hero],
    ["../components/home/GlanceStats.tsx", stats],
    ["../components/home/WhisperLinkCard.tsx", link],
    ["../components/home/AppHomeRail.tsx", rail],
    ["../components/home/AppHomeDetails.tsx", details],
    ["../components/home/AppHomePostCard.tsx", post],
  ];
  for (const [path, source] of surfaces) {
    assert.doesNotMatch(source, /#0a0814|#0b0a16|#0f0f1a|#13131f/, `${path} carries no hardcoded dark surface`);
  }
  /* The top bar is the page (`--theme-bg`) over a `--theme-border` hairline. */
  assert.match(home, /header: \{ borderBottomWidth: 1, borderBottomColor: COLORS\.border, backgroundColor: COLORS\.background \}/);
  /* The dock — the app's bottom navbar — is the theme's own chrome on both
     platforms: a themed tint film over a real expo blur (the shared
     `GlassSurface` primitive), never a written-by-hand slab (the doesNotMatch
     sweep above covers the fixed-hex classes). */
  assert.match(read("../app/(tabs)/_layout.tsx"), /<GlassSurface[\s\S]*?material="liquid"[\s\S]*?blurTarget=\{activeScreenTarget\}/);
  /* The two fixed-brand surfaces keep their own two readings and are the only
     places a deep violet is still written by hand: the hero card's *dark* stop
     pair (its light pair is white, asserted above) and the upgrade card, which
     the web also paints as a fixed dark gradient with white ink
     (`.dashboard-upgrade-card { color:#fff }`). */
  assert.match(hero, /dark: \["#170a2c", "#120722"\] as const/);
  assert.match(rail, /backgroundColor: "#170a2c"/);
  assert.match(rail, /premiumTitle: \{ color: "#ffffff"/);
});

test("every button lands on the destination the dashboard means", () => {
  assert.match(hero, /router\.push\(ROUTES\.WHISPERS\)/);
  assert.match(hero, /Share\.share\(/);
  assert.match(home, /router\.push\(ROUTES\.ANALYTICS\)/);
  assert.match(home, /ROUTES\.PROFILE/);
  assert.match(home, /openPublicFeed/);
  assert.match(link, /Clipboard\.setStringAsync/);
  assert.match(link, /Share\.share\(/);
  assert.match(details, /ROUTES\.WHISPERS/);
  /* A whisper row opens the share card, as the web's does. */
  assert.match(details, /<ShareMessageCard/);
  /* The prompt leaves with the question attached, not as a bare link. */
  assert.match(details, /Tell me anonymously 👇/);
  assert.match(rail, /ROUTES\.PREMIUM/);
  assert.match(rail, /ROUTES\.FRIENDS/);
  assert.match(rail, /sendFriendRequest/);
  /* The dashboard's rail is a real rail: the strong > empty > suggested ladder
     is what `findMatchCandidates` gives the card. */
  assert.match(rail, /findMatchCandidates/);
});

test("the gated controls ask for an account and the preview posts stay interactive", () => {
  for (const source of [hero, link, details, rail]) {
    assert.match(source, /\{prompt\}/);
  }
  for (const callback of ["onToggleLike", "onOpen"]) {
    assert.match(home, new RegExp(`${callback}=\\{`));
  }
  assert.doesNotMatch(home, /readOnlyActions/);
  assert.match(home, /<AppHomePostCard/);
});
