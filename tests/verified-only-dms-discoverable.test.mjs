/**
 * "ONLY VERIFIED ACCOUNTS CAN MESSAGE ME" MUST BE FINDABLE.
 *
 * The switch is a badge privilege: a verified account may close its inbox to
 * unverified senders, the database enforces it (`202611180003_verified_only_dms.sql`,
 * SQLSTATE WH205), and neither client may pretend otherwise.
 *
 * What both clients got wrong was *hiding the row entirely* for an unverified
 * account. The 2026-11-18 report is the consequence: a person who had read
 * about the setting opened Settings on the phone, could not find it anywhere,
 * and had no way to learn that a badge was the thing standing in the way.
 *
 * The rule this file pins:
 *
 *   unknown answer   → nothing (never flash "you are unverified" at someone
 *                      whose badge answer is still in flight)
 *   verified         → the switch, exactly as before
 *   unverified       → the same row, locked, saying why — and a way to the
 *                      verification centre
 *
 * The privilege is unchanged. Only its discoverability changed.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

const shared = read("shared/verifiedDms.ts");
const webRow = read("components/VerifiedOnlyDMsSettingRow.tsx");
const nativeSettings = read("whisper-native/app/settings.tsx");
const nativeVerified = read("whisper-native/lib/verified.ts");

/* ── the shared contract ─────────────────────────────────────────────── */

assert.match(shared, /export const VERIFIED_ONLY_DMS_COPY = \{/);
assert.match(
  shared,
  /lockedDetail: "Verified accounts can turn this on\. Get a badge from the verification centre\."/,
  "the locked copy both screens show still names the badge as the blocker"
);
assert.match(shared, /verifyCta: "Get verified"/, "the locked row has one affordance, and both clients read it from here");
assert.match(
  shared,
  /export function canEnableVerifiedOnlyDms\(verified: boolean \| null \| undefined\): boolean \{\s*return verified === true;/,
  "only a live badge can enable the switch — null and false both stay locked"
);

/* ── the website ─────────────────────────────────────────────────────── */

assert.match(webRow, /const locked = !canEnableVerifiedOnlyDms\(verified\);/);
assert.match(webRow, /if \(!loaded\) return null;/);
assert.doesNotMatch(
  webRow,
  /if \(!loaded \|\| !canEnableVerifiedOnlyDms\(verified\)\) return null;/,
  "the row must not disappear for an unverified account"
);
assert.match(webRow, /locked \? VERIFIED_ONLY_DMS_COPY\.lockedDetail : VERIFIED_ONLY_DMS_COPY\.detail/);
assert.match(webRow, /href="\/verification"/, "the locked row opens the verification centre");
assert.match(webRow, /\{VERIFIED_ONLY_DMS_COPY\.verifyCta\}/);
/* The switch is still the verified account's — and only theirs. */
assert.match(webRow, /role="switch"/);
assert.match(webRow, /aria-checked=\{enabled\}/);
assert.match(webRow, /if \(!loaded \|\| saving \|\| !canEnableVerifiedOnlyDms\(verified\)\) return;/);

/* ── the app ─────────────────────────────────────────────────────────── */

assert.match(
  nativeVerified,
  /export function useVerifiedState\(userId: string \| null \| undefined\): boolean \| null/,
  "native keeps 'not asked yet' distinct from 'not verified'"
);
assert.match(nativeVerified, /useState<boolean \| null>\(\(\) => verifiedFor\(userId\)\)/);

assert.match(nativeSettings, /const verifiedState = useVerifiedState\(userId\);/);
assert.match(nativeSettings, /const verified = verifiedState === true;/);
assert.match(nativeSettings, /\{verified \? \(/, "verified accounts keep the switch");
assert.match(nativeSettings, /: verifiedState === false \? \(/, "unverified accounts get the locked row");
assert.match(nativeSettings, /<LockedSettingRow/);
assert.match(nativeSettings, /detail=\{VERIFIED_ONLY_DMS_COPY\.lockedDetail\}/);
assert.match(nativeSettings, /cta=\{VERIFIED_ONLY_DMS_COPY\.verifyCta\}/);
assert.match(nativeSettings, /router\.push\("\/verification"\)/, "the locked row opens the verification centre");
/* And the switch itself still refuses without a badge. */
assert.match(
  nativeSettings,
  /if \(!userId \|\| savingVerifiedOnly \|\| !canEnableVerifiedOnlyDms\(verified\)\) return;/
);

/* The row lives in the same section on both platforms: the one that carries the
   other privacy-flavoured switches, not a debug screen. */
const chats = nativeSettings.slice(nativeSettings.indexOf('<Section title="Chats">'));
assert.ok(
  chats.indexOf("LockedSettingRow") < chats.indexOf("</Section>"),
  "the locked row stays inside the Chats section it replaces"
);

console.log("verified-only-dms-discoverable: ok");
