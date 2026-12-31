/**
 * Guards for "the phone can do what the website can" — the four native gaps
 * this change closes:
 *
 *   1. APPLYING FOR VERIFICATION. The app used to have no way to apply: the
 *      profile's verified row only appeared once a badge was live or pending,
 *      so the pitch (and the 600-coin review fee it costs) existed on the web
 *      only. The row is now always there, and the verification centre behind
 *      it posts to the same route the web client posts to.
 *   2. FULL PROFILE EDITING. The username was display-only in the native edit
 *      sheet ("changed on the website"). It is now a real field with the
 *      web's own rules, its link preview, and duplicate detection.
 *   3. THE BLOCKED PROFILE. A block was represented by the primary CTA
 *      turning into a long, fully-rounded red shape — a colour and a radius
 *      where the state should be a sentence. It is now named, with the
 *      unblock action beside it.
 *   4. THE INBOX SEAL. The friends strip pinned the verified seal to the
 *      corner of the avatar; it belongs beside the name, the way it sits
 *      beside every other name in the app.
 *
 * These read source, not pixels — they exist so the four cannot quietly rot
 * back, which is exactly how three of them got here.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

let failures = 0;
function ok(label, condition) {
  if (condition) {
    console.log("  ok  ", label);
  } else {
    failures += 1;
    console.log("  FAIL", label);
  }
}

/* ── 1. applying for verification, from the phone ───────────────────────── */
console.log("verification: applying is possible on native");

const verificationLib = read("whisper-native/lib/verification.ts");
const webVerificationLib = read("lib/verification.ts");
const adminVerifications = read("app/admin/verifications/page.tsx");
const sheet = read("whisper-native/screens/profile/VerificationSheet.tsx");
const profile = read("whisper-native/screens/profile/ProfileScreen.tsx");
const accountSheet = read("whisper-native/screens/profile/AccountOptionsSheet.tsx");

ok("the app applies through the shared membership RPC", /apply_member_verification/.test(verificationLib));
ok("the app reads the shared member verification state", /my_member_verification/.test(verificationLib));
ok(
  "the client never debits the wallet itself — the RPC owns eligibility",
  !/from\(\s*["']coins["']\s*\)\s*\.update/.test(verificationLib)
);
ok("verification is free on native", /VERIFICATION_COST = 0/.test(verificationLib));
ok("verification is free on web", /VERIFICATION_COST = 0/.test(webVerificationLib));
ok("the admin queue no longer advertises a paid review fee", !/600-coin|VERIFICATION_COST}-coin fee/.test(adminVerifications));
ok(
  "a successful apply returns an application id, never a verified flag",
  /applicationId/.test(verificationLib) && !/verified: true/.test(verificationLib)
);
ok("the native sheet hosts the shared verification center", /VerificationCenter/.test(sheet));

/* ── 2. the profile editor, including the username ──────────────────────── */
console.log("the edit sheet: the username is editable, like the web's");

const profileLib = read("whisper-native/lib/profile.ts");

ok("the field is a real input, not a read-only well", /label="USERNAME"[\s\S]{0,200}onChangeText/.test(profile));
ok("every keystroke is filtered the way the web filters it", /sanitizeUsername/.test(profile));
ok("the filter keeps letters, numbers, underscores and dots only", /\[\^a-zA-Z0-9_\.\]/.test(profileLib));
ok("the rules are 3–24, the web's own bounds", /USERNAME_MIN = 3/.test(profileLib) && /USERNAME_MAX = 24/.test(profileLib));
ok("the handle is lowercased before it is stored", /toLowerCase\(\)/.test(profileLib));
ok("a taken handle is caught before the save", /isUsernameTaken/.test(profile));
ok(
  "and after it, because the database is the authority",
  /duplicate \? "That username is already taken\."/.test(profile)
);
ok(
  "the link the handle produces is shown under the field",
  /whisperLinkLabel\(trimmedUsername \|\| profile\?\.username\)/.test(profile)
);
ok(
  "the 'change it on the website' dead end is gone",
  !/changed on the website/.test(profile)
);
ok("saving a changed handle is announced", /"Profile saved — your link updated"/.test(profile));

/* ── 3. the blocked profile says so ─────────────────────────────────────── */
console.log("a blocked profile reads as blocked");

ok("the block is named, with the account it applies to", /You blocked /.test(profile));
ok("it says what a block pauses and does not", /Whispers and calls are paused/.test(profile));
ok("the unblock is one tap from the notice", /accessibilityLabel="Unblock this account"/.test(profile));
ok("the notice is a card, not a stretched bar", /blockedBanner: \{[\s\S]{0,400}borderRadius: 14/.test(profile));
ok(
  "the blocked CTA has the geometry of a button, not a radius-999 smear",
  /ctaBlockedFill: \{[\s\S]{0,300}height: 38[\s\S]{0,300}borderRadius: 12/.test(profile)
);
ok(
  "it no longer inherits a percentage height from an un-sized parent",
  !/ctaBlockedFill: \{[\s\S]{0,300}height: "100%"/.test(profile)
);

/* ── 4. the inbox seal sits beside the name ─────────────────────────────── */
console.log("the verified seal, placed like the rest of the app");

const inbox = read("whisper-native/screens/InboxScreen.tsx");

ok("the strip no longer pins the seal to the avatar", !/friendVerifiedBadge/.test(inbox));
ok("the seal is rendered in the name row", /friendNameRow[\s\S]{0,400}VerifiedBadge size=\{12\}/.test(inbox));
ok(
  "the chat rows keep the seal beside the name too",
  /rowNameWrap[\s\S]{0,400}VerifiedBadge size=\{16\}/.test(inbox)
);

if (failures > 0) {
  console.log(`\n${failures} GUARD(S) FAILED`);
  process.exit(1);
}
console.log("\nNATIVE VERIFICATION + PROFILE GUARDS PASSED");
