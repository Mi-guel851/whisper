import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

/**
 * THE SETTINGS SCREEN SAYS WHAT IT DOES, AND NOT MUCH ELSE.
 *
 * The reported problem was explanatory subtitles and helper sentences repeating
 * the heading. The rule this suite protects: a heading states the section, a
 * label states the control, and a description exists only when it adds a real
 * fact — a privacy choice, a platform behavior, a consequence.
 *
 * Necessary information is pinned too, so a future copy cleanup cannot remove
 * the Android lock-screen fact, the privacy footer or the validation hint.
 */

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const settings = read("../app/settings.tsx");
const profile = read("../screens/profile/ProfileScreen.tsx");

test("sections are headings only — no subtitle repeats the title", () => {
  assert.doesNotMatch(settings, /subtitle="What reaches your phone"/);
  assert.doesNotMatch(settings, /subtitle="What a message notification shows on your lock screen"/);
  assert.doesNotMatch(settings, /subtitle="Conversations space and chat bubbles"/);
  assert.doesNotMatch(settings, /subtitle="Android controls full-screen and battery access"/);
  assert.doesNotMatch(settings, /<Section title="[^"]+" subtitle=/);
});

test("the sections and controls are unchanged", () => {
  for (const title of [
    "Appearance",
    "Storage and Data",
    "Notifications",
    "Message previews",
    "Conversation notifications",
    "Public identity",
    "Discoverability",
    "Feel",
    "Account",
    "About",
  ]) {
    assert.ok(settings.includes(`<Section title="${title}"`), `${title} remains`);
  }
  /* `Resync notifications` is deliberately absent: the row was removed from
     Settings (the notification-health chip on the sounds screen does that job
     in place, `components/PushDeliveryStatus.tsx`), and pinning a label that no
     longer exists turned this file red without protecting anything. */
  /* Notifications is ONE master switch now (shared/notificationMaster.ts):
     the category rows are gone, the shared label/detail render instead. */
  assert.match(settings, /label=\{NOTIFICATION_MASTER_COPY\.label\}/);
  assert.match(settings, /detail=\{NOTIFICATION_MASTER_COPY\.detail\}/);
  for (const gone of ["New feed posts", "Replies", "Friend requests", "Coin transfers", "Calls"]) {
    assert.ok(!settings.includes(`label: "${gone}"`), `${gone} category row removed`);
  }
  for (const label of [
    "Notification sounds",
    "Open Android notification settings",
    "Appear in Find a Match",
    "Haptics",

    "Activity log",
    "Blocked accounts",
    "Your whisper link",

    "Privacy policy",
    "Terms of service",
    "Community guidelines",
    "Sign out of this device",
    "Discover Whisper",
    "Open the website",
  ]) {
    assert.ok(
      settings.includes(`label="${label}"`) || settings.includes(`label: "${label}"`),
      `${label} remains`
    );
  }
  /* Behaviour is untouched: the same persistence calls. */
  assert.match(settings, /saveNotificationPref\(userId, key, value\)/);
  assert.match(settings, /saveAllNotificationPrefs\(userId, next, previous\)/,
    "the master switch persists every preference at once");
  assert.match(settings, /syncDeviceMessagePreview\(mode\)/);
  assert.match(settings, /setBubblesEnabled\(value\)/);
  assert.doesNotMatch(settings, /openUsernameEditor|usernameOpen/);
  assert.match(profile, /saveProfile\(viewerId/);
  assert.match(settings, /signOut\(\)/);
});

test("descriptions that only repeated a label are gone", () => {
  for (const gone of [
    "A small tap when something happens",
    "The master switch — off means nothing is delivered",
    "When somebody posts to the public feed",
    "When somebody asks to be friends",
    "When coins arrive in your wallet",
    "Incoming and missed calls",
    "Activity and engagement overview",
    "Recent sign-ins on this device",
    "The rules of the road",
    "What keeps Whisper kind",
    "Games, friends and more",
    "Whispers from across Whisper",
    "Re-register this device for push",
    "Choose a sound for messages, calls, friend requests and public activity",
  ]) {
    assert.ok(!settings.includes(gone), `${JSON.stringify(gone)} was removed`);
  }
});

test("material facts and warnings survive the cleanup", () => {
  /* One sentence, both facts, because they are why the setting exists:
     Android owns the lock-screen rendering, and only one mode puts words
     there. Shortened, never dropped — see the copy pass in
     docs/UX-COPY-2026-10-21.md. */
  assert.match(
    settings,
    /Android decides how notifications look on the lock screen; only Full preview shows message text there\./
  );
  /* The Android battery fact travelled with the prompt that needs it: the
     background-presence card is where a user is asked to change it. */
  assert.match(
    read("../components/BackgroundPresencePrompt.tsx"),
    /review Whisper's battery settings and allow unrestricted background use\./
  );
  assert.match(settings, /By country only — never your location/);
  assert.match(settings, /Anonymous whispers do not attach your account\. Recipients never see who sent them\./);
  assert.doesNotMatch(settings, /Paid hints may include coarse estimates/);
  /* The bubble caveat moved into the row's own detail, which is the one place
     that explains what the switch does. It must still be stated. */
  const policyCopy = read("../lib/notificationPolicyCore.ts");
  assert.match(policyCopy, /Bubbles must be allowed for Whisper in Android settings\./);
  /* The username editor keeps its validation hint, which is not obvious. */
  assert.match(profile, /validateUsername\(trimmedUsername\)/);
});

test("removed descriptions did not remove accessibility or feedback", () => {
  assert.match(settings, /accessibilityLabel="Go back"/);
  assert.match(settings, /accessibilityLabel="Search settings"/);
  assert.match(profile, /error=\{usernameFieldError\}/);
  assert.match(profile, /showToast\("That username is already taken\."/);
  assert.match(settings, /Couldn't save that setting\. Try again\./);
  /* The optional description is rendered only when it exists, and the row's
     accessible text remains the label. */
  assert.match(settings, /\{detail \? <Text style=\{styles\.settingDetail\}>\{detail\}<\/Text> : null\}/);
});
