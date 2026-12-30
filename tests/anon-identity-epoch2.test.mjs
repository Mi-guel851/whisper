import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

/* Anonymous identity at scale: epoch-1 / epoch-2 handle spaces.
 *
 * Handles are assigned from a sequence, not hashed, so the question is not
 * the birthday bound -- it is whether the sequence -> handle map is a
 * bijection over each epoch's span, and whether the epochs (and the
 * Ghost.<n> fallback) are disjoint as strings. This test proves both:
 * exhaustively for the scatter permutation over the full spans
 * (7,560,000 + 75,600,000 values), and by mixed-radix inversion on samples
 * for the word/suffix decomposition. It also pins the constants in the
 * migration files to the numbers simulated here, so SQL and test cannot
 * drift apart silently.
 *
 * Run: node tests/anon-identity-epoch2.test.mjs
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const epoch1Sql = read("supabase/migrations/202608210001_unique_identities.sql");
const epoch2Sql = read("supabase/migrations/202612300002_anon_identity_epoch2.sql");
const ok = (label) => console.log(`  ok  ${label}`);

/* ---- constants, pinned to the migrations ------------------------------- */

const MULTIPLIER = 2654435761n;
const EPOCH1_SPAN = 30 * 28 * 9000; // 7,560,000
const EPOCH2_SPAN = 30 * 28 * 90000; // 75,600,000
const EPOCH2_FIRST = EPOCH1_SPAN + 1; // 7,560,001
const EPOCH2_LAST = EPOCH1_SPAN + EPOCH2_SPAN; // 83,160,000
assert.equal(EPOCH1_SPAN, 7_560_000);
assert.equal(EPOCH2_SPAN, 75_600_000);
assert.equal(EPOCH2_LAST, 83_160_000);
assert.match(epoch1Sql, /span bigint := 30 \* 28 \* 9000/);
assert.match(epoch2Sql, /span bigint := 30 \* 28 \* 90000/);
assert.match(epoch2Sql, /n between 7560001 and 83160000/);
assert.match(epoch2Sql, /10000 \+ \(\(k \/ 840\) % 90000\)/);
assert.ok(epoch2Sql.includes("2654435761"), "epoch 2 keeps the epoch-1 multiplier");
// Largest epoch-2 product stays far inside bigint.
assert.ok(BigInt(EPOCH2_SPAN) * MULTIPLIER < 2n ** 63n - 1n);
ok("space sizes: epoch1 7,560,000 + epoch2 75,600,000 = 83,160,000 handles");

function gcd(a, b) {
  a = BigInt(a); b = BigInt(b);
  while (b) [a, b] = [b, a % b];
  return a;
}
assert.equal(gcd(MULTIPLIER, EPOCH1_SPAN), 1n, "multiplier coprime to epoch-1 span");
assert.equal(gcd(MULTIPLIER, EPOCH2_SPAN), 1n, "multiplier coprime to epoch-2 span");
// 75,600,000 = 2^7 * 3^3 * 5^5 * 7, as claimed in the migration header.
assert.equal(2 ** 7 * 3 ** 3 * 5 ** 5 * 7, EPOCH2_SPAN);
assert.equal(2 ** 6 * 3 ** 3 * 5 ** 4 * 7, EPOCH1_SPAN);
ok("gcd(2654435761, span) = 1 for both spans, so the scatter permutes each span");

/* ---- word lists: identical across epochs, extracted from the SQL ------- */

function wordLists(sql) {
  const arrays = [...sql.matchAll(/array\[([\s\S]*?)\]/g)]
    .map((m) => [...m[1].matchAll(/'([A-Za-z]+)'/g)].map((w) => w[1]))
    .filter((words) => words.length >= 28);
  assert.equal(arrays.length, 2, "exactly an adjective and a noun list");
  return arrays;
}
const [adj1, noun1] = wordLists(epoch1Sql);
const [adj2, noun2] = wordLists(epoch2Sql);
assert.deepEqual(adj2, adj1, "epoch-2 adjectives match epoch 1, in order");
assert.deepEqual(noun2, noun1, "epoch-2 nouns match epoch 1, in order");
assert.equal(adj1.length, 30);
assert.equal(noun1.length, 28);
assert.equal(new Set(adj1).size, 30);
assert.equal(new Set(noun1).size, 28);
ok("vocabulary: same 30 adjectives x 28 nouns in both epochs");

/* ---- JS simulation of the SQL mapping (BigInt: products exceed 2^53) -- */

function scatter(m, span) {
  return Number((BigInt(m) * MULTIPLIER) % BigInt(span));
}
function decompose(k, suffixBase, suffixCount) {
  return `${adj1[Math.floor(k / 28) % 30]}${noun1[k % 28]}.${suffixBase + (Math.floor(k / 840) % suffixCount)}`;
}
const epoch1Name = (n) => decompose(scatter(n, EPOCH1_SPAN), 1000, 9000);
const epoch2Name = (n) => decompose(scatter(n - EPOCH1_SPAN, EPOCH2_SPAN), 10000, 90000);
const ghostName = (n) => `Ghost.${n}`;

// Boundary values, computed independently of this file's simulation.
assert.equal(epoch1Name(1), "LunarOwl.2042");
assert.equal(epoch1Name(EPOCH1_SPAN), "DarkWolf.1000");
assert.equal(epoch2Name(EPOCH2_FIRST), "LunarOwl.20042");
assert.equal(epoch2Name(EPOCH2_LAST), "DarkWolf.10000");
assert.equal(ghostName(EPOCH2_LAST + 1), "Ghost.83160001");
ok("boundary handles match independently computed values");

/* ---- exhaustive bijection of the scatter over each full span ----------- */
/* k(m) = (m * MULTIPLIER) mod span, walked iteratively:
 * k(m+1) = (k(m) + MULTIPLIER mod span) mod span. The iterative walk is
 * checked against the BigInt formula on samples, then every k in the span
 * must be visited exactly once. */

function provePermutation(span, label) {
  const step = Number(MULTIPLIER % BigInt(span));
  const visited = new Uint8Array(span);
  let k = 0;
  for (let m = 1; m <= span; m += 1) {
    k += step; // step < span and k < span, so one subtraction re-normalizes
    if (k >= span) k -= span;
    if (visited[k] !== 0) assert.fail(`${label}: k=${k} visited twice (m=${m})`);
    visited[k] = 1;
    if (m <= 1000 || m % 999_983 === 0 || m === span) {
      assert.equal(k, scatter(m, span), `${label}: iterative walk matches formula at m=${m}`);
    }
  }
  assert.equal(k, 0, `${label}: full lap returns to 0`);
  ok(`${label}: scatter is a permutation of all ${span.toLocaleString("en-US")} values (exhaustive)`);
}
provePermutation(EPOCH1_SPAN, "epoch 1");
provePermutation(EPOCH2_SPAN, "epoch 2");

/* ---- decomposition is a bijection: mixed-radix inversion on samples ---- */
/* noun radix 28, adjective radix 30, suffix radix 9,000 / 90,000;
 * 28 * 30 * suffixCount = span, so (suffix, adjective, noun) <-> k. */

function invert(name, suffixBase) {
  const [words, suffix] = name.split(".");
  for (let a = 0; a < adj1.length; a += 1) {
    if (!words.startsWith(adj1[a])) continue;
    const nounIndex = noun1.indexOf(words.slice(adj1[a].length));
    if (nounIndex === -1) continue;
    return (Number(suffix) - suffixBase) * 840 + a * 28 + nounIndex;
  }
  throw new Error(`cannot parse handle ${name}`);
}
// Deterministic sample (LCG) plus boundaries, both epochs.
let seed = 0x2545f491;
const nextSample = (span) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return 1 + (seed % span);
};
for (const [label, span, base, nameOf, offset] of [
  ["epoch 1", EPOCH1_SPAN, 1000, epoch1Name, 0],
  ["epoch 2", EPOCH2_SPAN, 10000, epoch2Name, EPOCH1_SPAN],
]) {
  const probes = [1, 2, 3, span - 1, span, ...Array.from({ length: 20_000 }, () => nextSample(span))];
  const names = new Set();
  for (const m of probes) {
    const name = nameOf(offset + m);
    assert.equal(invert(name, base), scatter(m, span), `${label}: ${name} inverts to its scattered value`);
    names.add(name);
  }
  assert.equal(names.size, new Set(probes).size, `${label}: sampled handles are distinct`);
  ok(`${label}: decomposition inverts exactly on ${probes.length.toLocaleString("en-US")} sampled handles`);
}

/* ---- disjointness across epochs and the Ghost fallback ----------------- */

const EPOCH1_SHAPE = /^[A-Z][a-z]+[A-Z][a-z]+\.\d{4}$/;
const EPOCH2_SHAPE = /^[A-Z][a-z]+[A-Z][a-z]+\.\d{5}$/;
const GHOST_SHAPE = /^Ghost\.\d{7,}$/;
const combined = new Set();
for (let i = 0; i < 20_000; i += 1) {
  // Strided, hence distinct, sequence values within each epoch.
  const n1 = 1 + ((i * 7919) % EPOCH1_SPAN);
  const n2 = EPOCH1_SPAN + 1 + ((i * 104729) % EPOCH2_SPAN);
  const a = epoch1Name(n1);
  const b = epoch2Name(n2);
  assert.match(a, EPOCH1_SHAPE);
  assert.match(b, EPOCH2_SHAPE);
  assert.ok(!EPOCH2_SHAPE.test(a) && !EPOCH1_SHAPE.test(b), "4- vs 5-digit suffixes cannot overlap");
  combined.add(a).add(b);
}
// Ghost.<n> rows already issued past epoch 1, and the retained fallback
// past epoch 2, share no string with either vocabulary epoch.
for (const n of [EPOCH1_SPAN + 1, 9_999_999, EPOCH2_LAST + 1, 999_999_999]) {
  const ghost = ghostName(n);
  assert.match(ghost, GHOST_SHAPE);
  assert.ok(!EPOCH1_SHAPE.test(ghost) && !EPOCH2_SHAPE.test(ghost));
  combined.add(ghost);
}
assert.equal(combined.size, 40_004, "no sampled handle repeats across epochs or Ghost fallback");
ok("epoch 1 (4 digits), epoch 2 (5 digits) and Ghost.<n> (7+ digits, no noun) are disjoint");

/* ---- birthday numbers (for contrast: hashing would collide) ------------ */
/* Sequence assignment never collides inside a span. These numbers are why
 * the handle must NOT be derived by hashing into the same spaces -- the
 * failure mode of the retired client-side FNV fallback. */

const birthday50 = (space) => Math.sqrt(2 * space * Math.log(2));
assert.ok(Math.abs(birthday50(EPOCH1_SPAN) - 3237) < 1, "epoch-1 space: ~3,237 random draws to 50% collision");
assert.ok(Math.abs(birthday50(EPOCH2_SPAN) - 10237) < 1, "epoch-2 space: ~10,237");
assert.ok(Math.abs(birthday50(EPOCH1_SPAN + EPOCH2_SPAN) - 10737) < 1, "combined space: ~10,737");
// At 100,000 users, random assignment into the combined space would expect
// ~60 colliding pairs; the sequence expects exactly zero.
const expectedPairs = (users, space) => (users * (users - 1)) / (2 * space);
assert.ok(Math.abs(expectedPairs(100_000, EPOCH1_SPAN + EPOCH2_SPAN) - 60.1) < 0.1);
ok("birthday contrast documented: ~10,737 random draws to 50% in the combined space; sequence assignment collides never");

/* ---- generated faces: what actually repeats ---------------------------- */
/* Web (lib/generatedAvatar.ts) and native (whisper-native/lib/identity.ts)
 * derive style = FNV-1a(userId) % 6 and seed DiceBear with the full UUID.
 * The seed is unique per account, so no two accounts share a face URL; the
 * 32-bit hash only picks among 6 styles. Hash collisions (~77k users to
 * 50%) therefore do NOT imply identical faces -- the seeds still differ.
 * Exact visual collisions depend on DiceBear's per-style option counts,
 * which are not vendored here, so no such number is asserted. */

const webAvatar = read("lib/generatedAvatar.ts");
const nativeIdentity = read("whisper-native/lib/identity.ts");
for (const source of [webAvatar, nativeIdentity]) {
  for (const style of ["adventurer", "lorelei", "notionists", "open-peeps", "personas", "micah"]) {
    assert.ok(source.includes(`"${style}"`), `avatar style ${style} present on both platforms`);
  }
  assert.match(source, /seed=\$\{encodeURIComponent\(userId\)\}/, "DiceBear seed is the full user id");
}
assert.ok(Math.abs(birthday50(2 ** 32) - 77163) < 1, "32-bit style hash: ~77,163 users to 50% hash collision");
assert.equal(100_000 / 6 > 16_666, true, "at 100k users ~16,667 share each of the 6 styles");
ok("faces: unique seed per account, 6 styles, 32-bit style hash (~77k birthday) -- seed/URL unique per account, but rendered faces CAN repeat (finite per-style option space + 32-bit DiceBear PRNG) -- v2 DB assignment required for zero duplicates");

/* ---- migration content guards ------------------------------------------ */

assert.match(epoch2Sql, /MANUAL APPLY/, "manual-apply note present");
assert.match(epoch2Sql, /ROLLBACK/, "rollback note present");
assert.match(epoch2Sql, /pg_advisory_xact_lock\(hashtextextended\('whisper-anon:'/, "per-candidate advisory lock retained");
assert.match(epoch2Sql, /create table if not exists public\.anon_name_reserved/, "tombstone table created");
assert.match(epoch2Sql, /after delete or update of anon_name on public\.profiles/, "tombstone trigger on delete/rename");
assert.match(epoch2Sql, /from public\.anon_name_reserved r/, "generator probes tombstones");
assert.match(epoch2Sql, /else 'Ghost\.' \|\| n::text/, "Ghost fallback retained past epoch 2");
assert.ok(!/update\s+public\.profiles/i.test(epoch2Sql), "migration never renames an existing profile");
assert.ok(!/avatar_version|generated_avatar/.test(epoch2Sql),
  "no half-wired avatar schema: v2 face assignment is a documented follow-up, not dead columns");
assert.match(epoch2Sql, /revoke all on table public\.anon_name_reserved from public, anon, authenticated/,
  "tombstones are not client-readable");
ok("migration guards: advisory lock, tombstones, Ghost fallback, no renames, no dead avatar columns");

/* ---- client negative-cache TTL ----------------------------------------- */

const webNames = read("lib/anonNames.ts");
for (const [label, source] of [["web lib/anonNames.ts", webNames], ["native identity.ts", nativeIdentity]]) {
  const ttl = source.match(/ANON_NAME_NEGATIVE_CACHE_TTL_MS = ([\d_]+) \* ([\d_]+) \* ([\d_]+)/);
  assert.ok(ttl, `${label}: negative-cache TTL constant present`);
  assert.equal(Number(ttl[1]) * Number(ttl[2]) * Number(ttl[3]), 5 * 60 * 1000, `${label}: TTL is 5 minutes`);
  assert.match(source, /const resolvedEmpty = new Map<string, number>\(\)/, `${label}: negative cache stores expiries`);
  assert.match(source, /expiry > Date\.now\(\)/, `${label}: expired negative answers are re-asked`);
  assert.ok(!source.includes("resolvedEmpty.add("), `${label}: no session-pinned negative entries remain`);
  assert.ok(!source.includes("resolvedEmpty.has("), `${label}: all negative checks go through the TTL helper`);
}
ok("negative-cache TTL: 5 minutes on web and native, so 'Anonymous user' cannot pin for a session");

/* ---- dead code stays dead ---------------------------------------------- */

assert.ok(!existsSync(new URL("../lib/anonIdentity.ts", import.meta.url)),
  "lib/anonIdentity.ts (unreferenced hash-derived label) is deleted");
assert.ok(existsSync(new URL("../lib/anonymousIdentity.ts", import.meta.url)),
  "lib/anonymousIdentity.ts (the live neutral label) remains");
ok("unreferenced lib/anonIdentity.ts deleted; live anonymousIdentity.ts untouched");

console.log("anon-identity-epoch2: all checks passed");
