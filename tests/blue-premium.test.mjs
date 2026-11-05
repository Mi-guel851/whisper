/** Shared Blue contract + reminder presentation/dismissal (scenarios 16–19).
 * Server lifecycle/authorization scenarios live in blue-premium-postgres.test.mjs.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import ts from "typescript";
import { canApplyForVerification, verificationRequirements, verificationStatusLabel } from "../shared/member-verification.ts";

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
// Exercise the actual shared reminder source. The checkout imports its policy
// JSON without an import attribute (bundler-native); inline that JSON only for
// this Node test rather than changing the web/native module syntax.
const membershipSource = read("shared/membership.ts").replace(
  'import policy from "./membership-policy.json";',
  `const policy = ${read("shared/membership-policy.json")};`,
);
const membershipJs = ts.transpileModule(membershipSource, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { MEMBERSHIP_POLICY, PREMIUM_REMINDER_WINDOW_MS, premiumExpiryReminder, premiumReminderDismissalKey } =
  await import(`data:text/javascript;base64,${Buffer.from(membershipJs).toString("base64")}`);
const NOW = "2026-11-05T12:00:00.000Z";
const iso = ms => new Date(ms).toISOString();
function membership({ tier = "premium", remaining = 86400000, balance = 300, autoRenew, next = null, status = "active" } = {}) {
  const now = Date.parse(NOW);
  return {
    success: true, tier, balance, policy: MEMBERSHIP_POLICY,
    subscription: { id: "cycle-1", tier, starts_at: iso(now - 29 * 86400000), expires_at: iso(now + remaining), price_coins: MEMBERSHIP_POLICY.plans[tier].price, purchase_kind: "new", status, ...(autoRenew === undefined ? {} : { auto_renew: autoRenew }) },
    next_subscription: next, usage: {}, permanent_unlocks: 0, server_time: NOW,
  };
}
function verification({ tier = "free", active = false, clean = true, badge = null, applications = [] } = {}) {
  return { success: true, badge, tier,
    applications: applications.map(a => ({ badge_type: "blue", ...a })),
    badges: badge ? [{ badge_type: badge, status: "active", expires_at: iso(Date.parse(NOW) + 86400000), suspension_reason: null, is_legacy: false }] : [],
    activity: [], server_time: NOW,
    blue: { badge_type: "blue", active_membership: active, no_recent_violations: clean, conduct_window_start: iso(Date.parse(NOW) - 7 * 86400000), conduct_checked_at: NOW, lookback_days: 7, eligible: active && clean },
    white: { badge_type: "white", active_membership: tier === "gold", activity_days: 0, required_activity_days: 30, no_previous_bans: true, no_confirmed_violations: true, integrity_passed: false, enhanced_integrity_passed: false, eligible: false },
  };
}

test("Blue exposes exactly the two requested checks and never treats eligibility as a badge", () => {
  const free = verification();
  assert.deepEqual(verificationRequirements(free.blue).map(r => [r.label, r.met]), [["No Active Premium", false], ["No violations in the last 7 days", true]]);
  assert.equal(canApplyForVerification(free, "blue"), false);
  const recent = verification({ tier: "premium", active: true, clean: false });
  assert.deepEqual(verificationRequirements(recent.blue).map(r => [r.label, r.met]), [["Active Premium", true], ["Recent violation detected", false]]);
  assert.equal(canApplyForVerification(recent, "blue"), false);
  for (const tier of ["premium", "gold"]) {
    const eligible = verification({ tier, active: true });
    assert.equal(canApplyForVerification(eligible, "blue"), true);
    assert.equal(eligible.badge, null);
    assert.equal(verificationRequirements(eligible.blue).length, 2);
  }
  const pending = verification({ tier: "premium", active: true, applications: [{ status: "pending" }] });
  assert.equal(canApplyForVerification(pending, "blue"), false);
  assert.equal(verificationStatusLabel(pending, "blue"), "Pending Approval");
  assert.equal(verificationStatusLabel(verification({ tier: "premium", active: true, badge: "blue" }), "blue"), "Active Verification");
});

test("16. Manual renewal reminder appears within two days with the actual date, price and balance", () => {
  const state = membership({ remaining: PREMIUM_REMINDER_WINDOW_MS - 1, balance: 300, autoRenew: false });
  const reminder = premiumExpiryReminder(state);
  assert.ok(reminder);
  assert.equal(reminder.subscriptionId, "cycle-1");
  assert.equal(reminder.expiresAt, state.subscription.expires_at);
  assert.equal(reminder.renewalPrice, 800);
  assert.equal(reminder.balance, 300);
  assert.equal(reminder.autoRenew, false);
  assert.equal(reminder.shortfall, 500);
  assert.equal(premiumExpiryReminder(membership({ remaining: PREMIUM_REMINDER_WINDOW_MS + 1 })), null);
  assert.equal(premiumExpiryReminder(membership({ remaining: 0 })), null);
  assert.equal(premiumExpiryReminder(membership({ status: "expired" })), null);
  assert.equal(premiumExpiryReminder(null), null);
});

test("17. Automatic renewal with insufficient actual coins still gets the optional reminder", () => {
  const reminder = premiumExpiryReminder(membership({ tier: "gold", balance: 1999, autoRenew: true }));
  assert.ok(reminder);
  assert.equal(reminder.autoRenew, true);
  assert.equal(reminder.renewalPrice, 2000);
  assert.equal(reminder.shortfall, 1);
});

test("18. Funded automatic renewal or an already-paid contiguous renewal stays quiet", () => {
  assert.equal(premiumExpiryReminder(membership({ balance: 800, autoRenew: true })), null);
  assert.equal(premiumExpiryReminder(membership({ balance: 5000, autoRenew: true })), null);
  const state = membership({ balance: 0 });
  state.next_subscription = { ...state.subscription, id: "cycle-2", starts_at: state.subscription.expires_at, expires_at: iso(Date.parse(state.subscription.expires_at) + 30 * 86400000), purchase_kind: "renewal", status: "scheduled" };
  assert.equal(premiumExpiryReminder(state), null);
  // A future receipt that leaves a gap is not uninterrupted coverage.
  state.next_subscription.starts_at = iso(Date.parse(state.subscription.expires_at) + 1000);
  assert.ok(premiumExpiryReminder(state));
});

test("19. Dismissal is remembered per account and subscription cycle, not forever", () => {
  const first = premiumReminderDismissalKey("user-a", "cycle-1");
  assert.equal(first, premiumReminderDismissalKey("user-a", "cycle-1"));
  assert.notEqual(first, premiumReminderDismissalKey("user-a", "cycle-2"));
  assert.notEqual(first, premiumReminderDismissalKey("user-b", "cycle-1"));
  for (const path of ["components/membership/PremiumExpirationReminder.tsx", "whisper-native/components/membership/PremiumExpirationReminder.tsx"]) {
    const src = read(path);
    assert.ok(src.includes("premiumReminderDismissalKey"));
    assert.ok(src.includes("premiumExpiryReminder"));
    assert.ok(!/purchase_membership|apply_member_verification|admin_review_verification/.test(src), "reminder must not purchase or activate anything");
  }
  assert.ok(read("app/layout.tsx").includes("<PremiumExpirationReminder />"));
  assert.ok(read("whisper-native/app/_layout.tsx").includes("<PremiumExpirationReminder />"));
});

test("reminder is theme-aware and yields to existing prompts on both platforms", () => {
  const css = read("components/membership/premium-reminder.css");
  assert.match(css, /var\(--theme-text\)/);
  assert.match(css, /var\(--theme-card\)/);
  assert.match(css, /:root\[data-theme="light"\]/);
  assert.match(css, /prefers-reduced-motion/);
  const web = read("components/membership/PremiumExpirationReminder.tsx");
  assert.ok(web.includes("whenIntroSettled"));
  assert.ok(web.includes("subscribeAnnouncementPresence"));
  assert.ok(web.includes("showClose"));
  const native = read("whisper-native/components/membership/PremiumExpirationReminder.tsx");
  assert.ok(native.includes("useStyles"));
  assert.ok(native.includes("subscribePromptState"));
  assert.ok(native.includes("<Sheet"));
});

test("badge caches expire live positives and membership changes invalidate the affected user", () => {
  for (const path of ["lib/useVerifiedUsers.ts", "whisper-native/lib/verified.ts"]) {
    const src = read(path);
    assert.ok(src.includes("invalidateVerifiedUser"));
    assert.ok(src.includes("setInterval"));
    assert.match(src, /expiresAt.*<= now|expires_at.*now/s);
  }
  assert.match(read("whisper-native/components/VerifiedBadge.tsx"), /resolvedType \?\? type/);
  const sql = read("supabase/migrations/202611050001_blue_premium_verification.sql");
  assert.match(sql, /interval '7 days'/);
  assert.match(sql, /membership_subscription_id=v_sub/);
  assert.match(sql, /cannot review their own application/);
  assert.ok(sql.includes("'verification_blue_conduct','blue_badge_subscription'"));
  assert.match(sql, /revoke all on function %s from public,anon,authenticated/);
});
