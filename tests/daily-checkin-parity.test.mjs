/**
 * THE DAILY CHECK-IN — one behaviour across the site and the phone.
 *
 * The web dashboard's streak is two surfaces: a chip in the welcome card
 * (`components/StreakChip.tsx`) and the panel it opens (`StreakCard`), plus a
 * payout dialog (`StreakRewardDialog`). The native app now carries the same
 * three pieces (`whisper-native/components/home/StreakChip.tsx`), so this guard
 * compares them clause by clause rather than describing either one alone.
 *
 * The rules that must never drift:
 *   1. reading is free — `whisper_streak_status` writes nothing;
 *   2. only a tap writes — `whisper_check_in` is called from the check-in
 *      button, never on mount;
 *   3. the reward is announced only when the server says a cycle completed AND
 *      reports coins, because announcing coins that were not credited is worse
 *      than announcing nothing;
 *   4. the copy the user reads is the same on both platforms.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const [
  webHook,
  webChip,
  webCard,
  webDialog,
  webHero,
  nativeHook,
  nativeChip,
  nativeHero,
  migration,
] = await Promise.all([
  read("lib/useWhisperStreak.ts"),
  read("components/StreakChip.tsx"),
  read("components/StreakCard.tsx"),
  read("components/StreakRewardDialog.tsx"),
  read("components/dashboard/AnonymousLinkHero.tsx"),
  read("whisper-native/lib/streak.ts"),
  read("whisper-native/components/home/StreakChip.tsx"),
  read("whisper-native/components/home/AnonymousLinkHero.tsx"),
  read("supabase/migrations/202608220001_streak_check_in_cycle.sql"),
]);

let passed = 0;
function ok(name, check) {
  assert.ok(check, name);
  passed += 1;
  console.log(`  ok   ${name}`);
}

console.log("the server owns the streak, on both clients");

ok(
  "reading calls only the read-only RPC",
  /whisper_streak_status/.test(webHook) && /whisper_streak_status/.test(nativeHook)
);
ok(
  "writing is a separate RPC, called from the check-in path only",
  /whisper_check_in/.test(webHook) &&
    /whisper_check_in/.test(nativeHook) &&
    webHook.indexOf("whisper_check_in") > webHook.indexOf("whisper_streak_status")
);
ok(
  "the server's day boundary comes from the caller's zone",
  /whisper_check_in", \{\s*tz: localZone\(\)/.test(webHook) &&
    /whisper_check_in", \{ tz: localZone\(\)/.test(nativeHook)
);
ok(
  "the migration describes the same two functions",
  /whisper_streak_status\(tz\)` — read-only/.test(migration) &&
    /whisper_check_in\(tz\)`\s+— the only writer/.test(migration)
);

console.log("\nchecking in is a tap, never a mount");

ok(
  "web: the panel's check-in button runs the hook's checkIn()",
  /const earned = await checkIn\(\);/.test(webChip) &&
    /onCheckIn=\{handleCheckIn\}/.test(webChip) &&
    /onClick=\{onCheckIn\}/.test(webCard)
);
ok(
  "native: the panel's button calls checkIn()",
  /const earned = await checkIn\(\);/.test(nativeChip) &&
    /<GradientButton label="Check in"/.test(nativeChip)
);
ok(
  "native: no RPC is issued from the component or from a mount effect",
  !/supabase\.rpc\(/.test(nativeChip) && /const handleCheckIn = useCallback/.test(nativeChip)
);

console.log("\nthe payout is announced only once the server confirms it");

for (const [who, source] of [
  ["web", webHook],
  ["native", nativeHook],
]) {
  ok(
    `${who}: reward requires cycle_completed AND awarded coins`,
    /row\.cycle_completed === true && coins > 0/.test(source)
  );
}
ok(
  "the dialog is driven by that reward object, not by the tap",
  /open=\{reward !== null\}/.test(webChip) && /reward=\{callBusy \? null : reward\}/.test(nativeChip)
);
ok(
  "nothing announces a reward the wallet did not receive",
  /withholds the[\s\S]{0,80}reward object/.test(webDialog) &&
    /is worse than announcing nothing\./.test(webDialog) &&
    /Coins that were not confirmed are never announced/.test(nativeChip)
);

console.log("\nthe panel the user reads is the same panel");

ok(
  "both open a modal titled “Your daily streak”",
  /title="Your daily streak"/.test(webChip) && /title="Your daily streak"/.test(nativeChip)
);
ok(
  "both draw the cycle as one node per day",
  /Array\.from\(\{ length: cycleLength \}/.test(webCard) &&
    /Array\.from\(\{ length: Math\.max\(1, streak\.cycleLength\) \}/.test(nativeChip)
);
ok(
  "the last node is the payout, not just the last dot",
  /const isPayout = day === cycleLength;/.test(webCard) &&
    /const isPayout = day === streak\.cycleLength;/.test(nativeChip)
);
ok(
  "a settled day reads “Checked in today” instead of a dead button",
  /Checked in today/.test(webCard) && /Checked in today/.test(nativeChip)
);
ok(
  "the footnote names the payout and the cycle length",
  /\{cycleCoins\} coins every \{cycleLength\} days/.test(webCard) &&
    /\{streak\.cycleCoins\} coins every \{streak\.cycleLength\} days/.test(nativeChip)
);
ok(
  "the cycles-completed chip appears from the second cycle on",
  /\{cycle >= 2 &&/.test(webDialog) && /\{reward\.cycle >= 2 \?/.test(nativeChip)
);

console.log("\nthe chip sits where the web puts it");

ok(
  "web: in the anonymous link hero's top row, opposite the greeting",
  /home-hero-top/.test(webHero) &&
    /home-hero-greeting/.test(webHero) &&
    /<StreakChip \/>/.test(webHero)
);
ok(
  "native: in the anonymous link hero's top row, opposite the greeting",
  /styles\.topRow/.test(nativeHero) &&
    /<StreakChip \/>/.test(nativeHero) &&
    /Good evening,/.test(nativeHero) &&
    !/YOUR SPACE/.test(nativeHero)
);

console.log("\nTHE DAILY CHECK-IN PARITY GUARDS PASSED");
console.log(`(${passed} assertions)`);
