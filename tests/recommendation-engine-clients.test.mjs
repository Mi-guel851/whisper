import {localeFeedPage} from '../shared/localeFeedRpc.ts';
/**
 * Web & Expo React Native Recommendation Client Parity Tests
 *
 * Verifies:
 *   1. Web viewport dwell/skip tracker (`createFeedInterestTracker`) and priority
 *      coalescing / idempotent `event_id` queue (`queueFeedInterestEvents` + `flushFeedInterestQueue`).
 *   2. Native `fetchRecommendedFeedPage` automatic single-retry recovery when a
 *      server ranking session expires (`22023`), matching Web behavior, plus
 *      `dwell_ms` & `event_id` forwarding in `recordFeedInterest`.
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { loadStripped } from "../whisper-native/tests/helpers/load-stripped.mjs";

const require = createRequire(import.meta.url);
const loadTsx = require("../whisper-native/tests/helpers/load-tsx.cjs");

const ROOT = process.cwd();
const WEB_TARGET = path.join(ROOT, "lib/feedRecommendations.ts");

function loadWebRecommendations({ rpcImpl, getSessionImpl }) {
  const supabaseClient = {
    auth: {
      getSession: getSessionImpl ?? (async () => ({ data: { session: { user: { id: "11111111-1111-4111-8111-111111111111" } } } })),
    },
    rpc: rpcImpl,
  };
  return loadTsx(WEB_TARGET, {
    "@/shared/localeFeedRpc": {localeFeedPage},
    "@/lib/localePreferences": {localePreferences:{getDeviceLanguages:()=>["fr"]}},
    "@/lib/supabase/client": {
      supabase: supabaseClient,
    },
    "@/lib/feedApi": {
      fetchFeedPage: async () => ({ rows: [], hasMore: false }),
      withFeedAuthorIdentity: async (rows) => rows,
    },
    "@/lib/requestDeadline": {
      withRequestDeadline: async (work) => await work,
    },
  });
}

test("web createFeedInterestTracker distinguishes brief skips from meaningful reads and ignores background resets", () => {
  const mod = loadWebRecommendations({ rpcImpl: async () => ({ data: null, error: null }) });
  let now = 10_000;
  const events = [];
  const tracker = mod.createFeedInterestTracker((batch) => events.push(...batch), () => now);

  const postQuick = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
  const postSkip = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
  const postRead = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
  const postBackground = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4";

  tracker.update([postQuick]);
  now += 220;
  tracker.update([]); // < 450ms -> ignored

  tracker.update([postSkip]);
  now += 820;
  tracker.update([]); // 450..1499ms -> skip

  tracker.update([postRead]);
  now += 4_600;
  tracker.update([]); // >= 1500ms -> read with dwell_ms

  tracker.update([postBackground]);
  now += 60_000;
  tracker.reset(); // tab hidden -> must not emit artificial 60s read
  tracker.update([]);

  assert.equal(events.length, 2);
  assert.equal(events[0].post_id, postSkip);
  assert.equal(events[0].kind, "skip");
  assert.equal(events[0].dwell_ms, 820);

  assert.equal(events[1].post_id, postRead);
  assert.equal(events[1].kind, "read");
  assert.equal(events[1].dwell_ms, 4600);
});

test("web queueFeedInterestEvents coalesces higher-priority signals per post and preserves event_id across retry", async () => {
  const calls = [];
  let failOnce = true;
  const viewerId = "22222222-2222-4222-8222-222222222222";
  const mod = loadWebRecommendations({
    getSessionImpl: async () => ({ data: { session: { user: { id: viewerId } } } }),
    rpcImpl: async (name, args) => {
      calls.push({ name, args: JSON.parse(JSON.stringify(args)) });
      if (failOnce) {
        failOnce = false;
        return { data: null, error: { code: "08006", message: "transient network timeout" } };
      }
      return { data: null, error: null };
    },
  });

  const postA = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
  const postB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2";

  // Queue skip -> read -> open on postA, and not_interested -> read on postB
  mod.queueFeedInterestEvents(viewerId, [
    { post_id: postA, kind: "skip", dwell_ms: 600 },
    { post_id: postA, kind: "read", dwell_ms: 3200 },
    { post_id: postA, kind: "open" },
    { post_id: postB, kind: "not_interested" },
    { post_id: postB, kind: "read", dwell_ms: 5000 },
  ]);

  // First flush fails transiently -> items stay queued with their exact event_ids
  await mod.flushFeedInterestQueue();
  assert.equal(calls.length, 1);

  // Second flush succeeds with identical event_ids for server-side idempotency
  await mod.flushFeedInterestQueue();
  assert.equal(calls.length, 2);

  const firstBatch = calls[0].args.p_events;
  const secondBatch = calls[1].args.p_events;
  assert.deepEqual(secondBatch, firstBatch);

  const byPost = new Map(secondBatch.map((e) => [e.post_id, e]));
  assert.equal(byPost.get(postA).kind, "open");
  assert.equal(byPost.get(postA).dwell_ms, 3200);
  assert.equal(byPost.get(postB).kind, "not_interested");
  assert.equal(calls[1].args.p_owner, viewerId);
});

test("native fetchRecommendedFeedPage recovers once from expired 22023 session and forwards dwell_ms + event_id", async () => {
  const rpcCalls = [];
  const sampleRow = {
    id: "cccccccc-cccc-4ccc-8ccc-ccccccccccc1",
    author_id: "dddddddd-dddd-4ddd-8ddd-ddddddddddd1",
    body: "Fresh native post after expired session recovery",
    whisper_link: "",
    created_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + 86_400_000).toISOString(),
    is_anonymous: true,
    view_count: 10,
    like_count: 2,
    reply_count: 1,
    repost_count: 0,
  };

  const nativeMod = loadStripped(
    new URL("../whisper-native/lib/feedRecommendations.ts", import.meta.url),
    {
      "../../shared/localeFeedRpc":{localeFeedPage},
      "./localePreferences":{localePreferences:{getDeviceLanguages:()=>["fr"]}},
      "./supabase": {
        supabase: {
          rpc: (name, args) => { const promise=(async()=>{
            rpcCalls.push({ name, args: JSON.parse(JSON.stringify(args)) });
            if (name.startsWith("feed_recommendation_page") && args.p_session === "expired-sess") {
              return { data: null, error: { code: "22023", message: "Feed session expired. Refresh the feed." } };
            }
            if (name.startsWith("feed_recommendation_page")) {
              return {
                data: {
                  session_id: "renewed-sess",
                  cursor: 1,
                  has_more: false,
                  rows: [sampleRow],
                },
                error: null,
              };
            }
            return { data: null, error: null };
          })();promise.abortSignal=()=>promise;return promise;},
        },
      },
      "./feed": {
        fetchFeedPage: async () => {
          throw new Error("legacy fallback must not be called on 22023 session renewal");
        },
        hydrateRecommendationRows: async (rows) => rows,
      },
      "./errors": {
        isMissingSchema: (err) => err?.code === "PGRST202",
      },
    },
    ["fetchRecommendedFeedPage", "recordFeedInterest"],{AbortController}
  );

  const page = await nativeMod.fetchRecommendedFeedPage(
    { sessionId: "expired-sess", cursor: 30 },
    20,
    30
  );

  assert.equal(page.mode, "rpc");
  assert.equal(page.recommendation.sessionId, "renewed-sess");
  assert.equal(page.rows.length, 1);
  assert.equal(rpcCalls.length, 2);
  assert.equal(rpcCalls[0].args.p_session, "expired-sess");
  assert.equal(rpcCalls[1].args.p_session, null);
  assert.equal(rpcCalls[1].args.p_cursor, 0);

  await nativeMod.recordFeedInterest("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1", [
    {
      post_id: sampleRow.id,
      kind: "read",
      dwell_ms: 4250,
      event_id: "ffffffff-ffff-4fff-8fff-fffffffffff1",
    },
  ]);
  const interestCall = rpcCalls.find((c) => c.name === "record_feed_interest");
  assert.equal(interestCall.args.p_events[0].dwell_ms, 4250);
  assert.equal(interestCall.args.p_events[0].event_id, "ffffffff-ffff-4fff-8fff-fffffffffff1");
});
