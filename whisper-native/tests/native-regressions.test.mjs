import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { bubbleRadii, BUBBLE_RADIUS, BUBBLE_GROUP_RADIUS } from "../lib/bubbleShape.ts";
import { compareMessageCursor, diffTranscriptCache, fetchRecentThroughAnchor, reconcileRecentMessages, reconcileOlderMessages } from "../lib/messageHistoryCore.ts";
import { createRingbackController } from "../lib/calls/ringbackCore.ts";
import { prepareEditorImageCore } from "../lib/prepareEditorImageCore.ts";

const source = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf8");
const row = (id, created_at = "2026-01-01T00:00:00.000Z", extra = {}) => ({ id: String(id).padStart(5, "0"), created_at, ...extra });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
};
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("only incoming bubble geometry changes: every grouped corner is round", () => {
  for (const position of ["single", "first", "middle", "last"]) {
    assert.deepEqual(Object.values(bubbleRadii(position, false)), Array(4).fill(BUBBLE_RADIUS));
  }
  assert.equal(bubbleRadii("middle", true).borderTopRightRadius, BUBBLE_GROUP_RADIUS);
  assert.equal(bubbleRadii("middle", true).borderBottomRightRadius, BUBBLE_GROUP_RADIUS);
  const screen = source("app/conversation.tsx");
  assert.match(screen, /<View\s+style=\{\[styles\.bubble, styles\.bubbleTheirs, bubbleRadii\(position, false\)\]\}/);
  assert.match(screen, /backgroundColor: CHAT\.bubbleIn/);
});

test("keyset pages recover every row even when all timestamps are equal", async () => {
  const data = Array.from({ length: 183 }, (_, i) => row(i + 1));
  const page = async (before) => data.filter((r) => !before || compareMessageCursor(r, before) < 0).slice(-60);
  let cursor = null, result = [];
  for (;;) {
    const rows = await page(cursor);
    result = [...rows, ...result];
    if (rows.length < 60) break;
    cursor = rows[0];
  }
  assert.deepEqual(result, data);
  assert.match(source("lib/dms.ts"), /\.order\("id", \{ ascending: false \}\)/);
  assert.match(source("lib/dms.ts"), /id\.lt\.\$\{before\.id\}/);
});

test("reconnect bridges multiple missed pages instead of skipping a gap", async () => {
  const data = Array.from({ length: 250 }, (_, i) => row(i + 1));
  const calls = [];
  const result = await fetchRecentThroughAnchor(async (before) => {
    calls.push(before?.id ?? null);
    return data.filter((r) => !before || compareMessageCursor(r, before) < 0).slice(-60);
  }, 60, data[49]);
  assert.equal(calls.length, 4);
  assert.equal(result.messages[0].id, row(11).id);
  assert.ok(result.messages.some((message) => message.id === data[49].id));
  assert.equal(result.messages.at(-1).id, data.at(-1).id);
  assert.equal(result.reachedStart, false);
});

test("short and failed refreshes are distinguishable, with no poisoned cursor", async () => {
  const short = await fetchRecentThroughAnchor(async () => [row(1), row(2)], 60, row(1));
  assert.equal(short.reachedStart, true);
  let count = 0;
  await assert.rejects(() => fetchRecentThroughAnchor(async () => {
    if (++count === 1) return [row(4), row(5)];
    throw new Error("offline");
  }, 2, row(1)), /offline/);
  await assert.rejects(() => fetchRecentThroughAnchor(async () => [row(4), row(5)], 2, row(1)), /cursor did not advance/);
  const screen = source("app/conversation.tsx");
  assert.match(screen, /historyError === "latest" \|\| !oldestLoadedRef\.current\) void load\(\)/);
  assert.match(screen, /if \(!historyError\) void loadOlder\(\)/);
});

test("refresh preserves paged history, realtime edits and optimistic arrivals", () => {
  const older = row(1), unchanged = row(5, undefined, { text: "old" });
  const concurrentUpdate = { ...unchanged, text: "read" };
  const removed = row(6), optimistic = { ...row(8), id: "sending-123" };
  const current = [older, concurrentUpdate, removed, optimistic, row(9)];
  const snapshot = new Map([[older.id, older], [unchanged.id, unchanged], [removed.id, removed]]);
  const refreshed = [row(5, undefined, { text: "server-old" }), row(7)];
  const next = reconcileRecentMessages(current, refreshed, snapshot, 2);
  assert.deepEqual(next.map((r) => r.id), [older.id, unchanged.id, row(7).id, optimistic.id, row(9).id].sort((a, b) => a.localeCompare(b)));
  assert.equal(next.find((r) => r.id === unchanged.id).text, "read");
  assert.equal(next.some((r) => r.id === removed.id), false);
  const fullArchive = reconcileRecentMessages([older], [row(5), row(7)], new Map([[older.id, older]]), 2, true);
  assert.deepEqual(fullArchive.map((r) => r.id), [row(5).id, row(7).id]);
});

test("a realtime delete is not resurrected by an older in-flight response", () => {
  const deleted = row(5), retained = row(4);
  const snapshot = new Map([[deleted.id, deleted], [retained.id, retained]]);
  assert.deepEqual(reconcileRecentMessages([retained], [deleted], snapshot, 60).map((r) => r.id), []);
  assert.deepEqual(reconcileOlderMessages([retained], [deleted], snapshot, row(10), 60).map((r) => r.id), []);
});

test("older pages replace their authoritative cached range, not newer or concurrent rows", () => {
  const before = row(10), cachedDeleted = row(8), outside = row(2), updated = row(7, undefined, { text: "changed" });
  const previous = row(7, undefined, { text: "old" });
  const snapshot = new Map([[before.id, before], [cachedDeleted.id, cachedDeleted], [outside.id, outside], [previous.id, previous]]);
  const next = reconcileOlderMessages([outside, updated, cachedDeleted, before], [row(6), row(7)], snapshot, before, 2);
  assert.deepEqual(next.map((r) => r.id), [row(2).id, row(6).id, row(7).id, row(10).id]);
  assert.equal(next.find((r) => r.id === row(7).id).text, "changed");
});

test("cache diffs retain unseen pages and persist edits and deletes", () => {
  const first = row(1), second = row(2);
  const previous = new Map([[first.id, first], [second.id, second]]);
  const edited = { ...second, content: "edited" }, added = row(3);
  const diff = diffTranscriptCache(previous, [edited, added]);
  assert.deepEqual(diff.removed, [first.id]);
  assert.deepEqual(diff.changed, [edited, added]);
  assert.deepEqual([...diff.next.keys()], [second.id, added.id]);
  assert.deepEqual(diffTranscriptCache(new Map(), []).removed, []);
});

test("finite ringback pauses before release and cannot restart after stop during loading", async () => {
  const loading = deferred(), players = [], retired = [];
  const controller = createRingbackController({
    durationMs: 30_000,
    configure: async () => {},
    create: () => {
      const p = { loop: true, volume: 0, plays: 0, pause() { retired.push("pause"); }, play() { this.plays++; }, async seekTo() {} };
      players.push(p); return p;
    },
    waitForLoad: () => loading.promise,
    release: () => retired.push("release"),
    onError: () => assert.fail("cancelled load must not surface as a failure"),
  });
  const deadline = Date.now() + 30_000;
  controller.start(deadline); controller.start(deadline);
  await flush();
  assert.equal(players.length, 1);
  assert.equal(players[0].loop, false);
  assert.equal(players[0].volume, 1);
  controller.stop();
  loading.resolve();
  await flush();
  assert.equal(players[0].plays, 0);
  assert.deepEqual(retired, ["pause", "release"]);
});

test("ringback ignores stale setup after stop and retries after failure", async () => {
  const first = deferred(), second = deferred();
  let configured = 0, creates = 0, plays = 0, releases = 0, errors = 0;
  const player = () => ({ loop: true, volume: 0, pause() {}, play() { plays++; }, async seekTo() {} });
  const controller = createRingbackController({
    durationMs: 30_000,
    configure: () => (++configured === 1 ? first.promise : second.promise),
    create: () => { creates++; return player(); },
    waitForLoad: async () => {}, release: () => releases++, onError: () => errors++,
  });
  const deadline = Date.now() + 30_000;
  controller.start(deadline); controller.stop(); controller.start(deadline);
  first.resolve(); await flush(); assert.equal(creates, 0);
  second.resolve(); await flush(); assert.equal(creates, 1); assert.equal(plays, 1);
  controller.stop(); assert.equal(releases, 1); assert.equal(errors, 0);

  let attempts = 0;
  const failing = createRingbackController({
    durationMs: 30_000,
    configure: async () => { if (++attempts === 1) throw Error("unavailable"); },
    create: player, waitForLoad: async () => {},
    release: () => releases++, onError: () => errors++,
  });
  failing.start(deadline); await flush(); assert.equal(errors, 1);
  failing.start(deadline); await flush(); assert.equal(plays, 2); failing.stop();
});

test("ringback can be started and retired repeatedly without leaking players", async () => {
  const players = [];
  const controller = createRingbackController({
    durationMs: 30_000,
    configure: async () => {},
    create: () => { const player = { loop: true, volume: 0, plays: 0, pauses: 0, releases: 0, pause() { this.pauses++; }, play() { this.plays++; }, async seekTo() {} }; players.push(player); return player; },
    waitForLoad: async () => {},
    release: (player) => { player.releases++; },
    onError: (error) => { throw error; },
  });
  for (let call = 0; call < 50; call++) {
    controller.start(Date.now() + 30_000);
    await flush();
    assert.equal(players[call].loop, false);
    assert.equal(players[call].plays, 1);
    controller.stop();
    controller.stop(); // duplicate terminal events must be harmless
    assert.equal(players[call].pauses, 1);
    assert.equal(players[call].releases, 1);
  }
  assert.equal(players.length, 50);
});

test("photo intake uses Android bounded decoder, rejects unsafe older APKs and validates outputs", async () => {
  const resize = async () => { throw Error("Android must not decode the raw photo in JS"); };
  const result = await prepareEditorImageCore("content://huge", 12000, 8000, 2048, {
    platform: "android", resize,
    prepareAndroid: async (uri, max) => { assert.equal(uri, "content://huge"); assert.equal(max, 2048); return { uri: "file://safe.jpg", width: 2048, height: 1365 }; },
  });
  assert.equal(result.uri, "file://safe.jpg");
  await assert.rejects(() => prepareEditorImageCore("file://huge", 12000, 8000, 2048, { platform: "android", resize }), /Update Whisper/);
  await assert.rejects(() => prepareEditorImageCore("file://bad", 8000, 8000, 2048, {
    platform: "android", resize, prepareAndroid: async () => ({ uri: "file://bad", width: 8000, height: 8000 }),
  }), /safely prepare/);
  assert.deepEqual(await prepareEditorImageCore("file://small", 500, 700, 2048, { platform: "android", resize }), { uri: "file://small", width: 500, height: 700 });
});

test("iOS resize preserves aspect ratio and crop gestures are worklet-safe", async () => {
  const image = await prepareEditorImageCore("file://large", 6000, 3000, 2048, {
    platform: "ios", resize: async (uri, width, height) => ({ uri: `${uri}-resized`, width, height }),
  });
  assert.deepEqual(image, { uri: "file://large-resized", width: 2048, height: 1024 });
  assert.match(source("lib/photoEdit.ts"), /export function clampFreeCropPan[\s\S]*?["']worklet["']/);
  const editor = source("components/chat/PhotoSendPreview.tsx");
  assert.match(editor, /baselineUriRef\.current/);
  assert.match(editor, /generation !== editGenerationRef\.current/);
  assert.match(editor, /if \(!photo \|\| sending \|\| busy \|\| preparing \|\| !editorReady/);
});

// A tiny PostgREST-shaped fake: SELECT rows are capped at 1,000, but HEAD
// count remains exact. It exercises the actual paged/aggregated reader.
function profileDatabase({ failLikes = false, failRpc = false } = {}) {
  const posts = Array.from({ length: 1205 }, (_, i) => ({
    id: String(i + 1).padStart(5, "0"), author_id: "author", author_role: "user",
    created_at: "2026-01-01T00:00:00.000Z", view_count: 2, expires_at: "2030-01-01T00:00:00.000Z",
  }));
  const likes = [
    ...Array.from({ length: 1500 }, (_, i) => ({ post_id: posts[0].id, user_id: `user-${i}` })),
    ...posts.slice(1).map((post) => ({ post_id: post.id, user_id: "viewer" })),
  ];
  let pages = 0, maxConcurrent = 0, concurrent = 0;
  const db = {
    rpc: async () => failRpc ? { data: null, error: Error("rpc unavailable") } : { data: 17, error: null },
    from(table) {
      const q = { filters: [], head: false, amount: Infinity, before: null,
        select(_columns, options) { this.head = Boolean(options?.head); return this; },
        eq(field, value) { this.filters.push((r) => r[field] === value); return this; },
        neq(field, value) { this.filters.push((r) => r[field] !== value); return this; },
        in(field, values) { this.filters.push((r) => values.includes(r[field])); return this; },
        or(filter) { this.before = /id\.lt\.([^),]+)/.exec(filter)?.[1] ?? null; return this; },
        order() { return this; },
        limit(n) { this.amount = n; return this; },
        then(resolve, reject) {
          return (async () => {
            if (table === "public_feed_likes" && failLikes) return { data: null, count: null, error: Error("offline") };
            let rows = (table === "public_feed_posts" ? posts : table === "public_feed_likes" ? likes : [{ user_id: "author" }]).filter((r) => this.filters.every((f) => f(r)));
            if (this.before) rows = rows.filter((r) => r.id < this.before);
            if (table === "public_feed_posts" && !this.head) { pages++; rows.sort((a, b) => b.id.localeCompare(a.id)); }
            if (table === "public_feed_likes" && this.head) {
              concurrent++; maxConcurrent = Math.max(maxConcurrent, concurrent);
              await new Promise((r) => setImmediate(r)); concurrent--;
            }
            return { data: this.head ? null : rows.slice(0, Math.min(this.amount, 1000)), count: rows.length, error: null };
          })().then(resolve, reject);
        },
      };
      return q;
    },
    counters: () => ({ pages, maxConcurrent }),
  };
  return { db, posts, likes };
}

test("profile metrics and viewer likes remain exact beyond PostgREST row limits", async () => {
  const { fetchProfileMetricsWith, fetchProfileLikeSnapshotsWith } = await import("../lib/profileMetricsCore.ts");
  const { db, posts, likes } = profileDatabase();
  const metrics = await fetchProfileMetricsWith(db, "author", "viewer");
  assert.deepEqual(metrics, { whispers: 1205, friends: 17, reactions: likes.length, views: 2410 });
  assert.equal(db.counters().pages, 3);
  const ids = posts.slice(0, 12).map((p) => p.id);
  const snapshot = await fetchProfileLikeSnapshotsWith(db, ids, "viewer");
  assert.equal(snapshot[ids[0]].count, 1500);
  assert.equal(snapshot[ids[0]].liked, false);
  assert.equal(snapshot[ids[1]].liked, true);
  assert.ok(db.counters().maxConcurrent <= 6);
});

test("failed profile reads stay unknown; another user's private friends are not queried", async () => {
  const { fetchProfileMetricsWith, fetchProfileLikeSnapshotsWith } = await import("../lib/profileMetricsCore.ts");
  const { db, posts } = profileDatabase({ failLikes: true, failRpc: true });
  const metrics = await fetchProfileMetricsWith(db, "author", "other");
  assert.equal(metrics.friends, null);
  assert.equal(metrics.reactions, null);
  assert.equal(metrics.views, 2410);
  const snapshots = await fetchProfileLikeSnapshotsWith(db, [posts[0].id], "other");
  assert.deepEqual(snapshots[posts[0].id], { count: null, liked: null });
  const owner = await fetchProfileMetricsWith(db, "author", "author");
  assert.equal(owner.friends, 1);
});

test("profile list identity stays anonymous for every post and ban copy matches web", () => {
  const profile = source("screens/profile/ProfileScreen.tsx");
  assert.match(profile, /profileScopeRef\.current === profileScope && profileLoadRequest\.current === request/);
  assert.match(profile, /loadedScopeRef\.current !== profileScope/);
  assert.match(profile, /if \(scope !== profileScopeRef\.current\) return/);
  /* The header keeps the anonymous handle by default. The ONLY exception is
     the gated public link: an outside guest may see the owner's real name
     when the server released it, and a signed-in visitor never does. */
  assert.match(profile, /const name = mode === "own" \? \(profile\?\.display_name\?\.trim\(\) \|\| profile\?\.username \|\| fallbackName\) : fallbackName;/,
    "an outside visitor only ever sees the anonymous handle; the owner sees their own name");
  assert.doesNotMatch(profile, /post\.author_(display_name|username|avatar_url)/);
  const identity = profile.slice(profile.indexOf("  const identityFor ="), profile.indexOf("  /* Optimistic like"));
  assert.doesNotMatch(identity, /post\.is_anonymous|author_display_name|author_avatar_url|author_username/);
  assert.match(profile, /displayName: anonNameFor\(post\.author_id\)/);
  assert.match(profile, /likeSyncRef\.current\(\[postId\]\)/);
  assert.match(profile, /pendingLikes\.current\.has\(id\)/);
  assert.match(source("lib/feed.ts"), /\.gt\("expires_at", new Date\(\)\.toISOString\(\)\)/);
  const ban = source("app/banned.tsx");
  for (const text of ["You&apos;ve been banned from Whisper", "Contact Support", "Sign out", "Nothing you sent has been deleted"]) assert.ok(ban.includes(text));
  assert.match(source("lib/bans.ts"), /last server verdict/);
});

