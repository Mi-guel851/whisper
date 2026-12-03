/**
 * THE SIGN-IN PROMPT — what a signed-out tap answers.
 *
 * Native guest actions reuse a centred popup that now matches the web feed's
 * branded signup gate: action-specific heading, one gradient join action,
 * Google through the signup route, a login link and an outside tap to leave.
 * The profile options row still goes straight to login. None of these surfaces
 * perform authentication inside the popup.
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

const [prompt, chip, hero, link, details, rail, people, home, cell, profile, webSheet] = await Promise.all([
  read("whisper-native/components/SignInPrompt.tsx"),
  read("whisper-native/components/home/StreakChip.tsx"),
  read("whisper-native/components/home/AnonymousLinkHero.tsx"),
  read("whisper-native/components/home/PublicFeedComposeBar.tsx"),
  read("whisper-native/components/home/AppHomeDetails.tsx"),
  read("whisper-native/components/home/AppHomeRail.tsx"),
  read("whisper-native/components/home/HomePeopleRail.tsx"),
  read("whisper-native/app/(tabs)/feed.tsx"),
  /* The home card's gated actions (like/repost/photo/vote) live in the
     memoized cell's stable-handler hook since the 2026-10-28 performance
     pass — the copy moved with the wiring, and so did the pin. */
  read("whisper-native/components/home/HomePostCell.tsx"),
  read("whisper-native/screens/profile/ProfileScreen.tsx"),
  read("components/profile/ProfileOptionsSheet.tsx"),
]);

let passed = 0;
function ok(name, check) {
  assert.ok(check, name);
  passed += 1;
  console.log(`  ok   ${name}`);
}

console.log("the native prompt matches the web feed's guest gate");

ok(
  "it is a centred, scrollable sheet with an action-specific title",
  /<Sheet visible=\{visible\} onClose=\{onClose\} title=\{title\}/.test(prompt) &&
    /detail\.startsWith\("To "\) \? `Sign up to \${detail\.slice\(3\)}`/.test(prompt)
);
ok(
  "it explains why the account is needed inside a compact privacy note",
  /Your posts, replies and saved whispers stay with your account/.test(prompt) &&
    /styles\.intro/.test(prompt)
);
ok(
  "the primary and Google actions use the existing signup route, not a second auth flow",
  /<GradientButton label="Create a free account"/.test(prompt) &&
    /<GoogleMark size=\{20\}/.test(prompt) &&
    /go\(ROUTES\.SIGNUP\)/.test(prompt) &&
    /SIGNUP: '\/\(auth\)\/signup'/.test(await read("whisper-native/constants/routes.ts"))
);
ok(
  "login and dismissal remain possible",
  /go\(ROUTES\.LOGIN\)/.test(prompt) &&
    /onClose=\{onClose\}/.test(prompt) &&
    /LOGIN: '\/\(auth\)\/login'/.test(await read("whisper-native/constants/routes.ts"))
);
ok(
  "the web profile sheet still has its sign-in row",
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
  ["Share link", hero, "To share your whisper link"],
  ["Copy", hero, "To copy your whisper link"],
  ["QR code", hero, "To show your QR code"],
  ["Compose a whisper", link, "To share a thought"],
  ["Like a preview whisper", cell, "To like this whisper"],
  ["Repost a preview whisper", cell, "To repost this whisper"],
  ["Open a photo whisper", cell, "To open this photo whisper"],
  ["Vote in a poll", cell, "To vote in this poll"],
  ["Activity & recent whispers", details, "To see your recent whispers"],
  ["the daily prompt share", details, "To share a prompt"],
  ["Explore Premium", rail, "To see Whisper Premium"],
  ["Add friend", people, "To add friends"],
]) {
  ok(`${name} asks for an account with “${detail}”`, source.includes(`"${detail}"`));
}
for (const [name, source] of [["check-in", chip], ["hero", hero], ["compose bar", link], ["disclosures", details], ["rail", rail], ["people rail", people]]) {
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
  /\{streak \? \(\s*<Sheet visible=\{open && !callBusy\}/.test(chip) &&
    /<StreakRewardSheet[\s\S]*?cycleLength=\{streak\.cycleLength\}[\s\S]*?\) : null\}/.test(chip)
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
