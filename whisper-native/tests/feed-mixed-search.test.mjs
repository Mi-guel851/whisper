/**
 * SLICE 4 — ONE SEARCH, THREE KINDS OF ANSWER.
 *
 * X opens search on tabs (Top, People, …) because a person typing "love" may
 * want the topic and a person pasting a link wants that account. Ours searched
 * whisper text only, so a topic had no searchable name and an account could only
 * be found by scrolling Discover.
 *
 * The two matching functions are RUN below. The identity rule they obey is the
 * important part, and it is asserted rather than assumed: Whisper shows people
 * as their anon name, and a username is a shared-link secret (`/u/<username>`
 * with `publicLinkIdentity`). So People matches the name the app already shows,
 * a handle is only a fallback that resolves to an id, and **no result row may
 * print a username**.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  SEARCH_TABS,
  handleFromQuery,
  looksLikeHandle,
  matchPeople,
  matchTopics,
  scoreMatch,
} from "../lib/searchCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const screen = read("../app/feed-search.tsx");
const people = read("../lib/peopleSearch.ts");
const core = read("../lib/searchCore.ts");

const TOPICS = [
  { key: "confession", label: "Confession", emoji: "🤐" },
  { key: "advice", label: "Advice", emoji: "🧭" },
  { key: "love", label: "Love", emoji: "💜" },
  { key: "vent", label: "Vent", emoji: "🌧️" },
];

/* ===================================================================== *
 * 1. The ladder                                                         *
 * ===================================================================== */

test("a whole name beats a prefix, and a prefix beats a word inside a name", () => {
  assert.equal(scoreMatch("love", "love"), 0, "exact");
  assert.equal(scoreMatch("LOV", "Love"), 1, "prefix, case-insensitive");
  assert.equal(scoreMatch("4821", "Mystery.4821"), 2, "a word inside an anon name");
  assert.equal(scoreMatch("stery", "Mystery.4821"), 3, "a substring");
  assert.equal(scoreMatch("zzz", "Mystery.4821"), -1, "no match");
  /* Nothing to match against, or nothing to match: no result, not a crash. */
  assert.equal(scoreMatch("", "Love"), -1);
  assert.equal(scoreMatch("   ", "Love"), -1);
  assert.equal(scoreMatch("love", ""), -1);
});

/* ===================================================================== *
 * 2. Topics                                                             *
 * ===================================================================== */

test("a topic is found by its label or by its slug", () => {
  assert.deepEqual(matchTopics("love", TOPICS).map((topic) => topic.key), ["love"]);
  assert.deepEqual(matchTopics("LOV", TOPICS).map((topic) => topic.key), ["love"]);
  /* The slug is what the route takes, so it has to be typeable too. */
  assert.deepEqual(matchTopics("confess", TOPICS).map((topic) => topic.key), ["confession"]);
  assert.deepEqual(matchTopics("vent", TOPICS).map((topic) => topic.key), ["vent"]);
});

test("the best match leads, and the list is bounded", () => {
  /* "e" is in three of the four; the exact one still wins. */
  const matched = matchTopics("vent", TOPICS, 3).map((topic) => topic.key);
  assert.equal(matched[0], "vent");
  assert.ok(matched.length <= 3);
  assert.deepEqual(matchTopics("e", TOPICS, 2).length, 2);
  assert.deepEqual(matchTopics("zzz", TOPICS), []);
  assert.deepEqual(matchTopics("love", TOPICS, 0), [], "a zero limit shows nothing");
  assert.deepEqual(matchTopics("love", []), [], "no vocabulary, no results");
});

test("ties are stable, so two runs of the same query agree", () => {
  const first = matchTopics("o", TOPICS, 4).map((topic) => topic.key);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    assert.deepEqual(matchTopics("o", TOPICS, 4).map((topic) => topic.key), first);
  }
});

/* ===================================================================== *
 * 3. People                                                             *
 * ===================================================================== */

const PEOPLE = [
  { id: "a", name: "Mystery.4821" },
  { id: "b", name: "Mystery.1102", friend: true },
  { id: "c", name: "Whisper.7777" },
];

test("people are matched on the name the app shows them by", () => {
  assert.deepEqual(matchPeople("whisper", PEOPLE).map((person) => person.id), ["c"]);
  assert.deepEqual(matchPeople("4821", PEOPLE).map((person) => person.id), ["a"]);
  /* The whole anon name, however it was typed. */
  assert.deepEqual(matchPeople("Mystery.1102", PEOPLE).map((person) => person.id), ["b"]);
  assert.deepEqual(matchPeople("nobody", PEOPLE), []);
  assert.deepEqual(matchPeople("", PEOPLE), []);
});

test("the friend flag survives matching, so a result can say so", () => {
  const matched = matchPeople("mystery", PEOPLE);
  assert.deepEqual(matched.map((person) => person.id), ["a", "b"]);
  assert.equal(matched[1].friend, true);
  assert.equal(matched[0].friend, undefined);
});

test("People results are bounded and stable, like everything else here", () => {
  const crowd = Array.from({ length: 40 }, (_, index) => ({ id: `p${index}`, name: `Mystery.${1000 + index}` }));
  assert.equal(matchPeople("mystery", crowd).length, 12);
  assert.equal(matchPeople("mystery", crowd, 3).length, 3);
  assert.equal(matchPeople("mystery", crowd, 0).length, 0);
  const first = matchPeople("mystery", crowd).map((person) => person.id);
  assert.deepEqual(matchPeople("mystery", crowd).map((person) => person.id), first);
});

test("only a handle-shaped query triggers the exact lookup", () => {
  /* The shape `fetchProfileByUsername` accepts, with or without the `@`. */
  assert.equal(looksLikeHandle("ada"), true);
  assert.equal(looksLikeHandle("@ada_1"), true);
  assert.equal(handleFromQuery("  @Ada_1  "), "ada_1");
  /* An anon name is not a handle: it has a dot and a number after it, and
     treating it as one would send the pool lookup chasing a username. */
  assert.equal(looksLikeHandle("Mystery.4821"), false);
  assert.equal(handleFromQuery("Mystery.4821"), null);
  assert.equal(looksLikeHandle("ab"), false, "too short");
  assert.equal(handleFromQuery("a".repeat(21)), null, "too long");
  assert.equal(looksLikeHandle("two words"), false);
});

/* ===================================================================== *
 * 4. The screen                                                         *
 * ===================================================================== */

test("the search screen carries all three tabs, in X's order", () => {
  assert.equal(SEARCH_TABS.map((tab) => tab.key).join(","), "top,people,topics");
  assert.match(screen, /const \[tab, setTab\] = useState<SearchTabKey>\("top"\);/);
  assert.match(screen, /\{SEARCH_TABS\.map\(\(option\) => \{/);
  assert.match(screen, /accessibilityRole="tab"/);
  assert.match(screen, /accessibilityLabel=\{`\$\{option\.label\} results`\}/);
  assert.match(screen, /style=\{\[styles\.tab, selected && styles\.tabOn\]\}/);
  /* The whisper-text search that already existed is the Top tab, untouched. */
  assert.match(screen, /\{tab === "top" \? \(/);
});

test("the People pool is read once, not once per keystroke", () => {
  assert.match(screen, /if \(tab !== "people" \|\| pool \|\| poolState === "loading" \|\| !userId\) return;/);
  assert.match(screen, /fetchPeoplePool\(userId\)/);
  /* Matching is local: no request in the results path. */
  const matcher = screen.slice(screen.indexOf("const peopleResults = useMemo("), screen.indexOf("/* Topics are local data"));
  assert.ok(!/fetch|supabase|resolveHandle/.test(matcher), "the results path must not hit the network");
  /* The pool window is bounded and comes from the scan Discover already uses. */
  assert.match(people, /export const PEOPLE_POOL_SIZE = 120;/);
  assert.match(people, /const \{ people \} = await fetchDiscoverPage\(userId, 0, PEOPLE_POOL_SIZE, related\);/);
});

test("a pasted handle resolves to one account, and only when it is handle-shaped", () => {
  assert.match(screen, /const handle = handleFromQuery\(query\);/);
  assert.match(screen, /if \(!handle \|\| tab !== "people"\) \{/);
  assert.match(screen, /void resolveHandle\(handle\)\.then\(\(id\) => \{/);
  assert.match(people, /export async function resolveHandle\(handle: string\): Promise<string \| null> \{/);
  assert.match(people, /const found = await fetchProfileByUsername\(handle\)\.catch\(\(\) => null\);/);
  /* A failed lookup is no extra result, never a broken tab. */
  assert.match(people, /A failure\n \* returns null/);
});

test("the known-people rule is the app's one rule, reused", () => {
  assert.match(screen, /import \{ filterFollowSuggestions \} from "@\/lib\/whoToFollowCore";/);
  assert.match(screen, /const base = pool\s*\n?\s*\? filterFollowSuggestions\(\{/);
  assert.match(screen, /blockedIds: pool\.related\.blockedUserIds,/);
  assert.match(screen, /pendingIds: pool\.related\.pendingIds,/);
});

test("no result row can print a username", () => {
  /* The rule this whole file exists for. People are rendered by the name the
     app gives them; the id is what a route takes. */
  const peopleTab = screen.slice(screen.indexOf('{tab === "people" ? ('), screen.indexOf('{tab === "topics" ? ('));
  assert.ok(!/\busername\b/.test(peopleTab), "the People tab must not mention a username");
  assert.match(peopleTab, /<Text style=\{styles\.personName\} numberOfLines=\{1\}>\{item\.name\}<\/Text>/);
  assert.match(peopleTab, /router\.push\(\{ pathname: "\/u", params: \{ userId: item\.id \} \}\)/);
  /* And the matching input is the anon name, built from `useAnonNames`. */
  assert.match(screen, /const peopleNames = useAnonNames\(peopleIds\);/);
  assert.ok(!/name: (item|row)\.username/.test(screen), "no username may reach a result's name");
});

test("Topics are local, and each one opens its page", () => {
  assert.match(screen, /const topicResults = useMemo\(\(\) => matchTopics\(query, FEED_TOPICS, TOPIC_RESULT_LIMIT\), \[query\]\);/);
  assert.match(screen, /data=\{active \? topicResults : FEED_TOPICS\.slice\(0, TOPIC_RESULT_LIMIT\)\}/);
  assert.match(screen, /router\.push\(\{ pathname: "\/topic\/\[topic\]", params: \{ topic: item\.key \} \}\)/);
  assert.match(screen, /accessibilityLabel=\{`Open the \$\{item\.label\} topic`\}/);
  /* With an empty field the tab still lists every topic, so a topic is reachable
     without knowing its name. */
  assert.match(screen, /Every topic in Whisper\./);
});

test("every tab has an honest empty state", () => {
  /* People: the pool is a window, and the copy says so rather than pretending
     every account was searched. */
  assert.match(screen, /No account in the recent people list is called/);
  assert.match(screen, /The people list could not be loaded\. Check your connection and try again\./);
  assert.match(screen, /Find a person/);
  assert.match(screen, /the one shown on their posts/);
  /* Topics: a fixed set of eight. */
  assert.match(screen, /Topics are a fixed set of eight\./);
  /* And a way out of a dead end. */
  assert.match(screen, /<Text style=\{styles\.retryText\}>Open Discover<\/Text>/);
});

test("the search core stays pure, because it is what the tests run", () => {
  assert.ok(!/^import /m.test(core), "lib/searchCore must not import anything");
  assert.ok(!/^import /m.test(read("../lib/feedTrends.ts")), "lib/feedTrends must not import anything");
});
