import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const webPolicy = read("app/privacy/page.tsx");
const nativePolicy = read("whisper-native/lib/legal.ts");
/* The web FAQ text lives in lib/helpFaqs.ts since 2026-12-29 — the page renders
   it and the layout publishes it as FAQPage structured data, so both read the
   one array. The cross-platform contract is unchanged. */
const webHelp = read("lib/helpFaqs.ts");
const nativeHelp = read("whisper-native/app/help.tsx");
const nativeLegalScreen = read("whisper-native/app/legal.tsx");
const flat = (text) => text.replace(/&apos;/g, "'").replace(/\s+/g, " ").trim();

// Legal consent is to one policy. Verify the behavior-changing sections, not
// JSX tags around the contact email. This catches accidental web/native drift
// on geo observations, paid hints, name consent and request IP handling.
for (const title of ["Information We Collect", "Anonymous Messaging", "Cookies & Technical Data"]) {
  const web = [...webPolicy.matchAll(/<Section\s+title="([^"]+)"\s+body=\{\s*<>\s*([\s\S]*?)\s*<\/>\s*\}\s*\/>/g)]
    .find((match) => match[1] === title)?.[2];
  const native = [...nativePolicy.matchAll(/title: "([^"]+)",\s*body: `([^`]*)`/g)]
    .find((match) => match[1] === title)?.[2];
  assert.ok(web && native, `both platforms must have ${title}`);
  assert.equal(flat(web), flat(native), `${title} must match across platforms`);
}

const faqs = (source) => [...source.matchAll(/q:\s*"([^"]+)",\s*a:\s*"([^"]+)"/g)]
  .map(([, question, answer]) => [question, answer]);
assert.equal(faqs(webHelp).length, 9, "help text must include the identity question");
assert.deepEqual(faqs(webHelp), faqs(nativeHelp), "all FAQ answers must match across platforms");
const date = webPolicy.match(/Last updated: ([A-Za-z]+ \d+, \d{4})/)?.[1];
assert.ok(date && nativeLegalScreen.includes(`Last updated: ${date}`), "policy date must match in both apps");

// Both assistant deployments and every feed attribution toggle must describe
// the new privacy boundary. A paid hint never contains a city; an attributed
// post publishes a chosen @username, not the private chat display name.
for (const path of ["lib/ai/server/knowledge.ts", "supabase/functions/whispers-ai/knowledge.ts"]) {
  const knowledge = read(path);
  assert.doesNotMatch(knowledge, /city, state, country|Everyone appears under an anonymous name, so a chat doesn't expose identities/);
  /* Chat anonymity is global: the assistant copy must not describe a
     reveal-in-chat setting that no longer exists. */
  assert.doesNotMatch(knowledge, /chat-specific Hide overrides global Reveal|chat-specific Reveal overrides global Hide/);
  assert.match(knowledge, /every participant stays anonymous/i);
  assert.match(knowledge, /unlock the hint and see/i);
  assert.doesNotMatch(knowledge, /no city, GPS, exact device, sender name, username or account/i);
}
for (const path of [
  "components/feed/FeedComposer.tsx",
  "components/feed/FeedReplyComposer.tsx",
  "whisper-native/app/create-whisper.tsx",
  "whisper-native/app/whisper-detail.tsx",
  "whisper-native/screens/feed/PublicFeedScreen.tsx",
]) {
  const composer = read(path);
  assert.doesNotMatch(composer, /Show my real identity|Real details|Your display name and profile picture/i);
  assert.match(composer, /Show my public @username/, `${path} should explain public attribution`);
}
for (const path of [
  "components/profile/SendWhisperSheet.tsx",
  "whisper-native/app/create-whisper.tsx",
  "components/Features.tsx",
  "components/ClosingCTA.tsx",
  "whisper-native/components/ui/BeforeYouWhisperModal.tsx",
]) {
  assert.doesNotMatch(read(path), /never know it was you|completely anonymous|100% anonymous, always|sender identity is\s+never stored|all anonymous, all in real time, all free/i,
    `${path} must not promise that paid hints or optional chat reveal do not exist`);
}
for (const path of [
  "components/wallet/CoinMembershipPlans.tsx",
  "whisper-native/components/coins/CoinMembershipPlans.tsx",
  "whisper-native/lib/coins.ts",
]) {
  assert.doesNotMatch(read(path), /note: "who sent the whisper"|coarse metadata, not an identity/);
}
assert.match(read("whisper-native/lib/coins.ts"), /after included hints/);
assert.doesNotMatch(read("components/home/Testimonials.tsx"), /100% anonymous/);
assert.doesNotMatch(read("whisper-native/app/settings.tsx"), /keeps no history of who sent what/);
assert.doesNotMatch(read("app/chat/[conversationId]/page.tsx"), /Your identity stays hidden either way/);
console.log("Privacy policy, FAQ, assistant and attribution parity passed.");
