/**
 * THE FRIENDS COLUMN — X's "Following", under this app's name for a friendship.
 *
 * The public feed's tabs came from a ranker list only (`for_you`, `trending`,
 * `new`, `discussed`) plus topics. X opens with two columns: the ranker and the
 * people you follow; this asserts the second one exists, that it narrows the
 * SAME rows the ranker produced (so pagination and the 24-hour window are
 * untouched), and that its empty state says why it is empty instead of looking
 * like a broken feed.
 *
 * The screen imports react-native and supabase, so this reads source; the rule
 * it verifies — a friend is a friend everywhere — is checked against the shared
 * `friends` reader that the inbox and Discover already use.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const screen = read("../screens/feed/PublicFeedScreen.tsx");
const card = read("../components/feed/FeedCard.tsx");
const friends = read("../lib/friends.ts");
const feed = read("../lib/feed.ts");

test("the column exists, first, and reads as the app's own word for following", () => {
  /* Where X puts it: before the ranker. */
  const strip = screen.slice(screen.indexOf("{[\n            /* First, where X puts it"));
  assert.ok(strip.indexOf('label: "Friends"') < strip.indexOf("...FEED_SORTS.map"), "Friends must lead the tabs");
  assert.match(screen, /\{ key: "friends", label: "Friends", topic: null as string \| null \},/);
  /* Tapping it again returns to the ranker, the way an active topic clears. */
  assert.match(screen, /if \(entry\.key === "friends"\) \{[\s\S]{0,200}?setFriendsOnly\(\(on\) => !on\);[\s\S]{0,40}?return;/);
  /* Selecting any other column leaves the Friends filter behind. */
  assert.match(screen, /setFriendsOnly\(false\);\s*\n\s*if \(entry\.topic\) \{/);
  /* The active tab is not ALSO the ranker's: `!friendsOnly` guards it, so two
     columns can never read as selected at once. */
  assert.match(screen, /: !friendsOnly && !topic && entry\.key === sort;/);
});

test("friends means the same thing here as everywhere else", () => {
  /* One source of truth: `friends.friend_id` for this user, read through the
     shared helper rather than a new query typed into the feed. */
  assert.match(screen, /import \{ fetchRelatedUserIds \} from "@\/lib\/friends";/);
  assert.match(screen, /void fetchRelatedUserIds\(userId\)/);
  assert.match(friends, /supabase\s*\n?\s*\.from\("friends"\)\.select\("friend_id"\)\.eq\("user_id", userId\)/);
  /* An offline or failed refresh does not erase the last-known relationship set. */
  assert.match(screen, /\.catch\(\(\) => \{\s*\n\s*\/\/ A failed read must not erase the last known Friends filter offline\./);
  assert.match(screen, /if \(!userId\) \{\s*\n\s*setFriendIds\(new Set\(\)\);/);
});

test("friendship is a compact right-aligned badge beside the author metadata", () => {
  assert.match(screen, /friendIds=\{friendIds\}/, "the public feed passes its server-backed friend set to each row");
  assert.match(screen, /isFriend=\{props\.friendIds\.has\(post\.author_id\)\}/, "root-post relationship comes from that set");
  assert.match(card, /isFriend && !isMine && !official/);
  assert.match(card, /styles\.nameRowTrailing/);
  assert.match(card, /friendBadgeText\}>friends/);
  assert.match(card, /nameRowTrailing: \{[^}]*marginLeft: "auto"/);
  assert.doesNotMatch(card, /friends.*under the name/i, "the badge must not create a second author line");
});

test("the filter narrows the ranked rows instead of asking for a second listing", () => {
  assert.match(
    screen,
    /const visiblePosts = useMemo\(\(\) => \{[\s\S]*?if \(postsQueryKey !== feedCacheKey\) return \[\];[\s\S]*?posts\.filter\(post => !post\.parent_post_id && \(!friendsOnly \|\| friendIds\.has\(post\.author_id\)\)\)/
  );
  /* The list renders the narrowed, algorithmically-ranked rows (skeleton on
     every open/refresh), and the empty-state layout follows. */
  assert.match(screen, /const rankedPosts = visiblePosts;/);
  assert.match(screen, /data=\{!skeletonScreen \? rankedPosts : \[\]\}/);
  assert.match(screen, /!visiblePosts\.length && styles\.emptyListContent/);
  assert.ok(!/data=\{posts\}/.test(screen), "the raw ranked rows must no longer be the list's data");
  /* No second RPC: the sort the server was asked for is untouched by the tab. */
  assert.match(feed, /export type FeedSort = "for_you" \| "trending" \| "new" \| "discussed";/);
  assert.ok(!/p_sort: "friends"/.test(screen), "the column is not a server-side sort");
});

test("an empty Friends column explains itself", () => {
  assert.match(screen, /friendsOnly=\{friendsOnly\}/);
  assert.match(screen, /friendsOnly: boolean;/);
  assert.match(screen, /friendsOnly \? "Nothing from friends yet" : "The feed is quiet"/);
  assert.match(screen, /Nothing your friends posted in the last week/);
  /* The CTA clears the filter rather than telling someone to write into an
     empty column they cannot see. */
  assert.match(screen, /accessibilityLabel=\{filtering \|\| friendsOnly \? "Clear filters" : "Write a post"\}/);
  assert.match(screen, /if \(filtering \|\| friendsOnly\) onClear\(\);/);
  assert.match(screen, /name=\{filtering \? "search-outline" : friendsOnly \? "people-outline" : "chatbox-ellipses-outline"\}/);
  /* Clearing from the panel also drops the column. */
  assert.match(screen, /onClear=\{\(\) => \{\s*\n\s*setFriendsOnly\(false\);\s*\n\s*setTopic\(null\);/);
});

test("the like row has one branch, not two that do the same thing", () => {
  /* Counts are unconditional: a like's +1 must be visible on the same frame
     the heart flips, and a zero reads as zero rather than as a missing UI. */
  assert.match(card, /<Text style=\{\[styles\.actionLabel, liked && \{ color: COLORS\.info \}\]\}>\{formatCount\(likeCount\)\}<\/Text>/);
  assert.ok(!/liked \? \(\s*\n\s*<Text style=\{styles\.actionLabel\}>\{formatCount\(likeCount\)\}<\/Text>\s*\n\s*\) : \(/.test(card),
    "the duplicated liked/unliked branch is dead code, not a decision");
});
