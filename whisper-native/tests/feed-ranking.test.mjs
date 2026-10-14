/*
 * First-party feed ranking: fixtures with a fixed clock, the invariants the
 * sorts must keep, and the wiring that makes the fallback path use them.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { RANK_WEIGHTS, orderFeedRows, rankFeedRows } from "../lib/feedRanking.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const NOW = Date.parse("2026-10-14T12:00:00Z");
const hoursAgo = (h) => new Date(NOW - h * 3_600_000).toISOString();

const post = (id, hours, extra = {}) => ({
  id,
  author_id: "author-" + id,
  body: "body " + id,
  whisper_link: "",
  created_at: hoursAgo(hours),
  expires_at: hoursAgo(hours - 24),
  ...extra,
});

/* Fixtures. Names describe the case, not the expected answer. */
const fresh = post("fresh", 0.5, { like_count: 4, reply_count: 1, view_count: 20, topic: "funny" });
const old = post("old", 20, { like_count: 60, reply_count: 12, view_count: 900, topic: "deep" });
const middling = post("middling", 3, { like_count: 10, reply_count: 2, view_count: 80, topic: "love" });
const bare = post("bare", 6); // no counts at all, as the fallback often sees
const ids = (list) => list.map((entry) => entry.id ?? entry.post.id);

test("new is strictly newest first, whatever the counts say", () => {
  const order = orderFeedRows([old, fresh, bare, middling], "new", { now: NOW });
  assert.deepEqual(order.map((p) => p.id), ["fresh", "middling", "bare", "old"]);
});

test("trending decays with age: identical engagement scores lower when older", () => {
  const twin = (hours) => post("twin-" + hours, hours, { like_count: 10, reply_count: 2, view_count: 50 });
  const [younger, older] = rankFeedRows([twin(2), twin(30)], "trending", { now: NOW });
  assert.equal(younger.post.id, "twin-2");
  assert.ok(younger.score > older.score);
});

test("trending on the fallback uses lifetime totals, and its reasons say so", () => {
  // The server's trending counts only the last 6 hours. The fallback cannot,
  // so a heavily viewed old post can still lead. That divergence is recorded in
  // lib/feedRanking.ts; this test pins the behaviour so it cannot change quietly.
  const order = orderFeedRows([old, fresh], "trending", { now: NOW });
  assert.equal(order[0].id, "old");
  const reasons = rankFeedRows([old], "trending", { now: NOW })[0].reasons;
  assert.ok(reasons.some((r) => /900 views/.test(r)));
});

test("trending ranks by heat, so a higher score ranks first", () => {
  const ranked = rankFeedRows([fresh, middling, old], "trending", { now: NOW });
  for (let i = 1; i < ranked.length; i += 1) {
    assert.ok(ranked[i - 1].score >= ranked[i].score, "scores must be non-increasing");
  }
});

test("for_you lifts a topic the viewer engages with", () => {
  const twoLoveLikes = { love: 2 };
  const withoutAffinity = rankFeedRows([middling, fresh], "for_you", { now: NOW });
  const withAffinity = rankFeedRows([middling, fresh], "for_you", { now: NOW, affinity: twoLoveLikes });
  const scoreOf = (ranked, id) => ranked.find((r) => r.post.id === id).score;
  const gain = scoreOf(withAffinity, "middling") / scoreOf(withoutAffinity, "middling");
  assert.ok(Math.abs(gain - (1 + 2 * RANK_WEIGHTS.affinityPerLike)) < 1e-9, `gain was ${gain}`);
});

test("for_you affinity boost is capped, so one enthusiasm cannot dominate", () => {
  const many = rankFeedRows([middling], "for_you", { now: NOW, affinity: { love: 100 } })[0].score;
  const base = rankFeedRows([middling], "for_you", { now: NOW, affinity: { other: 1 } })[0].score;
  assert.ok(Math.abs(many / base - (1 + RANK_WEIGHTS.affinityCap)) < 1e-9);
});

test("for_you demotes posts the viewer already scrolled past but keeps them", () => {
  const seen = new Set(["fresh"]);
  const ranked = rankFeedRows([fresh, middling], "for_you", { now: NOW, seen });
  const freshEntry = ranked.find((r) => r.post.id === "fresh");
  assert.ok(freshEntry, "a seen post must still be present");
  assert.ok(freshEntry.reasons.some((reason) => /scrolled past/.test(reason)));
  const unseen = rankFeedRows([fresh], "for_you", { now: NOW })[0].score;
  assert.ok(Math.abs(freshEntry.score / unseen - RANK_WEIGHTS.seenMultiplier) < 1e-9);
});

test("every for_you explanation says what was and was not known", () => {
  const ranked = rankFeedRows([bare], "for_you", { now: NOW });
  assert.ok(ranked[0].reasons.some((r) => /Posted 6h ago/.test(r)));
  assert.ok(ranked[0].reasons.some((r) => /No topic history/.test(r)), "no affinity data must be stated");
});

test("discussed orders by replies, and says when there are no reply counts", () => {
  const ordered = orderFeedRows([bare, middling, old], "discussed", { now: NOW });
  assert.equal(ordered[0].id, "old", "12 replies beat 2 replies");
  const noCounts = rankFeedRows([bare, post("older", 30)], "discussed", { now: NOW });
  assert.equal(noCounts[0].post.id, "bare", "with no counts, the newer post wins the time tie-break");
  assert.ok(noCounts[0].reasons.some((r) => /No reply counts/.test(r)));
});

test("a post with an unreadable time sinks to the bottom and says why", () => {
  const broken = { ...post("broken", 1), created_at: "not a date" };
  for (const sort of ["trending", "for_you", "discussed"]) {
    const ranked = rankFeedRows([broken, fresh], sort, { now: NOW });
    assert.equal(ranked[ranked.length - 1].post.id, "broken", sort);
    assert.ok(ranked[ranked.length - 1].reasons.some((r) => /Unknown post time/.test(r)));
  }
});

test("ties break newest first, and the input array is not mutated", () => {
  const a = post("a", 2, { like_count: 3 });
  const b = post("b", 1, { like_count: 3 });
  const hourAgoScores = rankFeedRows([a, b], "trending", { now: NOW }).map((r) => r.post.id);
  const input = [a, b];
  const snapshot = input.map((p) => p.id);
  orderFeedRows(input, "trending", { now: NOW });
  assert.deepEqual(input.map((p) => p.id), snapshot, "input order must be untouched");
  assert.equal(hourAgoScores[0], "b", "the newer of two equal scores wins");
});

test("ranking an empty window is empty, not an error", () => {
  for (const sort of ["new", "trending", "discussed", "for_you"]) {
    assert.deepEqual(rankFeedRows([], sort, { now: NOW }), []);
  }
});

test("the fallback path ranks with the requested sort instead of ignoring it", () => {
  const feed = read("../lib/feed.ts");
  assert.match(feed, /import \{ orderFeedRows \} from "\.\/feedRanking"/);
  assert.match(feed, /orderFeedRows\(filtered, query\.sort, \{ now: Date\.now\(\) \}\)/);
  assert.doesNotMatch(feed, /The fallback ignores the server's ranking/);
});

test("the ranking module states it is first-party and claims no other product's algorithm", () => {
  const module = read("../lib/feedRanking.ts");
  assert.match(module, /not claim to be, any other product's algorithm/);
  assert.match(module, /FIRST-PARTY FEED RANKING/);
});
