/** Static web/native parity checks for the shared membership contract. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const policy = JSON.parse(read("shared/membership-policy.json"));

test("official tier policy matches the product contract", () => {
  assert.equal(policy.period_days, 30);
  assert.equal(policy.plans.free.price, 0);
  assert.equal(policy.plans.premium.price, 800);
  assert.equal(policy.plans.gold.price, 2000);
  assert.deepEqual(
    [policy.plans.free.chat_unlocks, policy.plans.premium.chat_unlocks, policy.plans.gold.chat_unlocks],
    [5, 50, 150],
  );
  assert.deepEqual(
    [policy.plans.free.hints, policy.plans.premium.hints, policy.plans.gold.hints],
    [0, 30, 90],
  );
  assert.deepEqual(
    [policy.plans.free.feed_photos, policy.plans.premium.feed_photos, policy.plans.gold.feed_photos],
    [1, 4, 10],
  );
  assert.equal(policy.plans.free.calls, false);
  assert.equal(policy.plans.premium.calls, true);
  assert.equal(policy.plans.gold.calls, true);
  assert.equal(policy.hint_coin_cost, 4);
  assert.equal(policy.chat_photo_coin_cost, 10);
});

test("web and native call the same server-authoritative membership RPCs", () => {
  for (const path of ["lib/membership.ts", "whisper-native/lib/membership.ts"]) {
    const src = read(path);
    for (const rpc of ["my_membership", "purchase_membership"]) {
      assert.ok(src.includes(rpc), `${path} must call ${rpc}`);
    }
    assert.ok(!/auto_renew\s*:\s*true/.test(src), `${path} must not enable auto-renew`);
  }
  for (const path of ["lib/verification.ts", "whisper-native/lib/verification.ts"]) {
    const src = read(path);
    for (const rpc of ["apply_member_verification", "my_member_verification"]) {
      assert.ok(src.includes(rpc), `${path} must call ${rpc}`);
    }
  }
});

test("pricing constants and membership headline agree across platforms", () => {
  for (const path of ["lib/coins.ts", "whisper-native/lib/coins.ts"]) {
    const src = read(path);
    assert.match(src, /HINT_UNLOCK_COST\s*=\s*4/);
    assert.match(src, /SEND_VOICE_COST\s*=\s*0/);
    assert.match(src, /FEED_POST_COST\s*=\s*0/);
    assert.match(src, /FEED_PHOTO_POST_COST\s*=\s*0/);
  }
  const headline = "Connect More. Discover More. Stay Anonymous.";
  assert.ok(read("shared/membership.ts").includes(headline));
  assert.ok(read("components/wallet/CoinMembershipPlans.tsx").includes("MEMBERSHIP_HEADLINE"));
  assert.ok(read("whisper-native/components/coins/CoinMembershipPlans.tsx").includes("MEMBERSHIP_HEADLINE"));
  assert.match(read("app/premium/page.tsx"), /export \{ default \} from "\.\.\/coins\/page"/);
  assert.match(read("whisper-native/app/premium.tsx"), /export \{ default \} from "\.\/coins"/);
});

test("migrations seed the policy and keep verification free / manual", () => {
  const m1 = read("supabase/migrations/202611020001_membership_entitlements.sql");
  const m3 = read("supabase/migrations/202611020003_membership_verification.sql");
  assert.ok(m1.includes("membership_config"));
  assert.ok(m1.includes("800") && m1.includes("2000"));
  assert.ok(m1.includes("supabase_realtime"));
  assert.ok(m3.includes("verification_now_free"));
  assert.ok(m3.includes("verification_auto_renew=false") || m3.includes("verification_auto_renew = false"));
  assert.ok(m3.includes("supabase_realtime"));
});
