import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";

const port = 55459;
const migration = readFileSync(new URL("../supabase/migrations/202612220001_prompt_weekly_cadence.sql", import.meta.url), "utf8");
const a = "11111111-1111-4111-a111-111111111111";
const b = "22222222-2222-4222-a222-222222222222";
let embedded, db;
async function connection() {
  const client = new pg.Client({ host: "127.0.0.1", port, user: "postgres", password: "test", database: "postgres" });
  await client.connect();
  return client;
}
async function asUser(client, id, query = "select * from public.claim_social_follow_prompt()", role = "authenticated") {
  await client.query("begin");
  try {
    await client.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id, role })]);
    await client.query(`set local role ${role}`);
    const result = await client.query(query);
    await client.query("commit");
    return result.rows;
  } catch (error) { await client.query("rollback"); throw error; }
}
async function overdue(id) {
  await asUser(db, id);
  await db.query(`update public.social_prompt_cadence set shown_count=0, last_shown_at=null,
    due_at=array_fill(statement_timestamp() - interval '1 day',array[4]) where user_id=$1`, [id]);
}
before(async () => {
  embedded = new EmbeddedPostgres({ databaseDir: path.resolve(`node_modules/.cache/prompt-pg-${process.pid}`), user: "postgres", password: "test", port, persistent: false, onLog() {}, onError: error => { throw error; } });
  await embedded.initialise();
  await embedded.start();
  db = await connection();
  await db.query(`create role anon nologin; create role authenticated nologin;
    create schema auth; grant usage on schema auth, public to anon, authenticated;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claims',true)::jsonb->>'sub','')::uuid $$;
    create table auth.users(id uuid primary key);
    insert into auth.users values ('${a}'),('${b}');`);
  await db.query(migration);
  await db.query(migration); // Safe to apply again, without resetting users' quotas.
});
after(async () => { try { await db?.end(); } finally { await embedded?.stop(); } });

test("four persisted random slots occupy successive quarters of a UTC week, independent of DB timezone", async () => {
  await db.query("set timezone='Pacific/Kiritimati'");
  await asUser(db, a);
  const row = (await db.query("select *, date_trunc('week',statement_timestamp() at time zone 'UTC') at time zone 'UTC' expected from public.social_prompt_cadence where user_id=$1", [a])).rows[0];
  assert.equal(+row.week_start, +row.expected);
  assert.equal(row.due_at.length, 4);
  row.due_at.forEach((date, index) => {
    assert.ok(+date >= +row.week_start + index * 42 * 3600_000);
    assert.ok(+date < +row.week_start + (index + 1) * 42 * 3600_000);
  });
  await asUser(db, a);
  const again = (await db.query("select due_at from public.social_prompt_cadence where user_id=$1", [a])).rows[0];
  assert.deepEqual(again.due_at, row.due_at, "reload/login must not reroll opportunities");
});

test("four opportunities are delivered, a fifth is refused and immediate repeats cannot bypass the floor", async () => {
  await overdue(a);
  for (let count = 1; count <= 4; count++) {
    const [result] = await asUser(db, a);
    assert.equal(result.show, true);
    assert.equal(result.shown_count, count);
    const [repeat] = await asUser(db, a);
    assert.equal(repeat.show, false);
    assert.equal(repeat.shown_count, count);
    if (count < 4) await db.query("update public.social_prompt_cadence set last_shown_at=statement_timestamp()-interval '7 hours' where user_id=$1", [a]);
  }
  const [fifth] = await asUser(db, a);
  assert.equal(fifth.show, false);
  assert.equal(fifth.shown_count, 4);
});

test("concurrent web/native/tab claims cannot consume the same due opportunity twice", async () => {
  await overdue(b);
  const clients = await Promise.all(Array.from({ length: 6 }, connection));
  try {
    const results = await Promise.all(clients.map(client => asUser(client, b)));
    assert.equal(results.flat().filter(row => row.show).length, 1);
    assert.ok(results.flat().every(row => row.shown_count === 1));
  } finally { await Promise.all(clients.map(client => client.end())); }
});

test("week rollover resets the quota but preserves the cross-week quiet period", async () => {
  await db.query(`update public.social_prompt_cadence set week_start=week_start-interval '7 days', shown_count=4,
    last_shown_at=statement_timestamp()-interval '10 minutes' where user_id=$1`, [b]);
  const [result] = await asUser(db, b);
  assert.equal(result.show, false);
  assert.equal(result.shown_count, 0);
  assert.ok(+result.next_due_at >= Date.now() + 5 * 3600_000);
  assert.equal((await asUser(db, a))[0].shown_count, 4, "another account's quota is unchanged");
});

test("future slots are not claimed early", async () => {
  await db.query(`update public.social_prompt_cadence set shown_count=0,last_shown_at=null,
    due_at=array_fill(statement_timestamp()+interval '12 hours',array[4]) where user_id=$1`, [b]);
  const [result] = await asUser(db, b);
  assert.equal(result.show, false);
  assert.equal(result.shown_count, 0);
});

test("anonymous callers and direct counter edits are denied; authenticated calls derive their own user", async () => {
  await assert.rejects(() => asUser(db, null), /Authentication required/);
  await assert.rejects(() => asUser(db, a, undefined, "anon"), /permission denied/);
  for (const query of ["select * from public.social_prompt_cadence", "delete from public.social_prompt_cadence", "update public.social_prompt_cadence set shown_count=0"]) {
    await assert.rejects(() => asUser(db, b, query), /permission denied/);
  }
});
