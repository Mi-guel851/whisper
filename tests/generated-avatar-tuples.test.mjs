import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

/* Mirror of whisper_generated_avatar_tuple in 202612310004. */
const SPAN = 8589934592n; // 4 styles x 2^31 seeds
const STYLES = ["adventurer", "lorelei", "notionists", "micah"];
function tupleFor(n) {
  const scattered = (BigInt(n) * 2654435761n) % SPAN;
  return { style: STYLES[Number(scattered / 2147483648n)], seed: Number(scattered % 2147483648n) };
}

test("scatter is injective over the first 200k sequence values", () => {
  const seen = new Set();
  for (let n = 1; n <= 200_000; n += 1) {
    const { style, seed } = tupleFor(n);
    const key = `${style}:${seed}`;
    assert.ok(!seen.has(key), `duplicate tuple at ${n}`);
    seen.add(key);
    assert.ok(seed >= 0 && seed < 2147483648);
  }
  /* Span is a power of two and the multiplier is odd, hence coprime:
     the multiply is a permutation of the whole 8.5B span, not just the
     sampled prefix. */
  assert.equal(2654435761 % 2, 1);
  assert.equal(SPAN, 2n ** 33n);
});

test("scatter spreads across all four styles early", () => {
  const styles = new Set(Array.from({ length: 100 }, (_, i) => tupleFor(i + 1).style));
  assert.equal(styles.size, 4);
});

test("migration pins the same constants as this mirror", () => {
  const sql = read("../supabase/migrations/202612310004_generated_avatar_tuples.sql");
  assert.match(sql, /2654435761/);
  assert.match(sql, /8589934592/);
  assert.match(sql, /profiles_generated_avatar_tuple_unique/);
  assert.match(sql, /avatar_version smallint not null default 1/);
  assert.doesNotMatch(sql, /update public\.profiles set avatar_version = 2/);
});

test("clients fall back to v1 and disable v2 when the RPC is missing", () => {
  const native = read("../whisper-native/lib/identity.ts");
  assert.match(native, /generated_avatars_for/);
  assert.match(native, /avatarRpcMissing = true/);
  assert.match(native, /seed=\$\{encodeURIComponent\(userId\)\}/, "v1 derivation retained as fallback");
  const web = read("../lib/generatedAvatar.ts");
  assert.match(web, /registerGeneratedAvatarTuple/);
  assert.match(web, /seed=\$\{encodeURIComponent\(userId\)\}/, "web v1 derivation retained as fallback");
});
