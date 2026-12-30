import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { test } from "node:test";

import { asIdArray, asIdSet, guardJsonSafety } from "../lib/cacheIds.ts";

/**
 * THE FRIENDS CRASH, PINNED.
 *
 * The screen died with "undefined is not a function" on the second launch after
 * a successful visit. Nothing was missing: the cached friend bundle held three
 * live `Set`s, `JSON.stringify` wrote `{}` for each of them, the next cold
 * launch hydrated those empty objects, and the first render called
 * `blockedIds.has(...)` on one. The declared type said `Set<string>` the whole
 * time — which is why the crash survived every static reading.
 *
 * These are the two halves of the rule that came out of it:
 *   - the cache holds JSON-safe values (arrays of ids), always;
 *   - a `Set` is rebuilt from whatever the cache holds, including the `{}` an
 *     older build already wrote onto people's phones.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("a Set that went through JSON is exactly the crash, and asIdSet repairs it", () => {
  const cached = JSON.parse(JSON.stringify({ blockedUserIds: new Set(["user-1"]) }));
  assert.deepEqual(cached, { blockedUserIds: {} });
  assert.equal(typeof cached.blockedUserIds.has, "undefined", "the old payload's `.has` is undefined");

  const repaired = asIdSet(cached.blockedUserIds);
  assert.equal(typeof repaired.has, "function");
  assert.equal(repaired.size, 0, "an empty object means \"no ids\", never a crash");
});

test("asIdSet takes arrays, Sets, and the legacy empty object", () => {
  assert.deepEqual([...asIdSet(["a", "b"])], ["a", "b"]);
  assert.deepEqual([...asIdSet(new Set(["a"]))], ["a"]);
  assert.equal(asIdSet(undefined).size, 0);
  assert.equal(asIdSet(null).size, 0);
  assert.equal(asIdSet({}).size, 0, "the shape an older build wrote for a Set");
  assert.equal(asIdSet("not-an-array").size, 0);
  assert.equal(asIdSet([1, "a", null, ""]).size, 1, "only non-empty strings are ids");
});

test("asIdArray is the write half, and the round trip keeps every id", () => {
  const blocked = new Set(["user-1", "user-2"]);
  const payload = { related: { blockedUserIds: asIdArray(blocked) } };
  assert.deepEqual(payload.related.blockedUserIds, ["user-1", "user-2"], "on disk: an array, not {}");
  const restored = asIdSet(JSON.parse(JSON.stringify(payload)).related.blockedUserIds);
  assert.deepEqual([...restored], ["user-1", "user-2"]);
  assert.equal(restored.has("user-2"), true);
  assert.deepEqual(asIdArray(null), []);
  assert.deepEqual(asIdArray(undefined), []);
});

test("the guard names the payload that would have been written as {}", () => {
  const warnings = [];
  const original = console.warn;
  console.warn = (message) => warnings.push(String(message));
  try {
    const replacer = guardJsonSafety("friends:user-1");
    const value = new Set(["user-1"]);
    /* The replacer must pass the value through unchanged — it observes, it does
       not rewrite; the fix is the caller caching an array. */
    assert.equal(replacer("blockedUserIds", value), value);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /friends:user-1: blockedUserIds is a Set/);
    /* Once per key: a hot screen must not spam. */
    replacer("friendIds", new Set());
    assert.equal(warnings.length, 1);
    /* Plain data is silent. */
    guardJsonSafety("other")(("rows"), [{ id: "1" }]);
    assert.equal(warnings.length, 1);
  } finally {
    console.warn = original;
  }
});

test("the friends cache stores arrays and rebuilds Sets on the way in", () => {
  const friends = read("../app/friends.tsx");
  const bundle = read("../lib/friendsBundle.ts");
  assert.match(bundle, /export type CachedRelatedIds = \{ friendIds: string\[\]; pendingIds: string\[\]; blockedUserIds: string\[\] \}/);
  assert.match(bundle, /related: relatedToCache\(bundle\.related\),/);
  assert.match(friends, /if \(saved\.related\) setRelated\(relatedFromCache\(saved\.related\)\);/);
  /* The derivation the crash ran into must be able to take ANY input. */
  assert.match(friends, /const blockedIds = useMemo\(\(\) => asIdSet\(related\?\.blockedUserIds\), \[related\]\);/);
  /* Old builds still have `{}` on disk for those three keys, so hydration has
     to go through the tolerant reader rather than trusting the array type. */
  assert.match(bundle, /friendIds: asIdSet\(saved\.friendIds\)/);
  assert.match(bundle, /blockedUserIds: asIdSet\(saved\.blockedUserIds\)/);
});

test("every cache write goes through the guard", () => {
  const cache = read("../lib/offlineCache.ts");
  assert.match(cache, /import \{ guardJsonSafety \} from "\.\/cacheIds";/);
  assert.match(
    cache,
    /JSON\.stringify\(\{ v: VERSION, at, data \} satisfies Envelope<T>, guardJsonSafety\(key\)\)/
  );
});

test("no cache payload in the app declares a Set or a Map member", () => {
  /* The rule, not just the instance: a `Set` in a cached shape is a `{}` on
     disk and a crash on the next launch. */
  const offenders = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      const path = `${dir}/${entry}`;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!/\.tsx?$/.test(entry)) continue;
      const source = readFileSync(path, "utf8");
      for (const match of source.matchAll(/type\s+(\w*Cache)\s*=\s*\{([\s\S]*?)\n\};/g)) {
        const [, name, body] = match;
        if (/\bSet<|\bMap</.test(body)) {
          offenders.push(`${path}: ${name} holds a ${/\bSet</.test(body) ? "Set" : "Map"}`);
        }
      }
    }
  };
  walk(new URL("../app", import.meta.url).pathname);
  walk(new URL("../components", import.meta.url).pathname);
  assert.deepEqual(offenders, [], "cache a JSON-safe shape; rebuild collections on read");
});
