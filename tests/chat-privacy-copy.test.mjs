import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * One privacy story, everywhere.
 *
 * The chat used to tell two different stories: the web sheet said the
 * conversation was end-to-end encrypted and that "not even Whisper" could read
 * it, while the phone sheet said the opposite — that the chat "does not
 * currently provide end-to-end encryption". Both were wrong in opposite ways.
 * Chats are stored on Whisper's servers under access control, encrypted in
 * transit and at rest.
 *
 * This guard pins the positive, truthful sentence on every shipped surface and
 * fails if a disclaimer or an over-claim comes back. Comments are stripped so
 * history notes can still explain what changed.
 */

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const stripComments = (source) =>
  source
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
const flat = (source) => stripComments(source).replace(/&apos;/g, "'").replace(/\s+/g, " ");

const BODY =
  "Messages are stored securely on Whisper's servers and on this device, protected in transit and at rest.";

// Bars: a calm title and the tap affordance, nothing that promises cryptography.
for (const [label, path] of Object.entries({
  "web chat bar": "components/chat/ChatPrivacyNotice.tsx",
  "native chat bar": "whisper-native/components/chat/ChatPrivacyNotice.tsx",
})) {
  const copy = flat(read(path));
  assert.match(copy, /Private conversation/, `${label} must keep the calm, positive title`);
  assert.match(copy, /Tap to learn more/, `${label} must stay tappable and self-explanatory`);
  assert.doesNotMatch(copy, /does not currently provide/, `${label} must not disclaim encryption`);
  assert.doesNotMatch(copy, /Not even Whisper/, `${label} must not claim Whisper is locked out`);
}

// Cards: the one shared sentence, identical on web and native. `Private
// conversation` is the title; `end-to-end` and `encrypted` may not appear at
// all, in either direction.
for (const [label, path] of Object.entries({
  "web chat card": "components/chat/ChatPrivacyModal.tsx",
  "native chat card": "whisper-native/components/chat/ChatPrivacyNotice.tsx",
})) {
  const copy = flat(read(path));
  assert.match(copy, /Private conversation/, `${label} must keep the calm, positive title`);
  assert.ok(copy.includes(BODY), `${label} must carry the shared secure-storage sentence`);
  assert.doesNotMatch(copy, /end-to-end/i, `${label} must not mention end-to-end encryption`);
  assert.doesNotMatch(copy, /encrypted/i, `${label} must not claim chat encryption it cannot prove`);
  assert.doesNotMatch(copy, /Not even Whisper/, `${label} must not claim Whisper is locked out`);
}

// The chat screen routes viewers to the card and carries no copy of its own.
const screen = flat(read("app/chat/[conversationId]/page.tsx"));
assert.match(screen, /<ChatPrivacyModal/, "the web chat must open the privacy card");
assert.match(screen, /<ChatPrivacyNotice/, "the web chat must keep the privacy bar");
assert.doesNotMatch(screen, /End-to-end encrypted/, "the chat screen must not claim E2EE");

// The policy is one legal document rendered twice, so the security paragraph is
// asserted on both platforms and must stay readable as the same statement.
for (const path of ["app/privacy/page.tsx", "whisper-native/lib/legal.ts"]) {
  const policy = flat(read(path));
  assert.match(policy, /stored securely on Whisper's servers/, `${path} must state where chats live`);
  assert.match(policy, /encryption in transit and at rest/, `${path} must keep the transport/storage claim`);
  assert.doesNotMatch(policy, /does not currently provide/, `${path} must not disclaim E2EE`);
  assert.doesNotMatch(policy, /not end-to-end/i, `${path} must not disclaim E2EE`);
}

// Help text is shared word for word between the website and the app, so the
// security answer is compared as one string rather than per platform.
/* The website's FAQ text lives in lib/helpFaqs.ts (2026-12-29) so the help page
   and its FAQPage structured data cannot disagree; the cross-platform contract
   this block checks is unchanged. */
const webFaq = flat(read("lib/helpFaqs.ts"));
const nativeFaq = flat(read("whisper-native/app/help.tsx"));
const secure = (copy) => copy.match(/Yes\. Messages are stored securely on Whisper's servers[^"]+/)?.[0];
assert.ok(secure(webFaq), "web help must say where messages are stored");
assert.equal(secure(webFaq), secure(nativeFaq), "help answers must match across platforms");
assert.match(webFaq, /Is my data secure\?/, "the website must keep the security FAQ");

// The 24-hour deletion default is a privacy promise, so it is stated in the
// same words in both chat cards and in both legal retention paragraphs.
assert.match(
  flat(read("shared/chatExpiry.ts")),
  /permanently deleted after 24 hours for both people/,
  "the shared privacy note must state the 24-hour default"
);
for (const [label, path] of Object.entries({
  "web chat card": "components/chat/ChatPrivacyModal.tsx",
  "native chat card": "whisper-native/components/chat/ChatPrivacyNotice.tsx",
})) {
  assert.match(
    flat(read(path)),
    /CHAT_EXPIRY_COPY\.privacyNote/,
    `${label} must show the shared 24-hour privacy note`
  );
}
for (const path of ["app/privacy/page.tsx", "whisper-native/lib/legal.ts"]) {
  assert.match(
    flat(read(path)),
    /permanently deleted 24 hours after\s+they are sent for both people|permanently deleted 24 hours after they are sent for both people/,
    `${path} must describe 24-hour chat deletion in Data Retention`
  );
}
