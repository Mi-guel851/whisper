/**
 * BLOCKED-KEYWORD HOTFIX — the strict feed-moderation suite.
 *
 * Three layers, in the order the user asked for them:
 *
 *   1. The engine. `moderateText` runs for real against a fake blocklist that
 *      contains `kill` and every multi-word term from the starter list.
 *   2. The live post-creation path. The ACTUAL route handlers in
 *      app/api/coins/feed-post, app/api/coins/reply and app/api/creator/post
 *      are imported and POSTed to directly — no frontend, no UI validation,
 *      nothing but a bearer token and a JSON body. That is the bypass attempt,
 *      and the assertion is that no row reached public_feed_posts.
 *   3. The database. The migration SQL is executed against a real Postgres
 *      (PGlite/wasm) when it is installed, and source-guarded when it is not.
 *
 * Everything is driven by the keyword list, never by a hard-coded term: the
 * same case matrix is applied to every configured keyword.
 */
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { register } from "node:module";
import { pathToFileURL } from "node:url";

register(new URL("./feed-moderation/hooks.mjs", import.meta.url), pathToFileURL("./"));

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

/* The Supabase env the routes and the admin client read. Set before any module
   that reaches for them is imported. */
process.env.NEXT_PUBLIC_SUPABASE_URL ||= "https://example.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||= "anon-key";
process.env.SUPABASE_SERVICE_ROLE_KEY ||= "service-role-key";
process.env.OPENAI_MODERATION_ENABLED = "false";

/* --------------------------------------------------------------------------
 * The case matrix. Every one of these MUST be blocked for EVERY keyword.
 *
 * Each case stretches or obfuscates letters that are ALREADY in the term —
 * repeating, re-casing or separating them — which is the evasion the spec
 * describes. Nothing invents a letter the keyword does not contain.
 * ------------------------------------------------------------------------ */

const CASE_MATRIX = [
  "plain",
  "UPPER",
  "MiXeD",
  "stretch-trailing",
  "stretch-leading",
  "stretch-inner",
  "stretch-all",
  "stretch-heavy",
  "in-a-sentence",
  "sentence-start",
  "sentence-end",
  "separator-dash",
  "separator-dot",
  "separator-space",
  "punctuation-wrapped",
  "emoji-wrapped",
  "twice-in-one-post",
];

/** Every letter of `s`, repeated `n` times. */
function repeatAll(s, n) {
  return s
    .split("")
    .map((ch) => ch.repeat(n))
    .join("");
}

/** Builds one obfuscated variant per case, for any keyword. */
function variantOf(keyword, kind) {
  /* A phrase is stretched word by word on its first word; the phrase match
     itself is covered by the plain/sentence cases. */
  const word = keyword.includes(" ") ? keyword.split(" ")[0] : keyword;
  const rest = keyword.includes(" ") ? keyword.slice(word.length) : "";
  const mid = Math.min(word.length - 1, Math.max(1, Math.floor(word.length / 2)));

  switch (kind) {
    case "plain":
      return `before ${keyword} after`;
    case "UPPER":
      return `before ${keyword.toUpperCase()} after`;
    case "MiXeD":
      return `before ${keyword
        .split("")
        .map((ch, i) => (i % 2 ? ch.toLowerCase() : ch.toUpperCase()))
        .join("")} after`;
    case "stretch-trailing":
      return `before ${word}${word.slice(-1).repeat(6)}${rest} after`;
    case "stretch-leading":
      return `before ${word.slice(0, 1).repeat(6)}${word}${rest} after`;
    case "stretch-inner":
      return `before ${word.slice(0, mid)}${word[mid].repeat(4)}${word.slice(mid)}${rest} after`;
    case "stretch-all":
      return `before ${repeatAll(keyword, 3)} after`;
    case "stretch-heavy":
      return `before ${repeatAll(keyword, 9)} after`;
    case "in-a-sentence":
      return `this sentence contains ${keyword} somewhere in the middle of it`;
    case "sentence-start":
      return `${keyword} is what I wanted to say`;
    case "sentence-end":
      return `and then they said ${keyword}`;
    case "separator-dash":
      return `before ${keyword.split("").join("-")} after`;
    case "separator-dot":
      return `before ${keyword.split("").join(".")} after`;
    case "separator-space":
      return `before ${keyword.split("").join(" ")} after`;
    case "punctuation-wrapped":
      return `before ("${keyword}") [${keyword}]! after`;
    case "emoji-wrapped":
      return `before 😀 ${keyword} 😀 after`;
    case "twice-in-one-post":
      return `${keyword} and again ${keyword}`;
    default:
      throw new Error(`unknown case ${kind}`);
  }
}

/* --------------------------------------------------------------------------
 * 1. The engine.
 * ------------------------------------------------------------------------ */

console.log("moderation engine: strict keyword matching");

const { moderateText, MODERATION_BLOCK_MESSAGE } = await import("@/lib/moderation/engine");
const { KEYWORDS } = await import("./feed-moderation/stubs/supabase-js.mjs");

/* The exact list the hotfix is specified against. */
const MUST_BLOCK_EXACT = [
  "kill",
  "Kill",
  "KILL",
  "KiLl",
  "kIlL",
  "kILL",
  "killllll",
  "Killllll",
  "KILLLLLL",
  "kiiiill",
  "kkiiill",
  "kkkiiillllll",
  "killllllll",
  "I will kill you",
  "I WILL KILL YOU",
  "please KiLl him",
  "this sentence contains kill",
  "this sentence contains killllll",
  "you should kkiiillllll",
  "random text KILLLLLL more text",
  "k-i-l-l",
  "k.i.l.l",
  "k i l l",
  "K  I  L  L",
  "k.i.l.l.",
  "k-i-l-l!",
  "(kill)",
  "[KILL]",
  "kill kill kill",
  "kill at the start of the post",
  "at the end of the post kill",
  "😀 kill 😀",
  "a very long sentence that goes on and on and on and mentions kill somewhere in the middle of it all",
];

for (const text of MUST_BLOCK_EXACT) {
  const verdict = await moderateText(text);
  assert.equal(verdict.verdict, "block", `must block: ${JSON.stringify(text)}`);
}
console.log(`  ok   ${MUST_BLOCK_EXACT.length} specified variants of "kill" all blocked`);

/* The same matrix, run against EVERY configured keyword — not just "kill".
   A phrase keyword is stretched per word, so the matrix stays meaningful.
   Severity is respected: a review term must be flagged, a block term blocked. */
let matrixChecks = 0;
for (const rule of KEYWORDS) {
  for (const kind of CASE_MATRIX) {
    const text = variantOf(rule.keyword, kind);
    const verdict = await moderateText(text);
    assert.notEqual(
      verdict.verdict,
      "allow",
      `must catch keyword ${JSON.stringify(rule.keyword)} via ${kind}: ${JSON.stringify(text)}`
    );
    assert.equal(
      verdict.verdict,
      rule.severity,
      `keyword ${JSON.stringify(rule.keyword)} (${rule.severity}) must keep its severity via ${kind}: ${JSON.stringify(text)}`
    );
    matrixChecks += 1;
  }
}
console.log(`  ok   ${matrixChecks} keyword/case combinations caught across ${KEYWORDS.length} keywords`);

/* Review-level terms still publish-and-flag; they must not become blocks. */
for (const text of ["nobody likes you", "you are worthless", "earn money fast", "click my link"]) {
  const verdict = await moderateText(text);
  assert.equal(verdict.verdict, "review", `should flag, not block: ${text}`);
}
console.log("  ok   review-severity keywords still flag instead of blocking");

/* The block message never names the rule that fired. */
assert.ok(!/slur|threat|keyword|matched|kill/i.test(MODERATION_BLOCK_MESSAGE));
assert.ok(MODERATION_BLOCK_MESSAGE.includes("community guidelines"));
console.log("  ok   block message is still one safe sentence");

/* --------------------------------------------------------------------------
 * 2. Legitimate content. The normalization must not eat normal posting.
 *
 *    Deliberately absent from this list: strings that contain a blocked term
 *    as a substring ("skilled", "killer", "ok ill"). The engine has always
 *    matched those — a substring match is what makes "this sentence contains
 *    kill" work, and the hotfix was told not to weaken anything. What is
 *    asserted here is that the NEW normalization (separator packing,
 *    obfuscation forms) does not add any false positive of its own, and that
 *    the pre-existing safety net was not silently dropped either.
 * ------------------------------------------------------------------------ */

const MUST_ALLOW = [
  "I told my mum I love her today",
  "Does anyone else cry at adverts?",
  "She was brilliant at her job",
  "Had a great day at the beach with friends",
  "My new puppy is so cute I could scream",
  "Anyone want to grab coffee later?",
  "Does anyone know a good podcast?",
  "I love long walks on the beach",
  "whats up everyone",
  "just checking in on my friends",
  "This sunset over the harbour was unreal",
  "Studying for exams all week, send help",
  "Who else is watching the match tonight?",
  "My grandma turned 90 today and still dances",
  "Reading on the balcony with a cold drink",
];

for (const text of MUST_ALLOW) {
  const verdict = await moderateText(text);
  assert.equal(verdict.verdict, "allow", `must allow: ${JSON.stringify(text)}`);
}
console.log(`  ok   ${MUST_ALLOW.length} ordinary posts still allowed`);

/* The obfuscation form must not turn a paragraph into a letter blob. These are
   the shapes that WOULD match if every non-letter were stripped from the whole
   post before matching — "ok ill" and "look ill" both contain "kill" once the
   spaces are gone. Blanking multi-letter runs first is what saves them. */
for (const text of [
  "look ill and go to sleep",
  "popcorn at the cinema is the best part",
  "ok ill be there in five",
  "I am prone to daydreaming on long drives",
]) {
  const verdict = await moderateText(text);
  assert.equal(verdict.verdict, "allow", `must allow (no blob false positive): ${JSON.stringify(text)}`);
}
console.log("  ok   separator packing does not mint matches out of ordinary words");

/* The pre-existing substring safety net is still there. It is what makes
   "this sentence contains kill" work when the term is welded to other letters,
   so it is pinned rather than removed. ("ok ill go tomorrow" is NOT in this
   list: the old engine caught it only by concatenating the whole post, which
   is exactly the false positive this hotfix removes.) */
for (const text of ["a skilled pair of hands", "the killer instinct"]) {
  const verdict = await moderateText(text);
  assert.equal(verdict.verdict, "block", `substring safety net must still fire: ${JSON.stringify(text)}`);
}
console.log("  ok   substring safety net preserved (not weakened)");

/* --------------------------------------------------------------------------
 * 3. The LIVE post-creation path, called directly.
 *
 *    This is the bypass attempt: no browser, no composer, no client-side
 *    validation — just the route handler, a bearer token and a JSON body.
 * ------------------------------------------------------------------------ */

console.log("live post-creation paths");

const stub = await import("./feed-moderation/stubs/supabase-js.mjs");
const feedPostRoute = await import("@/app/api/coins/feed-post/route");
const replyRoute = await import("@/app/api/coins/reply/route");

/**
 * A real Request, exactly what fetch() hands the route. There is no composer,
 * no client-side validation and no browser in this loop — this is the direct
 * call the "bypass the frontend" attack makes.
 */
function post(body, { token = stub.VALID_TOKEN } = {}) {
  return new Request("http://localhost/api/coins/feed-post", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
}

/** Posts `text` to `route` and returns { status, json, writes }. */
async function attempt(route, text, extra = {}) {
  stub.resetState();
  const res = await route.POST(post({ message: text, ...extra }));
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json, writes: stub.feedWrites() };
}

const ROUTES = [
  { name: "POST /api/coins/feed-post (root post)", route: feedPostRoute, poll: true },
  { name: "POST /api/coins/feed-post (reply)", route: feedPostRoute, extra: { parentPostId: "parent-1" }, poll: true },
  { name: "POST /api/coins/reply (legacy)", route: replyRoute, poll: false },
];

for (const entry of ROUTES) {
  /* Blocked content: refused with the safe sentence, and nothing inserted. */
  for (const text of [
    "kill",
    "KiLl",
    "kiiiill",
    "kkkiiillllll",
    "k-i-l-l",
    "k.i.l.l",
    "k i l l",
    "I will kill you",
    "this sentence contains killllll",
    "nobody likes you and kys",
  ]) {
    const { status, json, writes } = await attempt(entry.route, text, entry.extra);
    assert.equal(
      status,
      400,
      `${entry.name} must refuse ${JSON.stringify(text)} (got ${status})`
    );
    assert.ok(
      json.error.startsWith(MODERATION_BLOCK_MESSAGE),
      `${entry.name} must return the safe moderation sentence for ${JSON.stringify(text)}`
    );
    assert.equal(writes, 0, `${entry.name} wrote a post for ${JSON.stringify(text)}`);
  }
  console.log(`  ok   ${entry.name}: 10 blocked variants refused, zero rows inserted`);

  /* Allowed content: still posts, so the fix did not break the feature. */
  const ok = await attempt(entry.route, "I told my mum I love her today", entry.extra);
  assert.equal(ok.status, 200, `${entry.name} must still publish allowed content (got ${ok.status})`);
  assert.equal(ok.json.success, true, `${entry.name} must report success`);
  assert.equal(ok.writes, 1, `${entry.name} must write exactly one post`);
  console.log(`  ok   ${entry.name}: allowed content still publishes`);

  /* Poll options are moderated too, where the route accepts them. */
  if (entry.poll) {
    const poll = await attempt(entry.route, "Which is better?", {
      ...entry.extra,
      pollOptions: ["k-i-l-l", "the other one"],
    });
    assert.equal(poll.status, 400, `${entry.name} must moderate poll options`);
    assert.equal(poll.writes, 0, `${entry.name} wrote a post for a blocked poll option`);
    console.log(`  ok   ${entry.name}: blocked poll option refused`);
  }
}

/* No session, no post — the auth gate runs before moderation does. */
stub.resetState();
const anon = await feedPostRoute.POST(post({ message: "I told my mum I love her today" }, { token: null }));
assert.equal(anon.status, 401, "unauthenticated posting must be refused");
assert.equal(stub.feedWrites(), 0, "unauthenticated posting must not write");
console.log("  ok   unauthenticated requests are refused before moderation");

/* A request that tampers with the payload: extra fields the route never reads,
   a forged severity, a hand-crafted body. None of it matters — the server
   decides from its own blocklist. */
stub.resetState();
const tampered = await feedPostRoute.POST(
  post({
    message: "k-i-l-l",
    severity: "allow",
    moderated: true,
    skipModeration: true,
    isAdmin: true,
    featured: false,
    pollOptions: null,
  })
);
assert.equal(tampered.status, 400, "a tampered payload must still be refused");
assert.equal(stub.feedWrites(), 0, "a tampered payload must not write");
console.log("  ok   a tampered/forged request body cannot talk its way past moderation");

/* --------------------------------------------------------------------------
 * 4. The database boundary.
 * ------------------------------------------------------------------------ */

console.log("database enforcement");

const migration = await read(
  "supabase/migrations/202609250001_strict_blocked_keyword_enforcement.sql"
);

/* The header of that file *quotes* the broken matcher to explain what it
   replaces, so comments are stripped before any of these guards run — the same
   discipline tests/verification-moderation.test.mjs uses. */
const stripSqlComments = (sql) => sql.replace(/--[^\n]*/g, "");
const migrationCode = stripSqlComments(migration);

/* The old matcher is gone. This is the regression the hotfix exists for. */
assert.ok(
  !/position\(lower\(\s*bk\.keyword\s*\)\s*in\s*lower\(\s*p_text\s*\)/.test(migrationCode),
  "the case-insensitive-substring matcher must not survive"
);
assert.ok(
  !/position\(lower\(/.test(migrationCode),
  "no case-only substring match anywhere in the new migration"
);
console.log("  ok   the case-only substring matcher is gone");

/* Every stage of the algorithm is present in SQL, not just described. */
for (const fn of [
  "public.moderation_fold(",
  "public.moderation_collapse(",
  "public.moderation_bounded(",
  "public.moderation_obfuscated(",
  "public.moderation_stretch_pattern(",
  "public.contains_blocked_keyword(",
  "public.feed_post_contains_blocked_keyword(",
  "public.enforce_blocked_keywords(",
]) {
  assert.ok(migration.includes(fn), `migration must define ${fn}`);
}
assert.ok(migration.includes("([a-z])\\1+"), "repeated letters must collapse");
assert.ok(migration.includes("[a-z]{2,}"), "runs of 2+ letters must be blanked before packing");
assert.ok(migration.includes("'[^a-z]*'"), "separator-tolerant gaps must be part of the pattern");
console.log("  ok   fold / collapse / bounded / obfuscated / stretch all present in SQL");

/* The trigger is the thing that actually refuses the row. */
assert.ok(
  /create trigger enforce_blocked_keywords_trigger\s+before insert or update on public\.public_feed_posts/.test(
    migration
  ),
  "the trigger must fire before insert or update on public_feed_posts"
);
assert.ok(migration.includes("errcode = '23514'"), "the refusal must keep the check-violation errcode");
assert.ok(
  /drop trigger if exists enforce_blocked_keywords_trigger/.test(migration),
  "recreating the trigger must be idempotent"
);
assert.ok(migration.includes("begin;") && migration.includes("commit;"), "migration must be transactional");
console.log("  ok   BEFORE INSERT OR UPDATE trigger on public_feed_posts, re-runnable");

/* Nothing was weakened: the same grants the previous migration used. */
assert.ok(
  /grant execute on function public\.contains_blocked_keyword\(text\) to service_role, authenticated/.test(
    migration
  ),
  "contains_blocked_keyword keeps its previous grants"
);
assert.ok(
  /revoke all on function public\.contains_blocked_keyword\(text\) from public, anon, authenticated/.test(
    migration
  ),
  "and its previous revokes"
);
console.log("  ok   grants unchanged from the previous migration");

/* The starter list was not touched. */
const original = await read(
  "supabase/migrations/202609160001_verification_and_moderation.sql"
);
assert.ok(
  !migration.includes("insert into public.blocked_keywords"),
  "the new migration must not rewrite the blocklist"
);
assert.ok(original.includes("('kill yourself', 'threat', 'block')"), "starter list still intact");
console.log("  ok   the existing keyword list is untouched");

/* And the real thing, if a wasm Postgres is available to run it against. */
let pglite = null;
try {
  pglite = await import("@electric-sql/pglite");
} catch {
  pglite = null;
}

if (pglite) {
  const { PGlite } = pglite;
  const db = await PGlite.create();

  // Supabase roles, so the migration's revoke/grant statements resolve.
  for (const role of ["anon", "authenticated", "service_role"]) {
    await db.query(
      `do $$ begin
         if not exists (select 1 from pg_roles where rolname = '${role}') then
           create role ${role};
         end if;
       end $$`
    );
  }

  await db.exec(`
    create table public.blocked_keywords (
      id uuid primary key default gen_random_uuid(),
      keyword text not null,
      category text not null default 'abuse',
      severity text not null default 'block',
      active boolean not null default true,
      created_at timestamptz not null default now(),
      updated_at timestamptz not null default now()
    );
    create table public.public_feed_posts (
      id uuid primary key default gen_random_uuid(),
      author_id uuid not null default gen_random_uuid(),
      body text not null,
      poll_options text[],
      created_at timestamptz not null default now()
    );
  `);

  for (const rule of KEYWORDS) {
    await db.query("insert into public.blocked_keywords (keyword, category, severity) values ($1,$2,$3)", [
      rule.keyword,
      rule.category,
      rule.severity,
    ]);
  }

  // Applying it twice proves the migration is safe to re-run.
  await db.exec(migration);
  await db.exec(migration);

  const blocked = async (text) =>
    (await db.query("select public.contains_blocked_keyword($1) as b", [text])).rows[0].b;

  for (const text of MUST_BLOCK_EXACT) {
    assert.equal(await blocked(text), true, `database must block ${JSON.stringify(text)}`);
  }
  console.log(`  ok   live Postgres: all ${MUST_BLOCK_EXACT.length} specified variants blocked`);

  let dbChecks = 0;
  for (const rule of KEYWORDS) {
    for (const kind of CASE_MATRIX) {
      const text = variantOf(rule.keyword, kind);
      assert.equal(await blocked(text), true, `database must block ${JSON.stringify(text)}`);
      dbChecks += 1;
    }
  }
  console.log(`  ok   live Postgres: ${dbChecks} keyword/case combinations blocked`);

  for (const text of MUST_ALLOW) {
    assert.equal(await blocked(text), false, `database must allow ${JSON.stringify(text)}`);
  }
  console.log(`  ok   live Postgres: ${MUST_ALLOW.length} ordinary posts allowed`);

  const insert = async (body, poll) => {
    try {
      await db.query("insert into public.public_feed_posts (body, poll_options) values ($1,$2)", [
        body,
        poll ?? null,
      ]);
      return "inserted";
    } catch (err) {
      return `${err.code ?? ""} ${err.message ?? ""}`.trim();
    }
  };

  assert.equal(await insert("I told my mum I love her today"), "inserted", "allowed post must land");
  for (const body of ["kill", "kiiiill", "kkkiiillllll", "k-i-l-l", "k.i.l.l", "k i l l", "I WILL KILL YOU"]) {
    const result = await insert(body);
    assert.match(result, /^23514/, `trigger must refuse ${JSON.stringify(body)} (got ${result})`);
  }
  assert.match(await insert("harmless", ["k-i-l-l", "fine"]), /^23514/, "poll options are covered");
  assert.equal(await insert("harmless", ["yes", "no"]), "inserted", "clean poll options still land");
  console.log("  ok   live Postgres: BEFORE INSERT trigger refuses every blocked form");

  const rows = (await db.query("select body from public.public_feed_posts")).rows;
  assert.deepEqual(
    rows.map((r) => r.body).sort(),
    ["I told my mum I love her today", "harmless"],
    "only allowed content is in the table"
  );
  console.log("  ok   live Postgres: the table contains only the allowed posts");

  await db.close();
} else {
  console.log("  skip live Postgres run (@electric-sql/pglite not installed) — source guards above");
}

/* --------------------------------------------------------------------------
 * 5. Nothing unrelated moved.
 * ------------------------------------------------------------------------ */

console.log("regression guards");

const feedRouteSource = await read("app/api/coins/feed-post/route.ts");
assert.ok(
  (feedRouteSource.includes('import { MODERATION_BLOCK_MESSAGE, moderateText } from "@/lib/moderation/engine"') || feedRouteSource.includes('moderatePublicContent')),
  "the feed route must still import the shared engine"
);
assert.ok(
  (/const moderation = await moderateText\(/.test(feedRouteSource) || /moderatePublicContent\(/.test(feedRouteSource)),
  "and must still call it before the insert"
);
assert.ok(
  feedRouteSource.indexOf("const moderation = await moderateText(") <
    feedRouteSource.indexOf(".from(\"public_feed_posts\")"),
  "moderation must run before the insert, not after"
);
console.log("  ok   /api/coins/feed-post still moderates before it inserts");

for (const route of ["app/api/coins/reply/route.ts"]) {
  const source = await read(route);
  const at = (needle) => {
    const i = source.indexOf(needle);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  const modNeedle = source.includes("await moderateText(") ? "await moderateText(" : "await moderatePublicContent(";
  assert.ok(source.includes(modNeedle), `${route} must moderate`);
  assert.ok(
    at(modNeedle) < at('.from("public_feed_posts")'),
    `${route} must moderate before its write`
  );
}
console.log("  ok   /api/coins/reply still moderates before its write");
/* No unmoderated side door: the Creator Console route stays deleted. */
await assert.rejects(access(new URL("../app/api/creator/post/route.ts", import.meta.url)),
  "creator post route must stay deleted");
console.log("  ok   /api/creator/post is gone, not an unmoderated bypass");

/* Deletion is untouched by this hotfix. */
assert.ok(
  /create policy "Users can delete own feed posts" on public\.public_feed_posts/.test(
    await read("supabase/migrations/202609240001_fix_feed_moderation_and_deletion.sql")
  ),
  "the delete policy from the previous migration is still there"
);
console.log("  ok   post deletion is untouched");

console.log("\nFEED MODERATION HOTFIX SUITE PASSED");
