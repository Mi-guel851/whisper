/**
 * SLICE 3 — WHO TO FOLLOW, AND WHAT IS ACTUALLY HOT.
 *
 * Two X surfaces that both fail in the same way if they are written by guessing:
 *
 *   1. A suggestion module that suggests your friends. The server's
 *      `find_match_candidates` excludes them, but the client re-applies the
 *      exclusions from ids it already has, because a backend older than the
 *      newest SQL is normal here and the client is the only place that knows who
 *      the viewer just asked. `filterFollowSuggestions` is RUN below.
 *   2. A trends list with invented numbers. There is no `trending_topics` RPC in
 *      this schema, so the rail counts topics in rows the app actually fetched
 *      and says which sample it counted. `rankTopics` is RUN.
 *
 * The components import react-native and supabase, so those halves are read.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  MODULE_SLOT_INDEX,
  SUGGESTION_LIMIT,
  filterFollowSuggestions,
  parseDismissed,
  serializeDismissed,
  shouldShowModule,
  suggestionReason,
  whoToFollowDismissKey,
} from "../lib/whoToFollowCore.ts";
import { rankTopics, trendsCaption } from "../lib/feedTrends.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const module = read("../components/feed/WhoToFollowModule.tsx");
const feed = read("../screens/feed/PublicFeedScreen.tsx");
const discover = read("../app/(tabs)/discover.tsx");
const core = read("../lib/whoToFollowCore.ts");
const trends = read("../lib/feedTrends.ts");

const ME = "me";
const FRIEND = "friend";
const PENDING_OUT = "pending-out";
const PENDING_IN = "pending-in";
const BLOCKED = "blocked";
const ASKED = "asked";
const WAVED = "waved";
const STRANGER = "stranger";
const ALSO_STRANGER = "stranger-2";

const candidates = [
  { profile_id: ME, active_recent: true },
  { profile_id: FRIEND, active_recent: true },
  { profile_id: PENDING_OUT },
  { profile_id: PENDING_IN },
  { profile_id: BLOCKED },
  { profile_id: ASKED },
  { profile_id: WAVED },
  { profile_id: STRANGER, active_recent: true, country_code: "NG" },
  { profile_id: ALSO_STRANGER, country_code: "gh" },
  { profile_id: STRANGER },
];

const base = {
  candidates,
  viewerId: ME,
  friendIds: [FRIEND],
  /* `fetchRelatedUserIds` reports pending requests in BOTH directions as one
     set: the person I asked and the person who asked me. */
  pendingIds: [PENDING_OUT, PENDING_IN],
  blockedIds: [BLOCKED],
  requestedIds: [ASKED],
  dismissedIds: [WAVED],
};

/* ===================================================================== *
 * 1. Who to follow                                                      *
 * ===================================================================== */

test("nobody is suggested twice, and nobody is suggested to themselves", () => {
  const chosen = filterFollowSuggestions(base).map((person) => person.profile_id);
  /* The duplicate `STRANGER` row is one person. The viewer is not a suggestion. */
  assert.deepEqual(chosen, [STRANGER, ALSO_STRANGER]);
  assert.ok(!chosen.includes(ME));
});

test("a friend, a pending request, a block, the person you just asked and the one you waved away are all excluded", () => {
  const chosen = filterFollowSuggestions({ ...base, limit: 20 }).map((person) => person.profile_id);
  for (const id of [FRIEND, PENDING_OUT, PENDING_IN, BLOCKED, ASKED, WAVED]) {
    assert.ok(!chosen.includes(id), `suggested ${id}`);
  }
  assert.deepEqual(chosen, [STRANGER, ALSO_STRANGER]);
});

test("the server's order is kept — this function subtracts, it does not re-rank", () => {
  const ordered = [
    { profile_id: "c" },
    { profile_id: "a" },
    { profile_id: "b" },
  ];
  assert.deepEqual(
    filterFollowSuggestions({ ...base, candidates: ordered, limit: 3 }).map((person) => person.profile_id),
    ["c", "a", "b"]
  );
});

test("the limit is the limit, and a degenerate one shows nothing", () => {
  const many = Array.from({ length: 9 }, (_, index) => ({ profile_id: `p${index}` }));
  assert.equal(filterFollowSuggestions({ ...base, candidates: many }).length, SUGGESTION_LIMIT);
  assert.equal(SUGGESTION_LIMIT, 3, "X's module shows three");
  assert.equal(filterFollowSuggestions({ ...base, candidates: many, limit: 0 }).length, 0);
  assert.equal(filterFollowSuggestions({ ...base, candidates: many, limit: 1 }).length, 1);
});

test("malformed rows from the RPC do not crash the module or become suggestions", () => {
  /* `findMatchCandidates` normalizes what it can, but an older deployment or a
     hand-edited row can still hand this a shape nobody expected. */
  const chosen = filterFollowSuggestions({
    ...base,
    candidates: [null, undefined, { profile_id: "" }, { profile_id: 42 }, { profile_id: STRANGER }],
    limit: 5,
  });
  assert.deepEqual(chosen.map((person) => person.profile_id), [STRANGER]);
  /* An empty everything is an empty list, not a throw. */
  assert.deepEqual(filterFollowSuggestions({ ...base, candidates: [] }), []);
  assert.deepEqual(filterFollowSuggestions({ ...base, viewerId: null, friendIds: [], pendingIds: [], blockedIds: [], requestedIds: [], dismissedIds: [], candidates: [] }), []);
});

test("the module only appears in a timeline long enough to hold it", () => {
  assert.equal(MODULE_SLOT_INDEX, 3, "a few posts down, never at the top");
  assert.equal(shouldShowModule(MODULE_SLOT_INDEX, { signedIn: true, dismissed: false }), false, "exactly at the slot is not enough rows");
  assert.equal(shouldShowModule(MODULE_SLOT_INDEX + 1, { signedIn: true, dismissed: false }), true);
  assert.equal(shouldShowModule(50, { signedIn: false, dismissed: false }), false, "signed out, no suggestions");
  assert.equal(shouldShowModule(50, { signedIn: true, dismissed: true }), false);
});

test("the reason line says only what the app knows", () => {
  assert.equal(suggestionReason({ profile_id: "x", active_recent: true, country_code: "NG" }), "Active today");
  assert.equal(suggestionReason({ profile_id: "x", active_recent: false, country_code: "ng" }), "From NG");
  /* A blank line beats an invented one. */
  assert.equal(suggestionReason({ profile_id: "x" }), "");
  assert.equal(suggestionReason({ profile_id: "x", country_code: "NIG" }), "");
  assert.equal(suggestionReason({ profile_id: "x", country_code: "  " }), "");
});

test("dismissal remembers two different wishes, and survives a bad disk", () => {
  assert.equal(whoToFollowDismissKey("user-1"), "whisper:who-to-follow-dismissed:user-1");
  const state = { ids: ["a", "b", "a"], hidden: true };
  assert.equal(serializeDismissed(state), '{"ids":["a","b"],"hidden":true}', "deduplicated on the way out");
  assert.deepEqual(parseDismissed(serializeDismissed(state)), { ids: ["a", "b"], hidden: true });
  assert.deepEqual(parseDismissed(serializeDismissed({ ids: [], hidden: false })), { ids: [], hidden: false });
  /* Whatever else was on disk: an old array, junk, nothing. */
  for (const raw of [null, undefined, "", "not json", "[]", "[1,2]", '"str"', "{}"]) {
    const parsed = parseDismissed(raw);
    assert.deepEqual(parsed, { ids: [], hidden: false }, `did not survive ${String(raw)}`);
  }
  /* The old array-of-ids format is tolerated rather than crashing a launch. */
  assert.deepEqual(parseDismissed('["only-old-format"]'), { ids: [], hidden: false });
});

/* ===================================================================== *
 * 2. Trends                                                             *
 * ===================================================================== */

const VOCAB = [
  { key: "confession", label: "Confession", emoji: "🤐" },
  { key: "advice", label: "Advice", emoji: "🧭" },
  { key: "love", label: "Love", emoji: "💜" },
];

test("topics are ranked by how many of the counted rows carry them", () => {
  const rows = [
    { topic: "love" },
    { topic: "love" },
    { topic: "advice" },
    { topic: "confession" },
    { topic: "love" },
    { topic: "advice" },
  ];
  assert.deepEqual(rankTopics(rows, VOCAB), [
    { key: "love", label: "Love", emoji: "💜", count: 3 },
    { key: "advice", label: "Advice", emoji: "🧭", count: 2 },
    { key: "confession", label: "Confession", emoji: "🤐", count: 1 },
  ]);
});

test("the same rows always produce the same rail", () => {
  /* A tie must not shuffle between two renders of identical data. */
  const tied = [{ topic: "advice" }, { topic: "love" }];
  const first = rankTopics(tied, VOCAB).map((entry) => entry.key);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    assert.deepEqual(rankTopics(tied, VOCAB).map((entry) => entry.key), first);
  }
  /* Ties break on the vocabulary's own order. */
  assert.deepEqual(first, ["advice", "love"]);
});

test("rows with no topic, or a topic this build does not know, are skipped", () => {
  const rows = [{ topic: "love" }, { topic: null }, {}, { topic: "hand-edited-slug" }, { topic: "" }];
  assert.deepEqual(rankTopics(rows, VOCAB), [{ key: "love", label: "Love", emoji: "💜", count: 1 }]);
  assert.deepEqual(rankTopics([], VOCAB), []);
  assert.deepEqual(rankTopics([{ topic: "love" }], VOCAB, 0), []);
  assert.deepEqual(rankTopics([{ topic: "love" }], [], 5), [], "no vocabulary, no rail");
});

test("the rail says what it counted", () => {
  assert.equal(trendsCaption(0), "No whispers in the last week yet.");
  assert.match(trendsCaption(48), /^Counted across 48 of the loudest whispers from the last week\.$/);
  /* The counting module takes the vocabulary as an argument and imports nothing,
     which is what lets it be RUN here rather than read. */
  assert.ok(!/^import /m.test(trends), "lib/feedTrends must not import anything");
    assert.ok(
    trends.includes("export function rankTopics(\n  rows: readonly { topic?: string | null }[],"),
    "rankTopics takes its rows and its vocabulary as arguments"
  );
});

/* ===================================================================== *
 * 3. The wiring                                                         *
 * ===================================================================== */

test("the module sits a few posts down the feed, and only where it can", () => {
  assert.match(feed, /import \{ MODULE_SLOT_INDEX, shouldShowModule \} from "@\/lib\/whoToFollowCore";/);
  assert.match(feed, /const okToShowModule = shouldShowModule\(visiblePosts\.length, \{\s*\n\s*signedIn: Boolean\(userId\),\s*\n\s*dismissed: false,\s*\n\s*\}\);/);
  assert.match(feed, /showModule=\{okToShowModule && index === MODULE_SLOT_INDEX\}/);
  assert.match(feed, /\{showModule \? \(/);
  assert.match(feed, /<WhoToFollowModule \/>/);
  /* And it is not at the top: the slot is the only place it is rendered. */
  assert.equal((feed.match(/<WhoToFollowModule/g) ?? []).length, 1);
});

test("the module renders nothing rather than an empty box", () => {
  assert.match(module, /if \(dismissed\.hidden\) return null;\s*\n\s*if \(!ready \|\| people\.length === 0\) return null;/);
  /* A failed read is not an error state on a feed. */
  assert.match(module, /catch \{\s*\n\s*\/\* Nobody to suggest is not an error state on a feed\. \*\/\s*\n\s*setPeople\(\[\]\);/);
  /* Signed out: no fetch, no suggestions. */
  assert.match(module, /if \(!userId\) \{\s*\n\s*setReady\(true\);\s*\n\s*setPeople\(\[\]\);/);
});

test("following sends the app's own friend request, and names every refusal", () => {
  assert.match(module, /const \{ candidates \} = await findMatchCandidates\(0\);/);
  assert.match(module, /const related = await fetchRelatedUserIds\(userId\);/);
  assert.match(module, /const result = await sendFriendRequest\(userId, person\.profile_id\);/);
  /* Optimistic, and reverted on a refusal. */
  assert.match(module, /setRequested\(\(current\) => new Set\(current\)\.add\(person\.profile_id\)\);/);
  assert.match(module, /if \(result\.rateLimited\) \{/);
  assert.match(module, /Friend requests are on a short cooldown\. Try again in \$\{wait\}\./);
  assert.match(module, /showToast\(`\$\{name\} already has your request\.`, \{ variant: "subtle" \}\)/);
  assert.match(module, /const wait = seconds >= 60 \? `\$\{Math\.ceil\(seconds \/ 60\)\} min` : `\$\{seconds\}s`;/);
  /* Names are the app's anonymous ones, exactly as the rest of the app shows
     them: an id here would leak who an anonymous account is. */
  assert.match(module, /const names = useAnonNames\(people\.map\(\(person\) => person\.profile_id\)\);/);
  assert.match(module, /const name = names\[index\] \?\? "them";/);
  assert.ok(!/names\[person\.profile_id\]/.test(module), "no id-keyed name lookup");
});

test("hiding is remembered, and it hides the people too", () => {
  assert.match(module, /AsyncStorage\.getItem\(whoToFollowDismissKey\(userId\)\)/);
  assert.match(module, /void AsyncStorage\.setItem\(whoToFollowDismissKey\(userId\), serializeDismissed\(next\)\)\.catch\(\(\) => \{\}\);/);
  assert.match(module, /const next: DismissedState = \{\s*\n\s*ids: \[\.\.\.new Set\(\[\.\.\.dismissed\.ids, \.\.\.people\.map\(\(person\) => person\.profile_id\)\]\)\],\s*\n\s*hidden: true,\s*\n\s*\};/);
  assert.match(core, /whisper:who-to-follow-dismissed:/);
});

/* DISCOVER WAS REBUILT. The trends rail — a "hot now" list counted from a
   sampled live window — is gone from the Explore tab: Discover is now a
   curated page of hero tiles and people. The topic entry point moved to the
   search screen's Topics tab, where the catalogue is the fixed set of eight
   and nothing is ranked by a number the client cannot source. */
test("Discover no longer invents a counted trends rail", () => {
  assert.doesNotMatch(discover, /rankTopics|trendsCaption|TREND_SAMPLE/);
  assert.doesNotMatch(discover, /fetchFeedPage\(\{ sort: "trending"/);
  /* No screen renders the old counted rail: `lib/feedTrends.ts` has no caller. */
  for (const source of [discover, feed, module]) assert.doesNotMatch(source, /rankTopics\(|trendsCaption\(/);
});

test("the topics entry point is the search page's chip row over the fixed catalogue", () => {
  /* 2026-12-16 — the Topics tab is gone with the other result-type tabs; the
     entry point is the web's Explore-topics chip row, which matches the fixed
     eight by substring rather than a ranked sample. */
  const search = read("../app/feed-search.tsx");
  assert.match(search, /import \{ FEED_TOPICS, isSearchFilteringServerSide, subscribeSearchFiltering \} from "@\/lib\/feed";/);
  assert.match(search, /import \{ SEARCH_TABS, type SearchTabKey \} from "@\/lib\/searchCore";/);
  /* The chip row matches the fixed catalogue, not a ranked sample. */
  assert.match(search, /const visibleTopics = useMemo\(\(\) => \{/);
  assert.match(search, /const needle = query\.trim\(\)\.toLowerCase\(\);/);
  assert.match(search, /FEED_TOPICS\.filter\(\(topic\) => topic\.label\.toLowerCase\(\)\.includes\(needle\)\)/);
  /* Every chip names its topic. */
  assert.match(search, /accessibilityLabel=\{`Explore \$\{item\.label\} whispers`\}/);
  /* The destination reads the slug it was given. */
  const topic = read("../app/topic/[topic].tsx");
  assert.match(topic, /const params = useLocalSearchParams<\{ topic\?: string \}>\(\);/);
});

test("a topic chip on a post links to that topic's page; search chips narrow in place", () => {
  /* Post topic chips navigate to the route. */
  const card = read("../components/feed/FeedCard.tsx");
  assert.match(card, /router\.push\(\{ pathname: "\/topic\/\[topic\]", params: \{ topic: post\.topic \} \}\)/);
  /* On the search page a chip narrows the page itself, exactly as the web's
     /feed-search does — never a fake query string, and (unlike the old
     Topics tab) never a navigation away from the results. */
  const search = read("../app/feed-search.tsx");
  assert.match(search, /onPress=\{\(\) => \{ vibrate\("tap"\); setTopic\(item\.key\); \}\}/);
  assert.doesNotMatch(search, /\/search\?q=\$\{item\.label\}/);
  assert.doesNotMatch(search, /pathname: "\/topic\/\[topic\]"/);
});
