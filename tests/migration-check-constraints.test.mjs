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

/* Scanners must see SQL, not prose or string literals: comments get blanked
   (the S2 explanation legitimately quotes the illegal form), and quoted
   literals collapse to '' (the feed topic list legitimately contains
   'random'). Positions/line numbers are preserved. */
function stripCommentsKeepLines(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/--[^\n]*/g, (m) => " ".repeat(m.length));
}
function stripLiterals(text) {
  return text.replace(/'(?:[^']|'')*'/g, "''");
}

const MUTABLE = /\b(?:now|current_timestamp|current_date|current_time|localtime|localtimestamp|clock_timestamp|statement_timestamp|transaction_timestamp|timeofday|random|gen_random_uuid|uuid_generate_v4)\b|auth\.(?:uid|jwt)\s*\(/i;

test("no index predicate, generated column or table CHECK depends on a mutable function", async () => {
  /* 42P17: index predicates and check constraints must be IMMUTABLE - the
     error that stopped the catch-up on 202608260001 (now() in a partial
     index). Membership/constraint truth is fixed at write time, so a
     time-relative or session-dependent expression can never be legal there. */
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const offenders = [];
  for (const file of files) {
    const text = stripLiterals(stripCommentsKeepLines(await readFile(path.join(migDir, file), "utf8")));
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
    const text = stripCommentsKeepLines(await readFile(path.join(migDir, file), "utf8"));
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

/* ------------------------------------------------------------------ */
/* Class 5 (42883): privilege statements must target signatures that   */
/* actually exist at their point in the queue. A default parameter     */
/* does NOT create a second function, and a file's own drop guard      */
/* removes every earlier signature of the name before recreating - so  */
/* "revoke on function f(uuid, uuid)" after recreating f as            */
/* (uuid, uuid, boolean) targets a ghost and halts the push.           */
/* ------------------------------------------------------------------ */

const ALIAS = {
  timestamptz: "timestamp with time zone", timetz: "time with time zone",
  int: "integer", int4: "integer", int8: "bigint", float8: "double precision",
  float4: "real", bool: "boolean", varchar: "character varying",
  char: "character", bpchar: "character",
};
const normType = (t) => {
  const v = t.trim().toLowerCase().replace(/\s+/g, " ").replace(/\bnot null\b/g, "").trim();
  return ALIAS[v] ?? v;
};
function splitParams(s) {
  const out = []; let depth = 0; let cur = "";
  for (const ch of s) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}
const TYPE_WORDS = new Set(["text","uuid","jsonb","json","integer","bigint","boolean","numeric","real","date","double","character","timestamp"]);
function paramTypes(params) {
  const types = [];
  for (let p of splitParams(params)) {
    p = p.trim();
    if (!p) continue;
    p = p.split(/\bdefault\b/i)[0].trim();
    const mode = /^(in|out|inout|variadic)\s+/i.exec(p);
    if (mode) p = p.slice(mode[0].length);
    const toks = p.split(/\s+/);
    const firstIsName = toks.length >= 2 && /^[a-z_]\w*$/i.test(toks[0]) && !(toks[0].toLowerCase() in ALIAS) && !TYPE_WORDS.has(toks[0].toLowerCase());
    types.push(normType(firstIsName ? toks.slice(1).join(" ") : toks.join(" ")));
  }
  return types.join(",");
}
function stripComments(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/--[^\n]*/g, (m) => " ".repeat(m.length));
}
function dollarMask(text) {
  const mask = new Array(text.length).fill(false);
  let inside = false; let tag = null; let i = 0;
  while (i < text.length) {
    const m = /^\$(\w*)\$/.exec(text.slice(i, i + 40));
    if (m) {
      const tok = m[0];
      if (!inside) { inside = true; tag = tok; }
      else if (tok === tag) { inside = false; tag = null; }
      i += tok.length;
      continue;
    }
    mask[i] = inside;
    i += 1;
  }
  return mask;
}

test("every function privilege statement targets a signature that exists at that point (42883)", async () => {
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const texts = [];
  const guards = [];
  const creates = new Map(); // name -> [{ fileIdx, sig }]
  for (let idx = 0; idx < files.length; idx += 1) {
    const t = stripComments(await readFile(path.join(migDir, files[idx]), "utf8"));
    texts.push(t);
    guards.push(new Set([...t.matchAll(/p\.proname = '(\w+)'/g)].map((m) => m[1].toLowerCase())));
    for (const m of t.matchAll(/create (?:or replace )?function public\.(\w+)\s*\(([^;]*?)\)\s*\n?returns/gis)) {
      const name = m[1].toLowerCase();
      if (!creates.has(name)) creates.set(name, []);
      creates.get(name).push({ fileIdx: idx, sig: paramTypes(m[2]) });
    }
  }
  const offenders = [];
  for (let idx = 0; idx < files.length; idx += 1) {
    const t = texts[idx];
    const mask = dollarMask(t);
    const fileCreates = new Map();
    for (const [name, lst] of creates) {
      const sigs = new Set(lst.filter((c) => c.fileIdx === idx).map((c) => c.sig));
      if (sigs.size) fileCreates.set(name, sigs);
    }
    for (const m of t.matchAll(/(revoke|grant|comment on)[^;]*?on function public\.(\w+)\s*\(([^)]*)\)/gi)) {
      if (mask[m.index]) continue; // inside a plpgsql body: runtime-guarded there
      const name = m[2].toLowerCase();
      const args = splitParams(m[3]).map((a) => a.trim()).filter(Boolean).map(normType).join(",");
      const valid = (fileCreates.has(name) || guards[idx].has(name))
        ? fileCreates.get(name) ?? new Set()
        : new Set((creates.get(name) ?? []).filter((c) => c.fileIdx < idx).map((c) => c.sig));
      if (!valid.has(args)) {
        offenders.push(`${files[idx]}: ${name}(${args}) — signatures alive here: ${[...valid].join(" | ") || "NONE"}`);
      }
    }
  }
  assert.deepEqual(offenders, [], `phantom-signature privilege statement would halt db push: ${offenders.join(" | ")}`);
});

test("start_call_log grants cover the real 3-arg signature only", async () => {
  const text = await readFile(path.join(migDir, "202609120001_call_connection_and_phantom_fixes.sql"), "utf8");
  assert.match(text, /revoke all on function public\.start_call_log\(uuid, uuid, boolean\) from public, anon;/);
  assert.match(text, /grant execute on function public\.start_call_log\(uuid, uuid, boolean\) to authenticated;/);
  assert.ok(!/on function public\.start_call_log\(uuid, uuid\)\s*(from|to)/.test(text), "phantom 2-arg privilege statement is back");
  assert.match(text, /there is deliberately no revoke\/grant for a "2-arg form"/);
});
