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

test("new recommendation and impression migrations guard every replace-target function", async () => {
  /* CREATE OR REPLACE cannot change a return type (42P13). The new migrations
     added by this change drop dependency-free stale signatures before replacing
     functions; older historical migrations predate that convention and are
     validated by their own migration-specific contracts. */
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const start = files.indexOf("202611040002_for_you_recommendation_engine.sql");
  assert.notEqual(start, -1, "new recommendation migration is present");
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

/* ------------------------------------------------------------------ */
/* Class 6 (42703): references to columns that do not exist. A policy  */
/* filtered public_feed_reports on r.user_id; the column is            */
/* reporter_id - legal syntax, dead at apply time. The scanner models  */
/* the schema the migrations themselves build (create table + add/drop/ */
/* rename column, in order) and checks every alias.column reference    */
/* against it. Deliberately conservative: only tables actually created */
/* by a migration are verifiable; plpgsql/DO bodies are masked (they   */
/* resolve columns at runtime and cannot halt the push) while SQL      */
/* function bodies stay visible (fully analysed at CREATE); string     */
/* literals and comments are blanked; CTE/subquery/catalog aliases     */
/* taint a name and skip it.                                           */
/* ------------------------------------------------------------------ */

function maskPlpgsqlBodies(text) {
  const out = text.split("");
  let i = 0;
  while (i < text.length) {
    const m = /^\$(\w*)\$/.exec(text.slice(i, i + 40));
    if (!m) { i += 1; continue; }
    const tag = m[0];
    const j = text.indexOf(tag, i + tag.length);
    if (j === -1) { i += tag.length; continue; }
    const ctx = text.slice(Math.max(0, i - 300), i).toLowerCase();
    if (/\bdo\s*$/.test(ctx) || /language\s+plpgsql[\s\S]{0,140}?as\s*$/.test(ctx)) {
      for (let k = i + tag.length; k < j; k += 1) if (out[k] !== "\n") out[k] = " ";
    }
    i = j + tag.length;
  }
  return out.join("");
}
const CONSTRAINT_WORDS = new Set(["primary","unique","foreign","check","constraint","like","exclude"]);
function splitTop(body) {
  const parts = []; let d = 0; let cur = "";
  for (const ch of body) {
    if (ch === "(") d += 1;
    if (ch === ")") d -= 1;
    if (ch === "," && d === 0) { parts.push(cur); cur = ""; } else cur += ch;
  }
  if (cur.trim()) parts.push(cur);
  return parts;
}
const ALIAS_STOP = new Set(("where on using group order set values select returning left right inner outer cross lateral join full and or as for not limit offset with union insert update delete create drop alter grant revoke do begin end then if exists conflict to from into by asc desc nulls distinct when case enable disable force partition of is in any all comment policy table index trigger function publication constraint column execute").split(" "));
const CATALOG = new Set(("pg_proc pg_namespace pg_class pg_constraint pg_trigger pg_depend pg_indexes pg_policies pg_publication pg_publication_tables pg_stat_user_tables pg_settings pg_roles pg_authid pg_type pg_attribute pg_description pg_enum pg_extension pg_opclass pg_am pg_database pg_tables pg_views pg_stats columns tables routines key_column_usage table_constraints schemata excluded pg_catalog").split(" "));

test("no query references a column the migrations never created (42703)", async () => {
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const schema = new Map();  // table -> Set(cols)
  const created = new Set(); // tables with a real create table
  const applyDdl = (t) => {
    for (const m of t.matchAll(/create table (?:if not exists )?public\.(\w+)\s*\(/gi)) {
      const name = m[1].toLowerCase();
      let depth = 0; let j = m.index + m[0].length - 1;
      for (; j < t.length; j += 1) {
        if (t[j] === "(") depth += 1;
        else if (t[j] === ")") { depth -= 1; if (depth === 0) break; }
      }
      const cols = schema.get(name) ?? new Set();
      for (const pdef of splitTop(t.slice(m.index + m[0].length, j))) {
        const w = pdef.trim().split(/\s+/);
        if (!w[0] || CONSTRAINT_WORDS.has(w[0].toLowerCase())) continue;
        cols.add(w[0].toLowerCase().replace(/[^a-z0-9_]/g, ""));
      }
      schema.set(name, cols);
      created.add(name);
    }
    for (const m of t.matchAll(/alter table (?:if exists )?(?:only )?public\.(\w+)([^;]*)/gi)) {
      const name = m[1].toLowerCase();
      const cols = schema.get(name) ?? new Set();
      for (const a of m[2].matchAll(/add column (?:if not exists )?(\w+)/gi)) cols.add(a[1].toLowerCase());
      for (const a of m[2].matchAll(/drop column (?:if exists )?(\w+)/gi)) cols.delete(a[1].toLowerCase());
      for (const a of m[2].matchAll(/rename column (\w+) to (\w+)/gi)) { cols.delete(a[1].toLowerCase()); cols.add(a[2].toLowerCase()); }
      schema.set(name, cols);
    }
  };
  const offenders = [];
  for (const file of files) {
    const raw = stripCommentsKeepLines(await readFile(path.join(migDir, file), "utf8"));
    applyDdl(raw);
    const t = stripLiterals(maskPlpgsqlBodies(raw));
    const bindings = new Map();
    const tainted = new Set();
    for (const m of t.matchAll(/(?:from|join|update|into|on)\s+public\.(\w+)(?:\s+(?:as\s+)?([a-z_]\w*))?/gi)) {
      const table = m[1].toLowerCase();
      let alias = (m[2] || table).toLowerCase();
      if (ALIAS_STOP.has(alias)) alias = table;
      if (ALIAS_STOP.has(alias)) continue;
      if (!bindings.has(alias)) bindings.set(alias, new Set());
      bindings.get(alias).add(table);
      if (!bindings.has(table)) bindings.set(table, new Set());
      bindings.get(table).add(table);
    }
    for (const m of t.matchAll(/(?:from|join)\s+([a-z_][\w.]*)((?:\s+(?:as\s+)?)([a-z_]\w*))?/gi)) {
      const rawName = m[1].toLowerCase();
      const base = rawName.split(".").pop();
      const alias = (m[3] || base).toLowerCase();
      if (rawName.startsWith("public.")) continue;
      if (CATALOG.has(base) || base.startsWith("pg_") || rawName.includes(".")) { tainted.add(alias); tainted.add(base); continue; }
      if (!ALIAS_STOP.has(alias) && !ALIAS_STOP.has(base)) tainted.add(alias);
    }
    for (const m of t.matchAll(/\)\s+(?:as\s+)?([a-z_]\w*)/gi)) {
      const a = m[1].toLowerCase();
      if (!ALIAS_STOP.has(a)) tainted.add(a);
    }
    for (const [alias, tables] of bindings) {
      if (tainted.has(alias)) continue;
      const verifiable = [...tables].filter((tb) => created.has(tb));
      if (!verifiable.length || verifiable.length !== tables.size) continue;
      const allowed = new Set();
      for (const tb of verifiable) for (const c of schema.get(tb) ?? []) allowed.add(c);
      for (const m of t.matchAll(new RegExp("\\b" + alias + "\\.(\\w+)", "gi"))) {
        const col = m[1].toLowerCase();
        if (allowed.has(col)) continue;
        offenders.push(`${file}: ${alias}.${col} (tables: ${verifiable.join(", ")})`);
      }
    }
  }
  assert.deepEqual(offenders, [], `column reference the schema never had (42703 at apply time): ${offenders.join(" | ")}`);
});

test("the gallery policy filters reports on reporter_id, the column that exists", async () => {
  const text = await readFile(path.join(migDir, "202610010001_verified_feed_photo_galleries.sql"), "utf8");
  assert.match(text, /from public\.public_feed_reports r[\s\S]{0,500}?where r\.post_id = p\.id and r\.reporter_id = auth\.uid\(\)/);
  assert.ok(!/public_feed_reports r[\s\S]{0,500}?r\.user_id/.test(text), "phantom r.user_id is back");
});

/* ------------------------------------------------------------------ */
/* Class 7 (42710/42P07 on rerun): a run can die AFTER a file fully    */
/* commits but BEFORE the CLI records it - production did exactly that */
/* to 202610210007 (table + constraint committed, migration still      */
/* listed pending) - or mid-file on a statement-wise applier. Either   */
/* way the file reruns over state it already created, so every DDL in  */
/* the final queue must be guarded: if-not-exists creates, drop-before- */
/* create policies/triggers, do-blocked constraints, if-exists drops,  */
/* on-conflict inserts. Top-level scan (dollar bodies masked); the two */
/* known in-body traps are pinned separately below.                    */
/* ------------------------------------------------------------------ */

function maskAllDollarBodies(text) {
  const out = text.split("");
  let i = 0;
  while (i < text.length) {
    const m = /^\$(\w*)\$/.exec(text.slice(i, i + 40));
    if (!m) { i += 1; continue; }
    const tag = m[0];
    const j = text.indexOf(tag, i + tag.length);
    if (j === -1) { i += tag.length; continue; }
    for (let k = i + tag.length; k < j; k += 1) if (out[k] !== "\n") out[k] = " ";
    i = j + tag.length;
  }
  return out.join("");
}
const escRe = (s2) => s2.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

test("every final-queue migration survives a rerun over its own committed state", async () => {
  const files = (await readdir(migDir)).filter((f) => f.endsWith(".sql")).sort();
  const finalQueue = files.filter((f) => f >= "202610210007");
  assert.ok(finalQueue.length >= 7, "final queue slice changed - update this lint");
  const offenders = [];
  for (const file of finalQueue) {
    const raw = stripCommentsKeepLines(await readFile(path.join(migDir, file), "utf8"));
    const t = maskAllDollarBodies(raw);
    const temps = new Set([...t.matchAll(/create temporary table (\w+)/gi)].map((m) => m[1].toLowerCase()));
    for (const m of t.matchAll(/\bcreate table (if not exists\s+)?public\./gi)) {
      if (!m[1]) offenders.push(`${file}: unguarded create table`);
    }
    for (const m of t.matchAll(/\bcreate (?:unique\s+)?index (?:concurrently\s+)?(if not exists\s+)?\w+/gi)) {
      if (!m[1]) offenders.push(`${file}: unguarded create index (${m[0].trim()})`);
    }
    for (const m of t.matchAll(/\bcreate policy ("?)([^"\n]+?)\1\s*\n?\s*on\s+((?:(?:public|auth|realtime)\.)?\w+)/gi)) {
      const before = t.slice(Math.max(0, m.index - 320), m.index);
      const dropPattern = new RegExp(`drop policy if exists "?${escRe(m[2])}"?\\s+on\\s+${escRe(m[3])};`);
      if (!dropPattern.test(before)) {
        offenders.push(`${file}: policy "${m[2]}" lacks drop-before-create`);
      }
    }
    for (const m of t.matchAll(/\bcreate trigger (\w+)([\s\S]{0,160}?)\bon\s+((?:(?:public|auth|realtime)\.)?\w+)/gi)) {
      const before = t.slice(Math.max(0, m.index - 320), m.index);
      if (!new RegExp(`drop trigger if exists ${escRe(m[1])}\\s+on\\s+${escRe(m[3])};`).test(before)) {
        offenders.push(`${file}: trigger ${m[1]} on ${m[3]} lacks drop-before-create`);
      }
    }
    for (const m of t.matchAll(/;\s*alter table[^;]*?\badd constraint/gis)) {
      offenders.push(`${file}: top-level add constraint (needs do-block or drop-first)`);
    }
    for (const m of t.matchAll(/\bdrop (index|trigger|policy|table|constraint|schema) (?!if exists|concurrently if exists)[\w". ]+/gi)) {
      offenders.push(`${file}: unguarded drop (${m[0].trim().slice(0, 60)})`);
    }
    for (const m of t.matchAll(/\balter publication [\w"]+ add table/gi)) {
      offenders.push(`${file}: top-level alter publication add (42710 on rerun)`);
    }
    for (const m of t.matchAll(/\binsert into (?:public\.)?(\w+)([^;]*);/gis)) {
      if (!/on conflict/i.test(m[2]) && !temps.has(m[1].toLowerCase())) {
        offenders.push(`${file}: top-level insert into ${m[1]} without on conflict`);
      }
    }
  }
  assert.deepEqual(offenders, [], `rerun would halt the final queue: ${offenders.join(" | ")}`);
});

test("the committed-but-unrecorded halting file is pinned rerun-proof", async () => {
  const t7 = await readFile(path.join(migDir, "202610210007_global_anonymous_names.sql"), "utf8");
  assert.match(t7, /create index if not exists profiles_anon_name_key_lookup/);
  assert.match(t7, /create unique index if not exists profiles_anon_name_normalized_unique/);
  assert.match(t7, /drop index if exists public\.profiles_anon_name_key_lookup;/);
  assert.match(t7, /add constraint profiles_anon_name_format\s+check \(anon_name ~ '\^\[A-Za-z\]\[A-Za-z0-9\._-\]\{2,63\}\$'\) not valid;/);
  assert.match(t7, /validate constraint profiles_anon_name_format/);
  assert.match(t7, /exception when duplicate_object then null;/);
  assert.match(t7, /exception when check_violation then/);
  // the two in-body traps of 202610210008
  const t8 = await readFile(path.join(migDir, "202610210008_chat_name_consent.sql"), "utf8");
  assert.match(t8, /drop table public\.chat_name_versions;[\s\S]{0,140}?add table public\.chat_name_versions \(user_id, version\);/);
  assert.match(t8, /execute 'drop trigger if exists whisper_feed_discard_display_name on public\.public_feed_posts';/);
});

test("sender-context NOT NULL can never wedge the discard trigger again", async () => {
  const text = await readFile(path.join(migDir, "202610270001_sender_context_nullable.sql"), "utf8");
  // The drop only ever fires against columns that are actually NOT NULL...
  assert.match(text, /is_nullable = 'NO'/);
  assert.match(text, /alter column %I drop not null/);
  // ...and the discard trigger is regenerated from the live catalog so it can
  // never blank a column that a future schema makes NOT NULL again.
  assert.match(text, /create or replace function public\.whisper_discard_client_sender_context\(\)/);
  assert.match(text, /string_agg\(format\(' {2}new\.%I := null;', column_name\)/);
  assert.match(text, /security definer set search_path = ''/);
});
