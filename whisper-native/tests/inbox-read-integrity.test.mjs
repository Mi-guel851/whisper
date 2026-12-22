import test from "node:test";
import assert from "node:assert/strict";
import { loadStripped } from "./helpers/load-stripped.mjs";
import { mapInboxReads, missingInboxRpc } from "../lib/inboxReadCore.ts";
import { coordinated, clearCoordinatedReads } from "../lib/localFirst/coordinator.ts";

function fixture({ rpc, read }) {
  const queries = [];
  const api = loadStripped(new URL("../lib/dms.ts", import.meta.url), {
    "./inboxReadCore": { mapInboxReads, missingInboxRpc },
    "./localFirst/coordinator": { coordinated },
    "./localFirst/account": { localAccount: () => "owner" },
    "./supabase": { supabase: {
      rpc,
      from(table) {
        const query = { table, filters: {}, orders: [] };
        const builder = {
          select(columns, options) { Object.assign(query, { columns, options }); return this; },
          in(key, values) { query.filters[key] = values; return this; },
          eq(key, value) { query.filters[key] = value; return this; },
          neq(key, value) { query.not = [key, value]; return this; },
          is(key, value) { query.is = [key, value]; return this; },
          order(key, options) { query.orders.push([key, options]); return this; },
          limit(value) { query.limit = value; return this; },
          then(resolve, reject) { queries.push(query); return Promise.resolve().then(() => read(query)).then(resolve, reject); },
        };
        return builder;
      },
    } },
  }, ["fetchPreviews", "fetchUnreadCounts"]);
  return { ...api, queries };
}
const missing = { code: "PGRST202", message: "Function not found" };

test("fallback failures reject instead of erasing cached previews and unread totals", async () => {
  const failure = { code: "NETWORK", message: "Network request failed" };
  for (const name of ["fetchPreviews", "fetchUnreadCounts"]) {
    clearCoordinatedReads();
    const api = fixture({ rpc: async () => ({ error: missing }), read: () => ({ data: null, error: failure }) });
    await assert.rejects(api[name](["a"], "owner"), error => error === failure);
  }
  clearCoordinatedReads();
});

test("a busy thread cannot starve quieter inbox previews on a no-RPC deployment", async () => {
  clearCoordinatedReads();
  const api = fixture({ rpc: async () => ({ error: missing }), read: query => ({
    data: Array.isArray(query.filters.conversation_id)
      ? [{ id: "latest-a", conversation_id: "a" }]
      : [{ id: "latest-b", conversation_id: "b" }], error: null,
  }) });
  const previews = await api.fetchPreviews(["a", "b"]);
  assert.equal(previews.a.id, "latest-a"); assert.equal(previews.b.id, "latest-b");
  assert.equal(api.queries.length, 2);
  assert.equal(api.queries[1].limit, 1);
  assert.deepEqual(Array.from(api.queries[1].orders, order => order[0]), ["created_at", "id"]);
  clearCoordinatedReads();
});

test("unread fallback counts on the server without downloading/truncating message rows", async () => {
  clearCoordinatedReads();
  const api = fixture({ rpc: async () => ({ error: missing }), read: query => ({
    data: null, error: null, count: query.filters.conversation_id === "a" ? 12000 : 0,
  }) });
  const counts = await api.fetchUnreadCounts(["a", "b"], "owner");
  assert.equal(counts.a, 12000); assert.equal(counts.b, 0);
  assert.ok(api.queries.every(query => query.options.count === "exact" && query.options.head));
  clearCoordinatedReads();
});

test("inbox runtime and screen share equivalent in-flight reads regardless of ID order", async () => {
  clearCoordinatedReads();
  let calls = 0, finish;
  const answer = new Promise(resolve => { finish = resolve; });
  const api = fixture({ rpc: () => { calls++; return answer; }, read: assert.fail });
  const first = api.fetchPreviews(["b", "a", "a"]);
  const second = api.fetchPreviews(["a", "b"]);
  assert.equal(first, second);
  finish({ data: [], error: null });
  await Promise.all([first, second]); assert.equal(calls, 1);
  clearCoordinatedReads();
});

test("transport errors do not put supported RPCs into a five-minute fallback cooldown", async () => {
  clearCoordinatedReads();
  let calls = 0;
  const failure = { code: "NETWORK", message: "Network request failed" };
  const api = fixture({ rpc: async () => ++calls === 1 ? { error: failure } : { data: [], error: null }, read: assert.fail });
  await assert.rejects(api.fetchPreviews(["a"]), error => error === failure);
  await api.fetchPreviews(["a"]); assert.equal(calls, 2);
  clearCoordinatedReads();
});

test("fallback concurrency is bounded and stops scheduling after failure", async () => {
  let active = 0, peak = 0;
  const result = await mapInboxReads(Array.from({ length: 24 }, (_, i) => i), async value => {
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setImmediate(resolve));
    active--; return value * 2;
  });
  assert.equal(peak, 4); assert.equal(result[23], 46);
  let started = 0;
  await assert.rejects(mapInboxReads(Array.from({ length: 20 }), async () => {
    started++; throw new Error("offline");
  }), /offline/);
  assert.equal(started, 4);
});
