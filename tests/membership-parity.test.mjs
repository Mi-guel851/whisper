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
    [5, 50, 500],
  );
  assert.deepEqual(
    [policy.plans.free.hints, policy.plans.premium.hints, policy.plans.gold.hints],
    [0, 30, 90],
  );
  assert.deepEqual(
    [policy.plans.free.feed_photos, policy.plans.premium.feed_photos, policy.plans.gold.feed_photos],
    [1, 10, 10],
  );
  /* The new-chat allowance is DAILY on every tier (2026-11-18); the copy and
     the server must agree that it is not a monthly figure. */
  assert.equal(policy.chat_unlock_window, "calendar_day_utc");
  assert.deepEqual(
    [policy.feed_text_characters.free, policy.feed_text_characters.premium, policy.feed_text_characters.gold],
    [650, null, null],
    "Free writes 650 characters per post; Premium and Gold have no ceiling",
  );
  assert.equal(policy.limits.feed_post_characters, 20000, "the column's own hard ceiling");
  assert.equal(policy.plans.free.calls, false);
  assert.equal(policy.plans.premium.calls, true);
  assert.equal(policy.plans.gold.calls, true);
  assert.equal(policy.hint_coin_cost, 40);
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
    assert.match(src, /HINT_UNLOCK_COST\s*=\s*40/);
    assert.match(src, /SEND_VOICE_COST\s*=\s*0/);
    assert.match(src, /FEED_POST_COST\s*=\s*0/);
    assert.match(src, /FEED_PHOTO_POST_COST\s*=\s*0/);
  }
  const headline = "Connect More. Discover More. Stay Anonymous.";
  assert.ok(read("shared/membership.ts").includes(headline));
  /* The slogan stays in the shared module for older callers, but neither coin
     page renders it. Buttons, prices and icons carry the membership. */
  assert.ok(!read("components/wallet/CoinMembershipPlans.tsx").includes("MEMBERSHIP_HEADLINE"));
  assert.ok(!read("whisper-native/components/coins/CoinMembershipPlans.tsx").includes("MEMBERSHIP_HEADLINE"));
  assert.ok(!read("app/coins/page.tsx").includes(headline));
  assert.ok(!read("whisper-native/app/coins.tsx").includes(headline));
  assert.match(read("app/premium/page.tsx"), /export \{ default \} from "\.\.\/coins\/page"/);
  assert.match(read("whisper-native/app/premium.tsx"), /export \{ default \} from "\.\/coins"/);
});

test("verified badge application is gated behind eligibility requirements on web and native", () => {
  const sharedVerification = read("shared/member-verification.ts");
  assert.match(sharedVerification, /export function canApplyForVerification\(/);
  assert.match(sharedVerification, /export function canApplyForAnyVerification\(/);
  assert.match(read("components/membership/VerificationCenter.tsx"), /!canApplyForVerification\(state,\s*badge\)/);
  assert.match(read("whisper-native/components/membership/VerificationCenter.tsx"), /!canApplyForVerification\(state,\s*badge\)/);
  assert.match(read("app/coins/page.tsx"), /if \(!canOpenVerificationCta\) return;/);
  assert.match(read("whisper-native/components/coins/CoinPremiumCard.tsx"), /disabled=\{!canInteract\}/);
});

test("the three plan cards keep three clearly different, theme-designed inks", () => {
  /* THE 2026-11-04 PREMIUM PASS. The cards are the same shape in both themes and
     both clients; what changed is the ink. These assertions exist because the
     palette is the redesign: a tier that drifts back to "one colour washed
     three ways", or a light mode that is just the dark values inverted, would
     still render — and would still pass every structural check below. */
  const css = read("app/globals.css");
  const webCss = read("app/premium/coins.css");
  const nativeTheme = read("whisper-native/lib/theme.ts");

  const darkRoot = css.slice(css.indexOf("/* Membership tier tokens"), css.indexOf(':root[data-theme="light"] {', css.indexOf("/* Membership tier tokens")));
  const lightRoot = css.slice(css.indexOf(':root[data-theme="light"] {', css.indexOf("/* Membership tier tokens")));

  const token = (block, name) => {
    const m = block.match(new RegExp(`--${name}:\\s*([^;]+);`));
    assert.ok(m, `--${name} is declared`);
    return m[1].trim();
  };

  /* Every tier owns the full contract in BOTH themes: a slab, a pedestal, a
     rim, a detail ink, a muted ink and its own action gradient. */
  for (const block of [darkRoot, lightRoot]) {
    for (const tier of ["free", "premium", "gold"]) {
      for (const part of ["surface-1", "surface-2", "pedestal", "ambient", "divider", "icon", "ink", "muted", "cta-1", "cta-2", "cta-ink", "glow", "glow-mid", "glow-soft"]) {
        token(block, `membership-${tier}-${part}`);
      }
    }
  }

  /* The three families are distinct hues, not three weights of one: the Free
     slab is neutral (R≈G≈B), Premium's blue channel dominates red, Gold's red
     dominates blue. A regression to a shared violet would break one of these. */
  const rgb = (hex) => {
    const h = hex.replace("#", "");
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  };
  for (const [label, block] of [["dark", darkRoot], ["light", lightRoot]]) {
    /* The pale light slabs cannot carry the hue test on their own (they are
       96-100% light by design), so the hue is taken where it is loudest in each
       theme: the action gradient in light, the slab in dark. */
    const slab = label === "dark" ? "surface-1" : "cta-1";
    const free = rgb(token(block, `membership-free-${slab}`));
    const premium = rgb(token(block, `membership-premium-${slab}`));
    const gold = rgb(token(block, `membership-gold-${slab}`));
    assert.ok(Math.max(...free) - Math.min(...free) <= 30, `${label}: Free must stay a neutral slate (${free})`);
    assert.ok(premium[2] > premium[0] + 30, `${label}: Premium must stay blue-dominant (${premium})`);
    assert.ok(gold[0] > gold[2] + 18, `${label}: Gold must stay warm/bronze (${gold})`);
  }

  /* Designed in both themes: the light slabs are pale, the dark ones deep, so a
     silent inversion (light values in the dark block, or vice versa) fails. */
  const lum = (hex) => {
    const [r, g, b] = rgb(hex);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  for (const tier of ["free", "premium", "gold"]) {
    assert.ok(lum(token(darkRoot, `membership-${tier}-surface-1`)) < 0.35, `${tier}: dark slab is deep`);
    assert.ok(lum(token(lightRoot, `membership-${tier}-surface-1`)) > 0.85, `${tier}: light slab is pale`);
  }

  /* The card actually consumes the per-tier ink — a token nobody reads is not a
     redesign, it is dead CSS. */
  for (const rule of [".coins-plan-title-wrap h3", ".coins-plan-feature-value", ".coins-plan-price strong"]) {
    const m = webCss.match(new RegExp(`${rule.replace(".", "\\.").replace(/ /g, "\\s*")}\\s*\\{[^}]*color:\\s*var\\(--tier-ink\\)`));
    assert.ok(m, `${rule} takes its colour from --tier-ink`);
  }
  assert.match(webCss, /\.coins-plan-feature-label\s*\{[^}]*color:\s*var\(--tier-muted\)/);
  assert.match(webCss, /\.coins-plan-cta\s*\{[^}]*linear-gradient\(135deg,\s*var\(--tier-cta-1\)[\s\S]*?var\(--tier-cta-2\)/);
  assert.match(webCss, /\.coins-plan-cta\s*\{[^}]*color:\s*var\(--tier-cta-ink\)/);

  /* Native mirrors the same numbers, value for value. */
  for (const tier of ["free", "premium", "gold"]) {
    for (const key of ["surface1", "surface2", "pedestal", "icon", "border"]) {
      const web = token(darkRoot, `membership-${tier}-${key.replace(/([0-9])/, "-$1")}`).replace("#", "").toUpperCase();
      assert.ok(
        nativeTheme.toUpperCase().includes(`"#${web}"`),
        `whisper-native/lib/theme.ts must carry the web's ${tier} ${key} (${web})`
      );
    }
  }
});

test("subscription purchase cards are thick, opaque, strokeless, uplifted and carry tier-matched edge glow", () => {
  const webCss = read("app/premium/coins.css");
  const globalsCss = read("app/globals.css");
  const nativePlans = read("whisper-native/components/coins/CoinMembershipPlans.tsx");
  const nativeTheme = read("whisper-native/lib/theme.ts");

  assert.match(webCss, /\.coins-plan-card\s*\{[\s\S]*?border:\s*0;[\s\S]*?linear-gradient\(180deg,\s*var\(--tier-surface-1\)\s*0%,\s*var\(--tier-surface-2\)\s*100%\)/);
  assert.match(webCss, /0 4px 0 0 var\(--tier-pedestal\)/);
  assert.match(webCss, /\.coins-plan-card::after[\s\S]*?var\(--tier-glow\)/);
  assert.match(globalsCss, /--membership-premium-surface-1:/);
  assert.match(globalsCss, /--membership-gold-glow:/);

  assert.match(nativePlans, /planCard:\s*\{[\s\S]*?borderWidth:\s*0/);
  assert.match(nativePlans, /cardPedestal/);
  assert.match(nativePlans, /edgeLightRim/);
  assert.match(nativePlans, /colors=\{\[theme\.surface1,\s*theme\.surface2\]\}/);
  assert.match(nativePlans, /colors=\{\[theme\.edgeGlow,\s*theme\.edgeGlowMid,\s*theme\.edgeGlowClear\]\}/);
  assert.match(nativeTheme, /surface1:/);
  assert.match(nativeTheme, /edgeGlow:/);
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
