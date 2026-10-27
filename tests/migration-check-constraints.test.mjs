import test from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const migDir = path.join(root, "supabase", "migrations");

/**
 * Postgres rejects subqueries inside CHECK constraints (SQLSTATE 0A000) - the
 * error that stopped the production catch-up push on 202608220003. RLS
 * policies may use subqueries freely; table constraints may not. This lint
 * fails the suite the moment anyone writes one again.
 */

function checkExpressions(text) {
  const out = [];
  for (const m of text.matchAll(/\bcheck\s*\(/gi)) {
    const start = m.index;
    let i = m.index + m[0].length - 1;
    let depth = 0;
    for (let j = i; j < text.length; j += 1) {
      if (text[j] === "(") depth += 1;
      else if (text[j] === ")") {
        depth -= 1;
        if (depth === 0) {
          out.push({ start, expr: text.slice(i, j + 1) });
          break;
        }
      }
    }
  }
  return out;
}

function statementBefore(text, pos) {
  return text.slice(text.lastIndexOf(";", pos) + 1, pos);
}

test("no table CHECK constraint anywhere contains a subquery", async () => {
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const offenders = [];
  for (const file of files) {
    const text = await readFile(path.join(migDir, file), "utf8");
    for (const { start, expr } of checkExpressions(text)) {
      if (!/\bselect\b/i.test(expr)) continue;
      const stmt = statementBefore(text, start);
      if (/\bpolicy\b/i.test(stmt)) continue; // RLS: subqueries are legal here
      if (!/add\s+constraint|alter\s+table/i.test(stmt)) continue;
      offenders.push(`${file}: ${expr.slice(0, 90).replace(/\s+/g, " ")}`);
    }
  }
  assert.deepEqual(offenders, [], `subquery-in-CHECK would stop db push: ${offenders.join(" | ")}`);
});

test("the poll check that stopped the catch-up is fixed the rerun-proof way", async () => {
  const text = await readFile(path.join(migDir, "202608220003_public_feed_premium.sql"), "utf8");
  assert.match(text, /create or replace function public\.public_feed_poll_options_valid\(opts text\[\]\)/);
  assert.match(text, /language sql\s+immutable/);
  assert.match(text, /public_feed_posts_poll_check[\s\S]*?\) not valid;/);
  assert.match(text, /validate constraint public_feed_posts_poll_check/);
  assert.match(text, /exception when check_violation then/);
  // every policy in the file stays drop-before-create
  const creates = (text.match(/create policy /g) ?? []).length;
  const drops = (text.match(/drop policy if exists /g) ?? []).length;
  assert.equal(drops, creates, "each policy re-creates over a dropped predecessor");
});

test("every replace-target function in the unapplied queue carries a drop guard", async () => {
  /* CREATE OR REPLACE cannot change a return type (42P13). Production holds
     stale signatures from partial/phone-editor applies, so every replace in
     the queue drops dependency-free stale variants first. */
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const start = files.indexOf("202608220003_public_feed_premium.sql");
  for (const file of files.slice(start)) {
    const lines = (await readFile(path.join(migDir, file), "utf8")).split("\n");
    lines.forEach((line, i) => {
      const m = /^create or replace function public\.(\w+)/i.exec(line);
      if (!m) return;
      const guard = lines.slice(Math.max(0, i - 9), i).join("\n");
      assert.match(guard, /pg_depend d where d\.refobjid = p\.oid and d\.deptype = 'n'/, `${file}: ${m[1]} lacks its drop guard`);
      assert.match(guard, new RegExp(`p\.proname = '${m[1]}'`), `${file}: guard names ${m[1]}`);
    });
  }
});

const MUTABLE = /\b(?:now|current_timestamp|current_date|current_time|localtime|localtimestamp|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday|random|gen_random_uuid|uuid_generate_v4)\b|auth\.(?:uid|jwt)\s*\(/i;

test("no index predicate, generated column or table CHECK depends on a mutable function", async () => {
  /* 42P17: index predicates and check constraints must be IMMUTABLE - the
     error that stopped the catch-up on 202608260001 (now() in a partial
     index). Membership/constraint truth is fixed at write time, so a
     time-relative or session-dependent expression can never be legal there. */
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const offenders = [];
  for (const file of files) {
    const text = await readFile(path.join(migDir, file), "utf8");
    for (const m of text.matchAll(/create\s+(?:unique\s+)?index[^;]*?\bwhere\b([^;]*);/gis)) {
      if (MUTABLE.test(m[1])) offenders.push(`${file}: index predicate ${m[1].trim().slice(0, 80)}`);
    }
    for (const m of text.matchAll(/generated\s+always\s+as\s*\(([^()]*)\)/gi)) {
      if (MUTABLE.test(m[1])) offenders.push(`${file}: generated column ${m[1].trim().slice(0, 80)}`);
    }
    for (const { start, expr } of checkExpressions(text)) {
      if (!MUTABLE.test(expr)) continue;
      const stmt = statementBefore(text, start);
      if (/\bpolicy\b/i.test(stmt)) continue; // RLS policies may call auth.uid(), now()
      if (!/add\s+constraint|alter\s+table|create\s+table/i.test(stmt)) continue;
      offenders.push(`${file}: CHECK ${expr.slice(0, 80).replace(/\s+/g, " ")}`);
    }
  }
  assert.deepEqual(offenders, [], `mutable function in immutable position (42P17): ${offenders.join(" | ")}`);
});

test("the view-count dedup is split the legal way: full unique index + RPC retry window", async () => {
  const text = await readFile(path.join(migDir, "202608260001_view_count_every_view.sql"), "utf8");
  assert.match(text, /create unique index if not exists public_feed_post_views_dedup_idx\s+on public\.public_feed_post_views \(post_id, viewer_id, created_at\);/);
  assert.match(text, /and not exists \(\s+select 1 from public\.public_feed_post_views v[\s\S]*?created_at >= now\(\) - interval '2 seconds'/);
  assert.match(text, /on conflict do nothing;/);
});

test("no bare column-list REVOKE/GRANT anywhere (42601 born-illegal syntax)", async () => {
  /* `revoke (col, ...)` is not Postgres - a column-level privilege change
     must name the privilege (`revoke select (cols)`). It killed the catch-up
     on 202609070001, where it hid inside a plpgsql body whose `exception
     when others` handler could never catch it: plpgsql parses the whole body
     BEFORE running it, so a syntax error aborts the migration at compile
     time. Static parsers cannot see inside plpgsql bodies, so this regex is
     the net for that class. */
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const offenders = [];
  for (const file of files) {
    const text = await readFile(path.join(migDir, file), "utf8");
    for (const m of text.matchAll(/(^|[\s;])(revoke|grant)\s*\(/gim)) {
      offenders.push(`${file}: ${m[0].trim()}`);
    }
  }
  assert.deepEqual(offenders, [], `bare column-list privilege statement: ${offenders.join(" | ")}`);
});

test("S2 column revoke is valid syntax and runtime-catchable via execute", async () => {
  const text = await readFile(path.join(migDir, "202609070001_production_hardening.sql"), "utf8");
  assert.match(text, /execute 'revoke select \(sender_country, sender_state, sender_city, sender_device,\s+sender_username, sender_email_name, sender_user_id\)\s+on public\.messages from anon, authenticated';/);
  assert.match(text, /exception when others then\s+raise warning 'S2: column REVOKE failed/);
});
