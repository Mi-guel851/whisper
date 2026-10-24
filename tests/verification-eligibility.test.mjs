import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { verificationEligibleAt } from "../lib/verificationEligibility.ts";
import { verificationEligibleAt as nativeEligibleAt } from "../whisper-native/lib/verificationEligibility.ts";

for (const fn of [verificationEligibleAt, nativeEligibleAt]) {
  assert.equal(fn("2026-01-31T12:00:00.000Z")?.toISOString(), "2026-02-28T12:00:00.000Z");
  assert.equal(fn("2024-01-31T12:00:00.000Z")?.toISOString(), "2024-02-29T12:00:00.000Z");
  assert.equal(fn("2026-12-01T01:02:03.000Z")?.toISOString(), "2027-01-01T01:02:03.000Z");
  assert.equal(fn("nonsense"), null);
}
const sql = await readFile(new URL("../supabase/migrations/202610210005_verification_minimum_account_age.sql", import.meta.url), "utf8");
assert.match(sql, /auth\.users u[\s\S]*u\.created_at \+ interval '1 month' <= now\(\)/);
assert.ok(sql.indexOf("account_too_new") < sql.indexOf("update public.coins c"), "age check precedes debit");
assert.match(sql, /auth\.uid\(\) <> target_user/);
assert.match(sql, /on conflict do nothing/);

const pricingSql = await readFile(new URL("../supabase/migrations/202610240001_verification_cost_600.sql", import.meta.url), "utf8");
assert.match(pricingSql, /auth\.users u[\s\S]*u\.created_at \+ interval '1 month' <= now\(\)/);
assert.ok(pricingSql.indexOf("account_too_new") < pricingSql.indexOf("update public.coins c"), "600-coin migration keeps age check before debit");
assert.match(pricingSql, /balance = c\.balance - 600[\s\S]*c\.balance >= 600/);
assert.match(pricingSql, /amount_paid in \(40, 100, 600\)/);
assert.match(pricingSql, /auth\.uid\(\) <> target_user/);
assert.match(pricingSql, /on conflict do nothing/);
console.log("verification age (web/native calendar parity and atomic SQL guard): ok");
