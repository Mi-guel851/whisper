import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const ceremony = read("../components/ConnectionCeremony.tsx");
const conversation = read("../app/conversation.tsx");
const settings = read("../app/settings.tsx");
const notifications = read("../app/(tabs)/notifications.tsx");

/* ------------------------------------------------------------------ */
/* 1. The unlock ceremony is an animation, not an Alert                */
/* ------------------------------------------------------------------ */

test("the seventh day renders the ceremony component, never an Alert", () => {
  /* The unlock used to be Alert.alert("Seven days, together!", ...) — the
     user asked for the full animation on both platforms. The web renders
     components/chat/ConnectionCeremony.tsx; native now renders its twin. */
  assert.match(conversation, /import ConnectionCeremony from "@\/components\/ConnectionCeremony";/);
  assert.match(
    conversation,
    /<ConnectionCeremony show=\{justUnlocked\} peerName=\{otherId \? name : null\} onDismiss=\{dismissCeremony\} \/>/
  );
  assert.doesNotMatch(
    conversation,
    /Alert\.alert\(\s*"Seven days, together!"/,
    "the unlock must be the ceremony, not a system dialog"
  );
});

test("the ceremony plays the web's exact beats with the web's timings", () => {
  /* Seven day-marks, 150ms base + 140ms per mark, the emblem igniting on the
     seventh, copy trailing it, and the same 4.2s auto-dismiss ceiling. */
  assert.match(ceremony, /const BASE_DELAY_MS = 150;/);
  assert.match(ceremony, /const DOT_STEP_MS = 140;/);
  assert.match(ceremony, /const EMBLEM_DELAY_MS = BASE_DELAY_MS \+ 7 \* DOT_STEP_MS;/);
  assert.match(ceremony, /const AUTO_DISMISS_MS = 4200;/);
  assert.match(ceremony, /Array\.from\(\{ length: 7 \}, \(_, index\) => \(\s*<CeremonyDot key=\{index\} index=\{index\} reduced=\{reduced\} \/>\s*\)\)/);
  assert.match(ceremony, />Seven days, together<\/Text>/);
  assert.match(ceremony, />Say it out loud<\/Text>/);
});

test("the ceremony is voice-only: a phone mark, never a camera", () => {
  assert.match(ceremony, /name="call-outline"/);
  assert.doesNotMatch(ceremony, /videocam|camera/i);
});

test("the ceremony honours reduced motion and dismisses itself", () => {
  assert.match(ceremony, /useReducedMotion\(\)/);
  assert.match(ceremony, /setTimeout\(onDismiss, AUTO_DISMISS_MS\)/);
  /* Reduced motion still shows every beat — instantly, without springs. */
  assert.match(ceremony, /if \(reduced\) \{\s*progress\.value = 1;\s*return;\s*\}/);
});

/* ------------------------------------------------------------------ */
/* 2. Usernames change on native, not only on the website              */
/* ------------------------------------------------------------------ */

test("settings offers a real username editor, not a website deflection", () => {
  /* This row used to toast "Usernames are changed on the website for
     now." — the one place the profile's public handle could not be edited. */
  assert.doesNotMatch(settings, /Usernames are changed on the website/);
  assert.match(settings, /onPress=\{openUsernameEditor\}/);
  assert.match(settings, /<Sheet\s+visible=\{usernameOpen\}/);
});

test("the username editor saves to profiles under the same rules as the web", () => {
  /* The website's EditProfileModal: [a-z0-9_.] lowercased, 24 max, at least
     3, saved to profiles.username for the signed-in user, 23505 answered in
     plain words. Native matches it field for field. */
  assert.match(settings, /setUsernameDraft\(text\.replace\(\/\[\^a-zA-Z0-9_\.\]\/g, ""\)\.toLowerCase\(\)\)/);
  assert.match(settings, /maxLength=\{24\}/);
  assert.match(settings, /if \(usernameDraft\.length < 3\) return "At least 3 characters";/);
  assert.match(settings, /\.update\(\{ username: clean \}\)\s*\.eq\("id", userId\)/);
  assert.match(settings, /error\.code === "23505" \|\| \/duplicate|unique\/i\.test\(error\.message\)/);
  assert.match(settings, /"That username is already taken\."/);
  /* The editor previews the link people will actually visit. */
  assert.match(settings, /whisperLink\(usernameDraft \|\| "username"\)/);
  /* The profile row is cached app-wide (the share card resolves the whisper
     link through it), so a save must prime the cache — or a card shared right
     after the edit still carries the old username. */
  assert.match(settings, /await primeProfileCache\(userId, \{ \.\.\.profile, username: clean \}\);/);
});

/* ------------------------------------------------------------------ */
/* 3. The share card says what it invites                              */
/* ------------------------------------------------------------------ */

test("a received whisper shares under the invitation, not the lowercase sentence", () => {
  /* The notifications screen used to override the band with
     prompt="someone whispered this to me"; the card's own default is the
     NGL-style line now, so the override is simply gone. */
  assert.doesNotMatch(notifications, /someone whispered this to me/);
  assert.doesNotMatch(notifications, /prompt=/);
});
