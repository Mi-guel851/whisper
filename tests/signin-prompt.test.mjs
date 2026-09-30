/**
 * THE SIGN-IN PROMPT — what a signed-out tap answers.
 *
 * The web's only click-to-sign-in surface is a sheet row in
 * `components/profile/ProfileOptionsSheet.tsx`:
 *
 *     <SheetRow icon={UserPlus} label="Sign in"
 *               detail="To add, report or block this user"
 *               onClick={() => { onClose(); router.push("/login"); }} />
 *
 * Everywhere else the site redirects a session-less visitor. The native app can
 * sit signed out on a tab (inactivity sign-out, expired session, deep link)
 * where a redirect never happens, so the same row is promoted to a centred
 * pop-up and hung off the controls that genuinely need an account:
 *
 *     `useSignInGate()` → `gate("To keep your daily streak", () => …)`
 *
 * These assertions keep the prompt, its wording and every call site honest.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const [prompt, chip, hero, link, details, rail, home, profile, webSheet] = await Promise.all([
  read("whisper-native/components/SignInPrompt.tsx"),
  read("whisper-native/components/home/StreakChip.tsx"),
  read("whisper-native/components/home/HomeHero.tsx"),
  read("whisper-native/components/home/WhisperLinkCard.tsx"),
  read("whisper-native/components/home/AppHomeDetails.tsx"),
  read("whisper-native/components/home/AppHomeRail.tsx"),
  read("whisper-native/app/(tabs)/feed.tsx"),
  read("whisper-native/screens/profile/ProfileScreen.tsx"),
  read("components/profile/ProfileOptionsSheet.tsx"),
]);

let passed = 0;
function ok(name, check) {
  assert.ok(check, name);
  passed += 1;
  console.log(`  ok   ${name}`);
}

console.log("the prompt is the web's sign-in row, as a pop-up");

ok(
  "it is a centred sheet titled “Sign in”",
  /<Sheet visible=\{visible\} onClose=\{onClose\} title="Sign in" variant="center">/.test(prompt)
);
ok(
  "it carries the web's own labels",
  /<Text style=\{styles\.label\}>Sign in<\/Text>/.test(prompt) &&
    /\{detail\}/.test(prompt)
);
ok(
  "the primary action routes to the login screen",
  /router\.push\(ROUTES\.LOGIN\)/.test(prompt) && /LOGIN: '\/\(auth\)\/login'/.test(await read("whisper-native/constants/routes.ts"))
);
ok(
  "there is a way out that is not sign-in",
  /Not now/.test(prompt) && /onPress=\{onClose\}/.test(prompt)
);
ok(
  "the web still has the row this is cut from",
  /label="Sign in"/.test(webSheet) && /detail="To add, report or block this user"/.test(webSheet)
);

console.log("\nthe gate decides, the call sites do not");

ok(
  "signed in, the gate runs the action unchanged",
  /if \(userId\) \{\s*action\(\);\s*return;\s*\}/.test(prompt)
);
ok(
  "signed out, it opens the prompt instead of acting",
  /vibrate\("tap"\);\s*setDetail\(detail\);/.test(prompt)
);
ok(
  "the gate owns its own visibility state",
  /const \[detail, setDetail\] = useState<string \| null>\(null\)/.test(prompt) &&
    /const prompt = <SignInPrompt visible=\{detail !== null\}/.test(prompt)
);

console.log("\nevery gated control on the dashboard home is wired");

for (const [name, source, detail] of [
  ["the daily check-in", chip, "To keep your daily streak"],
  ["Open whispers", hero, "To open your whispers"],
  ["Share my link", hero, "To share your whisper link"],
  ["Copy", link, "To share your whisper link"],
  ["Share", link, "To share your whisper link"],
  ["Your activity", home, "To see your activity"],
  ["Like a preview whisper", home, "To like this whisper"],
  ["Find a match", rail, "To find a match"],
  ["Activity & recent whispers", details, "To see your recent whispers"],
  ["the daily prompt share", details, "To share a prompt"],
  ["Explore Premium", rail, "To see Whisper Premium"],
  ["Add friend", rail, "To add friends"],
]) {
  ok(`${name} asks for an account with “${detail}”`, source.includes(`"${detail}"`));
}
for (const [name, source] of [["check-in", chip], ["hero", hero], ["link card", link], ["disclosures", details], ["rail", rail]]) {
  ok(`${name} renders the prompt it opened`, /\{prompt\}/.test(source));
}

console.log("\nthe retired /app home blocks are gone, not merely unrouted");

ok(
  "the coin strip, the LIVE teaser and the Explore cards left the home",
  !/AppHomeCoins|AppHomeLiveCard|AppHomeExplore/.test(home) && !/AppHomeCoins|AppHomeLiveCard|AppHomeExplore/.test(await read("whisper-native/components/home/index.ts"))
);

console.log("\nthe check-in stays visible while signed out");

ok(
  "a signed-in chip with no streak still draws nothing (web parity)",
  /if \(!streak && signedIn\) return null;/.test(chip)
);
ok(
  "a signed-out chip keeps the flame and the call to check in",
  /\{streak \? <Text style=\{styles\.chipDay\}>/.test(chip) &&
    /\{pending \? "Check in" : "Day streak"\}/.test(chip)
);
ok(
  "the streak panel and the payout sheet need a real streak",
  /\{streak \? \(\s*<Sheet visible=\{open\}/.test(chip) &&
    /<StreakRewardSheet[\s\S]*?\) : null\}/.test(chip)
);

console.log("\nthe profile sheet mirrors the web exactly");

ok(
  "a session-less reader gets the Sign in row",
  /!viewerId \? \(/.test(profile) && /detail="To add, report or block this user"/.test(profile)
);
ok(
  "…and not the action set",
  /\{viewerId \? \(/.test(profile)
);
ok(
  "the row closes the sheet and goes to login",
  /setOptionsSheet\(false\);\s*router\.push\(ROUTES\.LOGIN\);/.test(profile)
);

console.log("\nTHE SIGN-IN PROMPT GUARDS PASSED");
console.log(`(${passed} assertions)`);
