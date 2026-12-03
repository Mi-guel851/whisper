/**
 * TASK-31 ACCEPTANCE — the X-style profile timeline, both platforms.
 *
 * The screenshot audit found the profile's Whispers rendered as a two-column
 * gallery of clipped slabs: no author header, no actions, uneven heights.
 * These pins hold the replacement in place:
 *
 *   1. ONE column of full-width rows on the reading tabs (media keeps its
 *      dense grid — photos are scanned, not read);
 *   2. every row carries header / body / media / action row, and the body is
 *      never height-clipped (Show more instead);
 *   3. pinned posts lead the timeline, marked, never duplicated, capped at
 *      three — and pinning is a verified-badge privilege the DATABASE owns;
 *   4. the overflow menu shows owner actions only to the owner;
 *   5. pagination appends without resetting scroll or duplicating rows;
 *   6. saved posts stay private by construction.
 *
 * Everything here reads source or runs pure modules; the SQL itself is
 * executed against PGlite in tests/sql/profile-pin.check.mjs when installed.
 */
import { readFileSync } from "node:fs";
import { describe, it, before } from "node:test";
import assert from "node:assert/strict";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

let web, menu, webPins, nativeRow, nativeScreen, nativePins, nativeCore, migration;

before(() => {
  web = read("../components/profile/ProfileContent.tsx");
  menu = read("../components/feed/FeedPostMenu.tsx");
  webPins = read("../lib/profilePins.ts");
  nativeRow = read("../whisper-native/components/profile/ProfileTabBar.tsx");
  nativeScreen = read("../whisper-native/screens/profile/ProfileScreen.tsx");
  nativePins = read("../whisper-native/lib/profilePins.ts");
  nativeCore = read("../whisper-native/lib/pinCore.ts");
  migration = read("../supabase/migrations/202610270002_profile_pins_up_to_three.sql");
});

describe("1 — the two-column gallery is gone from the reading tabs", () => {
  it("web renders one column of stacked rows, not a card grid", () => {
    assert.doesNotMatch(web, /grid grid-cols-2/, "the gallery grid must not survive on reading tabs");
    assert.match(web, /className="profile-timeline mt-2 flex flex-col"/);
    assert.match(web, /borderBottom: "1px solid var\(--theme-border\)"/, "hairline separators, not heavy rectangles");
    /* The feed's own card renders the row: header, body, media, action bar. */
    assert.match(web, /<FeedPostCard node=\{node\} controller=\{controller\} depth=\{0\} \/>/);
  });

  it("native keeps one virtualized list and packs media into three-cell rows", () => {
    assert.match(nativeScreen, /numColumns=\{1\}/);
    assert.match(nativeScreen, /getItemType=\{\(item\) => item\.mediaCells \? "media" : "post"\}/);
    assert.match(read("../whisper-native/components/profile/ProfileTabBar.tsx"), /style=\{styles\.mediaCell\}/);
    assert.match(nativeScreen, /width: "33\.333333%"/);
    assert.match(read("../whisper-native/lib/profileListRows.ts"), /FlashList's numColumns requires a remount when it changes/);
    assert.doesNotMatch(nativeRow, /export function ProfileGridCard/, "the gallery card is deleted");
    assert.match(nativeRow, /export const ProfilePostRow = React\.memo\(function ProfilePostRow/);
  });

  it("media keeps a dense grid on both platforms (media is scanned, not read)", () => {
    assert.match(web, /className="mt-3 grid grid-cols-3 gap-1\.5"/);
    assert.match(nativeScreen, /const listRows = useMemo\(\(\) => profileListRows\(tabRows, activeTab === "media"\)/);
  });
});

describe("2 — every row has the full post anatomy", () => {
  it("native rows: header, un-clipped body, action row with real slots", () => {
    assert.match(nativeRow, /<Avatar authorId=\{authorId\}/);
    assert.match(nativeRow, /<VerifiedBadge size=\{13\} userId=\{authorId\} \/>/);
    assert.match(nativeRow, /timeAgo\(created_at\)/);
    assert.match(nativeRow, /name="ellipsis-horizontal"/, "the three-dot overflow");
    /* Never a fixed height that cuts a sentence: clamp + Show more instead. */
    assert.match(nativeRow, /numberOfLines=\{expanded \|\| !longBody \? undefined : 8\}/);
    assert.match(nativeRow, /\{expanded \? "Show less" : "Show more"\}/);
    for (const icon of ["chatbubble-outline", "repeat", "heart-outline", "bar-chart-outline", "bookmark-outline", "share-social-outline"]) {
      assert.ok(nativeRow.includes(icon), `action slot ${icon} missing`);
    }
  });

  it("web rows inherit the feed card's anatomy and show-more", () => {
    assert.match(web, /import FeedPostCard from "@\/components\/feed\/FeedPostCard";/);
    const body = read("../components/feed/FeedBody.tsx");
    /* Paragraphs kept, long words and URLs wrapped, and no clamp or fixed
       height anywhere: the web body grows with its content. */
    assert.match(body, /whitespace-pre-wrap break-words/);
    assert.doesNotMatch(body, /line-clamp|maxHeight/);
    const card = read("../components/feed/FeedPostCard.tsx");
    assert.match(card, /<VerifiedBadge size="compact" userId=\{node\.author_id\} \/>/);
  });

  it("counts on screen are hydrated from real rows, never invented", () => {
    assert.match(web, /from\("public_feed_likes"\)\.select\("post_id,user_id"\)\.in\("post_id", chunk\)/);
    assert.match(web, /fetchRepostStates\(ids, myId \?\? ""\)/);
    assert.match(nativeScreen, /fetchRepostStates\(ids, viewerId\)/);
    assert.match(nativeScreen, /fetchProfileLikeSnapshots\(ids, viewerId\)/);
    const nativeMetrics = read("../whisper-native/lib/profileMetricsCore.ts");
    assert.match(nativeMetrics, /count: "exact", head: true/);
  });
});

describe("3 — pins: three, marked, unduplicated, verified-only, server-owned", () => {
  it("the cap is three on both clients and in the database", () => {
    assert.match(nativeCore, /export const MAX_PROFILE_PINS = 3;/);
    assert.match(webPins, /export const MAX_PROFILE_PINS = 3;/);
    assert.match(migration, /add constraint profile_pins_pkey primary key \(user_id, post_id\);/);
    assert.match(migration, /if live_pins > 3 then/);
    assert.match(migration, /raise exception 'You can pin up to three whispers\.';/);
  });

  it("pinning is a verified-badge privilege, enforced by the trigger", () => {
    assert.match(migration, /p\.is_verified = true/);
    assert.match(migration, /p\.verification_expires_at > now\(\)/);
    assert.match(migration, /raise exception 'Pinning is available to verified accounts\.';/);
    assert.match(nativeCore, /if \(viewerVerified !== true\) return "not-verified";/);
    assert.match(web, /isVerified\(myId\) : false/, "the web menu hides the row too");
  });

  it("pinned rows lead the timeline once, marked, on both platforms", () => {
    assert.match(web, /const pinnedNodes = pinIds/);
    assert.match(web, /rows\.filter\(\(row\) => !pinIds\.includes\(row\.id\)\)/, "no duplicate under the fold");
    assert.match(web, /\{PIN_MARKER\}/);
    assert.match(nativeScreen, /applyPins\(whisperRows, pins\.postIds\)/);
    assert.match(nativeRow, /\{pinned \? \(/);
    assert.match(nativeRow, />Pinned</);
  });

  it("the menu offers pin/unpin with X's wording, owner-only", () => {
    assert.match(menu, /import \{ PIN_MENU_LABEL, UNPIN_MENU_LABEL \} from "@\/lib\/profilePins";/);
    assert.match(menu, /hidden: !onTogglePin/, "absent callback = absent row");
    assert.match(web, /onTogglePin=\{menuPinnable \? \(post\) => void togglePin\(post\) : undefined\}/);
    assert.match(web, /const menuIsMine = Boolean\(menuPost && myId && menuPost\.author_id === myId\);/);
  });
});

describe("4 — the overflow menu shows each visitor only their own actions", () => {
  it("owner: pin, thread, copy, share, delete — visitor: copy, share, report, block", () => {
    assert.match(nativeScreen, /label="Copy link"/);
    assert.match(nativeScreen, /label="Report"/);
    assert.match(nativeScreen, /label="Block"/);
    assert.match(nativeScreen, /\{viewerId && menuPost\.author_id === viewerId \? \(\n              <SheetRow\n                icon="trash-outline"/, "delete is owner-only");
    assert.match(web, /onDelete=\{\(post\) => setDeleteTarget\(post\)\}/);
    assert.match(web, /rpc\("delete_own_feed_post"/, "deletion goes through the server-owned RPC");
    assert.match(web, /setRows\(\(current\) => current\.filter\(\(row\) => row\.id !== deleteTarget\.id\)\)/, "no stale row after delete");
  });
});

describe("5 — pagination and realtime hygiene", () => {
  it("append is id-deduped and never resets the list", () => {
    assert.match(web, /const seen = new Set\(current\.map\(\(row\) => row\.id\)\);/);
    assert.match(web, /new IntersectionObserver/, "incremental loading as the reader scrolls");
    assert.match(web, /You&apos;ve reached the end of this timeline\./, "an honest end state");
  });

  it("native list keeps stable keys and pull-to-refresh", () => {
    assert.match(nativeScreen, /keyExtractor=\{\(item\) => item\.key\}/);
    assert.match(nativeScreen, /<RefreshControl/);
  });
});

describe("6 — privacy and empty/loading/error states", () => {
  it("saved stays private by construction on both platforms", () => {
    assert.match(web, /const savedLocked = tab === "saved" && !isOwn;/);
    assert.match(web, /Saves are private/);
    assert.match(nativeScreen, /PROFILE_TABS\.filter\(\(tab\) => tab\.key !== "saved"\)/);
  });

  it("loading, empty, error and locked each have a real state", () => {
    assert.match(web, /function TimelineSkeleton/);
    assert.match(web, /function EmptyState/);
    assert.match(web, /function LockedSavedPanel/);
    assert.match(web, /title="Nothing to show yet"/);
  });
});
