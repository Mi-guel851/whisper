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

test("the search screen carries Top/Latest only — the result-type tabs are gone", () => {
  /* 2026-12-16 — the native screenshot showed People/Media/Topics as huge
     stretched vertical pills and no search input: those were this screen's
     own category row. The web /feed-search has no result-type tabs at all —
     only the Top/Latest segment — so the row is removed outright. */
  assert.equal(SEARCH_TABS.map((tab) => tab.key).join(","), "top,latest,people,media,topics");
  assert.match(screen, /const \[tab, setTab\] = useState<SearchTabKey>\("top"\);/);
  assert.match(screen, /SEARCH_TABS\.filter\(\(option\) => option\.key === "top" \|\| option\.key === "latest"\)\.map\(\(option\) => \{/);
  assert.doesNotMatch(screen, /SEARCH_TABS\.filter\(\(option\) => option\.key === "people"/);
  assert.doesNotMatch(screen, /\{postTab \? \(/);
  assert.match(screen, /accessibilityRole="tab"/);
  assert.match(screen, /accessibilityLabel=\{`\$\{option\.label\} results`\}/);
  assert.match(screen, /style=\{\[styles\.sortTab, selected && styles\.sortTabOn\]\}/);
  /* The whisper-text search that already existed is the Top tab, untouched. */
  assert.match(screen, /Search whispers/);
  assert.match(screen, /Find your next conversation/);
  assert.match(screen, /Explore topics/);
  assert.match(screen, /const browsePosts = tab === "top" \|\| tab === "latest"/);
  /* Posts are the only result list: no media mode, no per-type gating. */
  assert.match(screen, /const active = query\.length > 0 \|\| topic !== null;/);
  assert.match(screen, /if \(!active && !browsePosts\) \{/);
  assert.doesNotMatch(screen, /tab === "media"/);
  assert.doesNotMatch(screen, /\|\| !postTab/);
});

test("People search uses the server and ignores superseded replies", () => {
  assert.match(screen, /searchPeoplePage\(peopleTerm,/);
  assert.match(screen, /request !== peopleRequest\.current/);
  assert.match(people, /rpc\("search_anonymous_people"/);
  assert.match(people, /if \(error\) throw error/);
});

test("server people search returns only anonymous identity fields", () => {
  assert.match(people, /name: row\.anon_name/);
  assert.doesNotMatch(people.slice(people.indexOf('export async function searchPeople')), /row\.(?:username|display_name|avatar_url)/);
});

test("no result row can print a username", () => {
  /* The rule this whole file exists for. People are rendered by the name the
     app gives them; the id is what a route takes. The People block is now
     inline in the list header — there is no People tab to slice out. */
  const peopleSection = screen.slice(screen.indexOf("const renderPeopleSection"), screen.indexOf("const renderDiscovery"));
  assert.ok(peopleSection.length > 0, "the inline People section must exist");
  assert.ok(!/\busername\b/.test(peopleSection), "the People section must not mention a username");
  assert.match(peopleSection, /<SearchHighlight text=\{person\.name\} terms=\{highlightTerms\} \/>/);
  assert.match(peopleSection, /router\.push\(\{ pathname: "\/u", params: \{ userId: person\.id \} \}\)/);
  /* And the matching input is the anon name, built from `useAnonNames`. */
  assert.match(people, /name: row\.anon_name/);
  assert.ok(!/name: (item|row)\.username/.test(screen), "no username may reach a result's name");
});

test("Topics are local, and the chips narrow the page in place", () => {
  /* The web's grammar: a substring match over the fixed eight, unlimited —
     no ranked sample, no separate Topics tab with its own list. */
  assert.match(screen, /const visibleTopics = useMemo\(\(\) => \{/);
  assert.match(screen, /const needle = query\.trim\(\)\.toLowerCase\(\);/);
  assert.match(screen, /FEED_TOPICS\.filter\(\(topic\) => topic\.label\.toLowerCase\(\)\.includes\(needle\)\)/);
  assert.match(screen, /visibleTopics\.map\(\(item\) => \(/);
  /* A chip sets the topic filter — exactly what /feed-search does — rather
     than navigating away or re-typing a query string. */
  assert.match(screen, /onPress=\{\(\) => \{ vibrate\("tap"\); setTopic\(item\.key\); \}\}/);
  assert.doesNotMatch(screen, /matchTopics\(/);
  assert.doesNotMatch(screen, /pathname: "\/topic\/\[topic\]"/);
  /* With an empty field every topic is reachable without knowing its name. */
  assert.doesNotMatch(screen, /\btopicResults\b/);
});

test("every section has an honest empty state", () => {
  /* Browse and query results — the one list on the page. */
  assert.match(screen, /No whispers match/);
  assert.match(screen, /Nothing here yet/);
  /* People, inline above the posts, with the web's own copy for each state:
     loading, no match, failure with a retry, and a way to load more. */
  assert.match(screen, /Finding people…/);
  assert.match(screen, /No people match this search\. Try their anonymous name\./);
  assert.match(screen, /Couldn’t load people\. Retry/);
  assert.match(screen, /Show more people/);
  assert.match(screen, /setPeopleRetry\(\(n\) => n \+ 1\)/);
});

test("the search core stays pure, because it is what the tests run", () => {
  assert.ok(!/^import /m.test(core), "lib/searchCore must not import anything");
  assert.ok(!/^import /m.test(read("../lib/feedTrends.ts")), "lib/feedTrends must not import anything");
});

