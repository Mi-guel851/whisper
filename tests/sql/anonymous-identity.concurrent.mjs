import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { fixtureSql, nameFunction, A, MSG } from "./anonymous-identity.fixture.mjs";

/** Run ONLY on a disposable, otherwise empty PostgreSQL >=15 database where
 * the connected superuser is postgres. The test creates roles, auth/public
 * tables and publication entries; it is NEVER safe to point at production.
 * PGlite cannot model independent transactions, so this is opt-in. */
const url = process.env.PG_IDENTITY_CONCURRENCY_URL;
if (!url) {
  console.log("SKIP true concurrency: set PG_IDENTITY_CONCURRENCY_URL for a disposable PostgreSQL server");
  process.exit(0);
}
const dbName = new URL(url).pathname.slice(1);
if (process.env.ACK_DISPOSABLE_DATABASE !== "1" || !/^whisper_identity_test(?:_|$)/.test(dbName)) {
  throw new Error("Refusing test: ACK_DISPOSABLE_DATABASE=1 and a whisper_identity_test* database are required");
}
const { default: pg } = await import("pg");
const { Client } = pg;
const newClient = () => new Client({ connectionString: url, connectionTimeoutMillis: 5000 });
const admin = newClient();
const peers = [];
try {
  await admin.connect();
  const state = (await admin.query(`select current_user, to_regclass('auth.users') as users,
    to_regclass('public.profiles') as profiles`)).rows[0];
  if (state.current_user !== "postgres" || state.users || state.profiles) {
    throw new Error("Refusing test: use an EMPTY disposable database as superuser postgres");
  }
  await admin.query(fixtureSql);
  await admin.query(nameFunction);
  for (const name of [
    "202610210007_global_anonymous_names.sql",
    "202610210008_chat_name_consent.sql",
    "202610210009_trusted_whisper_hints.sql",
  ]) await admin.query(readFileSync(new URL(`../../supabase/migrations/${name}`, import.meta.url), "utf8"));

  const parallelism = 12;
  const perWorker = 10;
  const ids = Array.from({ length: parallelism * perWorker }, () => randomUUID());
  await admin.query("insert into auth.users(id) select unnest($1::uuid[])", [ids]);
  for (let i = 0; i < parallelism; i++) {
    const client = newClient();
    await client.connect();
    peers.push(client);
    await client.query("set role authenticated");
  }
  const started = performance.now();
  await Promise.all(peers.map(async (client, worker) => {
    for (let i = worker * perWorker; i < (worker + 1) * perWorker; i++) {
      await client.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role: "authenticated", sub: ids[i] })]);
      await client.query("insert into public.profiles(id,username) values($1,$2)", [ids[i], `load-${i}`]);
    }
  }));
  const elapsed = performance.now() - started;
  const [{ n, unique_names }] = (await admin.query(`select count(*)::int as n,
    count(distinct public.whisper_anon_key(anon_name))::int as unique_names from public.profiles`)).rows;
  assert.equal(n, ids.length + 5);
  assert.equal(unique_names, n, "parallel inserts must have unique normalized names");
  console.log(`PASS ${ids.length} profile assignments on ${parallelism} independent PostgreSQL connections: ${elapsed.toFixed(0)} ms`);

  await admin.query("insert into public.messages(id, recipient_id, message) values($1,$2,'paid hint')", [MSG, A]);
  await admin.query(`insert into public.anonymous_hint_metadata
    (message_id,country,region,device,browser,location_source,device_source)
    values($1,'Nigeria','NG-RI','Android device','App (reported)','vercel-edge','client-reported')`, [MSG]);
  for (const client of peers) {
    await client.query("select set_config('request.jwt.claims',$1,false)", [JSON.stringify({ role: "authenticated", sub: A })]);
  }
  const results = await Promise.all(peers.map((client) =>
    client.query("select public.unlock_hint_with_coins($1) as balance", [MSG])));
  assert.ok(results.every(({ rows }) => rows[0].balance === 60));
  const receipt = (await admin.query("select count(*)::int as n from public.anonymous_sender_reveals where message_id=$1", [MSG])).rows[0];
  const ledger = (await admin.query("select count(*)::int as n, sum(amount)::int as amount from public.coin_transactions where metadata->>'message_id'=$1", [MSG])).rows[0];
  assert.equal(receipt.n, 1);
  assert.equal(ledger.n, 1);
  assert.equal(ledger.amount, -40);
  console.log("PASS 12 parallel purchases: one receipt, one -40 ledger entry, balance 60");
} finally {
  await Promise.allSettled(peers.map((client) => client.end()));
  await admin.end().catch(() => {});
}
