import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import {
  markChatProfileEntry, peekChatProfileIntent, peekChatProfilePreview as webPreview,
  queueChatProfileIntent, rememberChatProfilePreview as rememberWebPreview,
  takeChatProfileEntry, takeChatProfileIntent,
} from "../lib/chatProfileIntent.ts";
import {
  peekChatProfilePreview as nativePreview, rememberChatProfilePreview as rememberNativePreview,
} from "../whisper-native/lib/chatProfileIntent.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const web = read("components/chat/ChatProfilePage.tsx");
const webRoute = read("app/chat/[conversationId]/profile/page.tsx");
const chat = read("app/chat/[conversationId]/page.tsx");
const css = read("app/globals.css");
const native = read("whisper-native/components/chat/ChatProfilePage.tsx");
const nativeRoute = read("whisper-native/app/chat-profile.tsx");
const nativeChat = read("whisper-native/app/conversation.tsx");
const nativeStack = read("whisper-native/app/_layout.tsx");

const styles = ["aurora", "midnight", "violet", "ember", "mint", "glass"];

test("both chat headers open ordinary, full-screen routes (no profile sheets)", () => {
  assert.match(chat, /onClick=\{openChatProfile\}/);
  assert.match(chat, /router\.push\(profileRoute\)/);
  assert.match(chat, /router\.prefetch\(profileRoute\)/);
  assert.match(nativeChat, /onPress=\{openChatProfile\}/);
  assert.match(nativeChat, /router\.push\(\{ pathname: "\/chat-profile", params: \{ conversationId \} \}\)/);
  assert.match(nativeChat, /router\.prefetch\(\{ pathname: "\/chat-profile", params: \{ conversationId \} \}\)/);
  assert.match(nativeStack, /name="conversation" options=\{\{[^\n]*freezeOnBlur: true/);
  assert.match(webRoute, /<ChatProfilePage \/>/);
  assert.match(nativeRoute, /<ChatProfilePage \/>/);
  assert.match(nativeStack, /screenOptions=\{\{[\s\S]*?\.\.\.PUSH_TRANSITION/,
    "ordinary routes including chat-profile inherit the shared push transition");
  assert.doesNotMatch(nativeStack.match(/<Stack.Screen name="chat-profile"[^\n]+/)?.[0] ?? "", /presentation: "modal"/);
  assert.doesNotMatch(web, /<Modal\b|<Sheet\b|chat-profile-sheet/);
  assert.doesNotMatch(native, /<Modal\b|<Sheet\b|horizontal/);
  assert.equal(existsSync(new URL("../components/chat/ChatProfileSheet.tsx", import.meta.url)), false);
  assert.equal(existsSync(new URL("../whisper-native/components/chat/ChatProfileSheet.tsx", import.meta.url)), false);
  assert.match(css, /\.chat-profile-page\s*\{\s*min-height: calc\(100dvh/);
  assert.match(native, /<Screen padded=\{false\} edges=\{\["top", "bottom", "left", "right"\]\}>/);
  assert.match(native, /<ScrollView style=\{styles.scroll\}/);
});

test("both pages use the conversation member, anonymous identity, avatar, verification and presence", () => {
  for (const page of [web, native]) {
    assert.match(page, /row\.user_a !== userId|conversation\.user_a !== session\.user\.id/);
    assert.match(page, /row\.user_b !== userId|conversation\.user_b !== session\.user\.id/);
    assert.match(page, /Online now/);
    assert.match(page, /Not showing online/);
    assert.match(page, /VerifiedBadge/);
    assert.match(page, /presenceManager\.subscribe/);
  }
  assert.match(web, /useAnonNames\(\[displayPeerId\]\)/);
  assert.match(native, /useAnonName\(displayPeerId\)/);
  assert.match(web, /generatedAvatarUrl\(displayPeerId\)/);
  assert.match(native, /<Avatar authorId=\{displayPeerId\}/);
});

test("chat profile taps paint a safe preview before optional queries, not private names or actions", () => {
  for (const [chatSource, profileSource] of [[chat, web], [nativeChat, native]]) {
    const handler = chatSource.match(/const openChatProfile = \(\) => \{[\s\S]*?\n  \};/)?.[0];
    assert.ok(handler, "chat header must use one navigation handler");
    assert.doesNotMatch(handler, /\bawait\b|supabase\./, "tap must not wait for a network read");
    assert.match(handler, /rememberChatProfilePreview\(conversationId, (?:myId, otherUserId|userId, otherParticipant\(conversation, userId\))\)/);
    assert.match(profileSource, /loadError \? null : peerId \?\? previewPeerId/, "error hides even a previously known peer");
    assert.match(profileSource, /failure\?\.conversationId === conversationId && failure\.userId === (?:viewerId|userId)/,
      "a reused route cannot show another chat/account's error");
    assert.match(profileSource, /member\?\.conversationId === conversationId && member\.userId === (?:viewerId|userId)/,
      "a reused route cannot show another chat/account's peer or tools");
    assert.match(profileSource, /displayPeerId \? [\s\S]*?Opening chat profile|!displayPeerId \?/, "preview has its own immediate render path");
    assert.match(profileSource, /Loading chat settings…/, "secondary reads cannot hold the header");
    assert.match(profileSource, /detailsPending = loading \|\| (?:sessionLoading \|\| )?!peerId/, "stale route state cannot unlock tools");
    assert.match(profileSource, /\{detailsPending \?/, "controls must wait for this conversation's membership");
    assert.match(profileSource, /setMember\(\{ conversationId, userId(?:,|:)/, "membership still comes from the checked conversation");
    const memberAt = profileSource.indexOf("setMember({ conversationId");
    const secondaryAt = profileSource.indexOf("const [friends, blocks, pins] = await Promise.all(") >= 0
      ? profileSource.indexOf("const [friends, blocks, pins] = await Promise.all(")
      : profileSource.indexOf("const [profile, friends, blocks, pins] = await Promise.all(");
    assert.ok(memberAt >= 0 && secondaryAt > memberAt, "verified membership should paint before slow secondary data");
  }
  assert.match(web, /const nameOf = useAnonNames\(\[displayPeerId\]\)/);
  assert.match(native, /const anonymousName = useAnonName\(displayPeerId\)/);
  assert.match(native, /const previewPeerId = isFocused && userId \? peekChatProfilePreview/);
  assert.match(native, /if \(!isFocused \|\| sessionLoading\) return;/, "preloaded route must not redirect or fetch before focus");
});

test("navigation preview is ephemeral, owner/conversation scoped and cannot carry a real name", () => {
  const now = Date.now;
  try {
    Date.now = () => 100_000;
    for (const [remember, peek] of [[rememberWebPreview, webPreview], [rememberNativePreview, nativePreview]]) {
      remember("thread-1", "owner-a", "peer-b");
      assert.equal(peek("thread-1", "owner-a"), "peer-b");
      assert.equal(peek("thread-1", "owner-b"), null);
      assert.equal(peek("thread-2", "owner-a"), null);
      Date.now = () => 130_001;
      assert.equal(peek("thread-1", "owner-a"), null, "a stale preview cannot reappear");
      Date.now = () => 99_999;
      assert.equal(peek("thread-1", "owner-a"), null, "clock changes cannot prolong it");
      Date.now = () => 100_000;
      remember("", "owner-a", "peer-b");
      assert.equal(peek("thread-1", "owner-a"), null);
    }
  } finally { Date.now = now; }
  for (const path of ["lib/chatProfileIntent.ts", "whisper-native/lib/chatProfileIntent.ts"]) {
    const source = read(path);
    const previewBlock = source.slice(source.indexOf("const PREVIEW_TTL_MS"), source.indexOf("const INTENT_TTL_MS") > 0 ? source.indexOf("const INTENT_TTL_MS") : source.indexOf("const pending"));
    assert.doesNotMatch(previewBlock, /display_name|anon_name|username|email|avatar|localStorage|AsyncStorage/);
  }
});

test("vertical compact selector preserves all six server styles and a 5-coin server purchase", () => {
  const market = read("supabase/migrations/202610180004_personalization_market.sql");
  const webStyles = read("lib/bubbleStyle.ts");
  const nativeStyles = read("whisper-native/lib/bubbleStyleCore.ts");
  for (const style of styles) {
    for (const source of [webStyles, nativeStyles]) assert.match(source, new RegExp(`key: "${style}"`));
    assert.match(market, new RegExp(`'${style}'`));
    const blurb = (source) => source.match(new RegExp(`key: "${style}",\\s*label: "[^"]+",\\s*blurb: "([^"]+)"`))?.[1];
    assert.equal(blurb(webStyles), blurb(nativeStyles), `${style} must say the same thing on both platforms`);
  }
  assert.match(web, /BUBBLE_STYLES\.map/);
  assert.match(native, /BUBBLE_STYLES\.map/);
  assert.match(css, /\.chat-profile-styles\s*\{[^}]*flex-direction: column/);
  assert.match(css, /\.chat-profile-style-row\s*\{[^}]*min-height: 3\.75rem/);
  assert.match(css, /\.chat-profile-mini-bubble\s*\{[^}]*width: 3\.2rem; height: 1\.7rem/);
  assert.match(native, /styleRow: \{[^}]*minHeight: 59/);
  assert.match(native, /miniBubble: \{ width: 52, height: 27/);
  for (const page of [web, native]) {
    assert.match(page, /styleLock\.current = true/);
    assert.match(page, /result\.status !== "applied"/);
    assert.match(page, /bubbleStyleFailureMessage\(result\)/);
    assert.match(page, /if \(await (?:applyStyle|chooseStyle)\(toBuy\)\) setToBuy\(null\)/);
    assert.match(page, /styleBusy/);
  }
  assert.match(webStyles, /p_expected_price: BUBBLE_STYLE_PRICE/);
  assert.match(nativeStyles, /free: true/);
  assert.match(read("whisper-native/lib/bubbleStyle.ts"), /p_expected_price: BUBBLE_STYLE_COST/);
  assert.match(read("whisper-native/lib/coins.ts"), /BUBBLE_STYLE_COST = 5/);
  for (const source of [webStyles, read("whisper-native/lib/bubbleStyle.ts")]) {
    assert.match(source, /if \(prefsResult\.error \|\| ownedResult\.error\)/);
    assert.match(source, /receipt\?\.style !== style/);
    assert.match(source, /result\.status === "insufficient"/);
    assert.match(source, /result\.status === "price-mismatch"/);
    assert.match(source, /return safeErrorMessage\(result\.message/);
  }
});

test("search, privacy, pins, voice and public-profile navigation are real", () => {
  for (const page of [web, native]) {
    for (const label of ["View public profile", "Search messages", "Pinned messages", "Voice call", "Chat privacy"]) assert.ok(page.includes(label), label);
    assert.doesNotMatch(page, /[Vv]ideo call/);
  }
  assert.match(web, /goToThread\("search"\)/);
  assert.match(web, /goToThread\("privacy"\)/);
  assert.match(chat, /setSearchOpen\(true\)/);
  assert.match(chat, /setShowEncryptionModal\(true\)/);
  assert.match(chat, /startVoiceCall\(\)/);
  assert.match(native, /queueChatProfileIntent\(conversationId, userId, action\)/);
  assert.match(native, /pathname: "\/legal", params: \{ slug: "privacy" \}/);
  assert.match(nativeChat, /takeChatProfileIntent\(conversationId, userId\)/);
  assert.match(nativeChat, /searchHits = useMemo/);
  assert.match(nativeChat, /scrollToMessage\(activePin\.id\)/);
  assert.match(nativeChat, /if \(!isFriend \|\| locked \|\| blockState\.either\)/);
  assert.match(nativeChat, /WEBRTC_AVAILABLE/);
});

test("web return actions require a recent, one-shot tap by the same account in the same chat", () => {
  assert.match(web, /queueChatProfileIntent\(conversationId, me, tool\)/);
  assert.match(chat, /peekChatProfileIntent\(conversationId, myId\)/);
  assert.match(chat, /markChatProfileEntry\(conversationId, myId\)/);
  assert.match(web, /takeChatProfileEntry\(conversationId, me\)\) router\.back\(\)/);
  markChatProfileEntry("a", "viewer-a");
  assert.equal(takeChatProfileEntry("a", "viewer-b"), false);
  markChatProfileEntry("a", "viewer-a");
  assert.equal(takeChatProfileEntry("a", "viewer-a"), true, "the ordinary back button pops the profile");
  assert.equal(takeChatProfileEntry("a", "viewer-a"), false, "a direct link uses the chat fallback");
  assert.doesNotMatch(chat, /searchParams\.get\("tool"\)/);
  assert.equal(takeChatProfileIntent("unprompted-link", "viewer"), null);
  queueChatProfileIntent("a", "viewer-a", "call");
  assert.equal(peekChatProfileIntent("a", "viewer-a"), "call");
  assert.equal(takeChatProfileIntent("a", "viewer-b"), null, "another account cannot ring from an old tap");
  queueChatProfileIntent("a", "viewer-a", "pin");
  assert.equal(takeChatProfileIntent("b", "viewer-a"), null, "a different chat cannot consume the intent");
  queueChatProfileIntent("a", "viewer-a", "search");
  assert.equal(takeChatProfileIntent("a", "viewer-a"), "search");
  assert.equal(takeChatProfileIntent("a", "viewer-a"), null, "intent can only be handled once");
  const now = Date.now;
  try {
    Date.now = () => 1;
    queueChatProfileIntent("a", "viewer-a", "call");
    Date.now = () => 45_002;
    assert.equal(takeChatProfileIntent("a", "viewer-a"), null, "abandoned calls expire");
  } finally { Date.now = now; }
});

test("block/report actions use existing backend paths, with confirmation and busy guards", () => {
  for (const page of [web, native]) {
    for (const call of ["blockUser(peerId)", "unblockUser(peerId)", "submitUserReport("]) assert.ok(page.includes(call), call);
    assert.match(page, /blockedByMe === null/);
    assert.match(page, /blockLock\.current/);
    assert.match(page, /reportLock\.current/);
    assert.match(page, /reason/);
    assert.match(page, /Report user/);
    assert.match(page, /Block user/);
  }
  assert.match(read("lib/userReports.ts"), /\.from\("user_reports"\)\.insert/);
  assert.match(read("whisper-native/lib/reports.ts"), /\.from\("user_reports"\)\.insert/);
  assert.match(read("components/profile/ProfileOptionsSheet.tsx"), /submitUserReport\(/);
  assert.match(native, /Alert\.alert\(blockedByMe/);
  assert.match(web, /aria-label="Confirm block change"/);
});
