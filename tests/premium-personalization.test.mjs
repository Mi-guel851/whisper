/**
 * Premium personalization (202610180004) and the 7-day call gate
 * (202610180002) — the WEB half, as static source guards.
 *
 * The wiring is what silently breaks, so the wiring is what is pinned:
 *
 *   - the bubble-style market: one catalogue shared by the server, the web
 *     picker and the native app; the price sent is the price shown; owned
 *     styles restore free; incoming bubbles are never themed;
 *   - the 7-day gate: the eligibility hook, the banner, the locked button
 *     that explains itself, and the ceremony for the live unlock;
 *   - VOICE ONLY, globally: no video-call surface anywhere. The engine never
 *     sends a media type and no second call button exists.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const lib = read("../lib/bubbleStyle.ts");
const gate = read("../lib/calls/callGate.ts");
const banner = read("../components/chat/CallGateBanner.tsx");
const ceremony = read("../components/chat/ConnectionCeremony.tsx");
const chat = read("../app/chat/[conversationId]/page.tsx");
const picker = read("../components/wallet/BubbleStylePicker.tsx");
const premium = read("../app/coins/page.tsx");
const css = read("../app/globals.css");
const engine = read("../lib/calls/callSession.ts");
const market = read("../supabase/migrations/202610180004_personalization_market.sql");

/* ------------------------------------------------------------------ */
/* The bubble-style market                                             */
/* ------------------------------------------------------------------ */

test("the catalogue is the server's own list, in the same order", () => {
  assert.match(market, /array\['aurora', 'midnight', 'violet', 'ember', 'mint', 'glass'\]/);
  const keys = [...lib.matchAll(/key: "(aurora|midnight|violet|ember|mint|glass)",/g)].map((m) => m[1]);
  assert.deepEqual(keys, ["aurora", "midnight", "violet", "ember", "mint", "glass"]);
});

test("the price sent is the price shown, and the server can refuse a mismatch", () => {
  assert.match(lib, /BUBBLE_STYLE_PRICE = 5/);
  assert.match(lib, /p_expected_price: BUBBLE_STYLE_PRICE/);
  assert.match(lib, /price-mismatch/);
  assert.match(market, /WH201/);
  /* The picker labels with the same constant, never a literal. */
  assert.match(picker, /BUBBLE_STYLE_PRICE/);
  assert.doesNotMatch(picker, /5 coins(?!\})/, "no hard-coded price sentences");
});

test("owned styles restore free; the default is free for everyone", () => {
  assert.match(lib, /owned: Set<BubbleStyleKey>/);
  assert.match(market, /and v_style <> 'aurora' -- the default is free/);
  assert.match(picker, /restoring an owned style is free/i);
  /* Nothing marks a style bought before the server agrees. */
  assert.match(picker, /Nothing is applied locally|result.status === "applied"/);
});

test("the purchased style paints only the sender's own bubbles, via one attribute", () => {
  assert.match(chat, /data-bubble-style=\{bubbleState\?\.current \?\? "aurora"\}/);
  for (const style of ["midnight", "violet", "ember", "mint", "glass"]) {
    assert.match(css, new RegExp(`\\[data-bubble-style="${style}"\\]`), `${style} has no theme`);
  }
  /* Incoming bubbles are never themed: the CSS targets only --chat-bubble-out
     custom properties, which .chat-bubble-out alone consumes. */
  for (const rule of css.match(/\[data-bubble-style="[a-z]+"\][^{]*\{[^}]*\}/g) ?? []) {
    assert.match(rule, /--chat-bubble-out/, "a style rule must only touch outgoing variables");
    assert.doesNotMatch(rule, /--chat-bubble-in\b(?!-)/, "never the incoming bubble");
  }
  /* Light theme carries its own palette per style. */
  assert.match(css, /:root\[data-theme="light"\] \[data-bubble-style="midnight"\]/);
});

test("the wallet page replaces the retired bubble-style shelf with membership controls", () => {
  assert.doesNotMatch(premium, /<BubbleStylePicker/);
  assert.match(premium, /<CoinMembershipPlans/);
  assert.match(premium, /<CoinMembershipStatus/);
});

/* ------------------------------------------------------------------ */
/* The 7-day call gate                                                 */
/* ------------------------------------------------------------------ */

test("the gate reads the server's eligibility, live, and is quiet when it cannot know", () => {
  assert.match(gate, /conversation_call_eligibility/);
  assert.match(gate, /conversation_chat_days/);
  assert.match(gate, /conversation_call_unlocks/);
  assert.match(gate, /return null;/);
  assert.match(gate, /CALL_GATE_REQUIRED_DAYS = 7/);
});

test("the banner states the rule and the server-stated progress, and vanishes when unlocked", () => {
  assert.match(banner, /if \(gate.eligible\) return null;/);
  assert.match(banner, /Voice calls unlock after 7 days of chatting/);
  assert.match(banner, /\$\{run\} of \$\{gate\.requiredDays\}/);
  assert.match(banner, /mutualToday/);
  assert.match(banner, /data-call-gate="locked"/);
});

test("the chat locks its call button with an explanation, not a dead button", () => {
  assert.match(chat, /useCallGate\(/);
  assert.match(chat, /callGate && !callGate.eligible/);
  assert.match(chat, /callBackRestriction/);
  assert.match(chat, /Calls are included with Premium and Gold/);
  /* A null gate (RPC missing/offline) keeps the working button. */
  assert.match(chat, /aria-label="Start voice call"/);
});

test("the ceremony fires only on the live unlock and says voice", () => {
  /* The component is dumb (a `show` prop); the LIVE false-to-true flip is the
     hook's, and only the chat passes it. */
  assert.match(ceremony, /show: boolean/);
  assert.match(gate, /justUnlocked/);
  assert.match(gate, /setJustUnlocked\(true\)/);
  assert.match(chat, /justUnlocked && !blockState.either/);
  assert.match(chat, /onDismiss=\{dismissUnlockCeremony\}/);
  assert.match(ceremony, /voice calls are unlocked/i);
  assert.doesNotMatch(ceremony, /video/i);
  assert.doesNotMatch(banner, /video/i);
});

/* ------------------------------------------------------------------ */
/* VOICE ONLY, globally                                                */
/* ------------------------------------------------------------------ */

test("voice only, globally: placing a call never sends a media type or opens a camera", () => {
  assert.doesNotMatch(engine, /p_media_type/, "no media type on start_call_log");
  assert.doesNotMatch(engine, /media === "video"/);
  /* The camera exists only behind the mid-call toggle the surfaces never
     expose; the CALL START path must be pure voice. The body ends at the
     engine's next own method assignment. */
  const startAt = engine.indexOf("startCall = async");
  const nextMethod = /\n  [a-zA-Z]+ = (?:async )?\(/.exec(engine.slice(startAt + 10));
  const startBody = engine.slice(startAt, nextMethod ? startAt + 10 + nextMethod.index : undefined);
  assert.doesNotMatch(startBody, /acquireCamera|addTrack\(videoTrack/, "no camera at call start");
  assert.doesNotMatch(startBody, /video/i, "startCall is voice only");
});

test("voice only at the entry point: one call button, no camera at call start", () => {
  const callButtons = chat.match(/aria-label="Start voice call"/g) ?? [];
  assert.equal(callButtons.length, 1, "exactly one call button");
  assert.doesNotMatch(chat, /startVideoCall|Start video call/i);
  const callFormat = read("../lib/calls/callFormat.ts");
  assert.doesNotMatch(callFormat, /media_type|startVideoCall/);
  const row = read("../components/chat/CallEntryRow.tsx");
  assert.doesNotMatch(row, /startVideoCall|Start video call/i);

  /* THE LOG IS ALLOWED TO SAY "VIDEO CALL" (202610210001). A voice call whose
     camera is switched on is a video call, `set_call_video` records it, and a
     card that called that "Voice call" would be wrong about what happened.
     There is still no way to START a video call: this is a record of the fact,
     not a second calling feature. */
  assert.match(callFormat, /"Video call"/);
  assert.match(row, /Video/);
});

test("androidPushData resolves the channel from the sound KEY plus the device version", async () => {
  const { androidPushData } = await import("../supabase/functions/_shared/pushPayload.ts");
  /* Built-in: the key alone picks the v2 channel. */
  assert.equal(androidPushData({ route: "message", title: "t", body: "b", sound: "ring_burst" }).channelId, "messages_ring_burst_v3");
  /* Custom WITH a version: the versioned channel. */
  assert.equal(
    androidPushData({ route: "message", title: "t", body: "b", sound: "custom", customSoundVersion: 3 }).channelId,
    "messages_custom_v3"
  );
  /* Custom WITHOUT a version (no imported file on that device): the default
     channel, never a guessed custom channel. */
  assert.equal(androidPushData({ route: "message", title: "t", body: "b", sound: "custom" }).channelId, "messages_chime_v3");
  /* THE REGRESSION THIS GUARD EXISTS FOR: a channel id fed back in as a
     sound key is NOT a sound key. It must fall to the default channel rather
     than silently win — which is exactly what a call site that resolves the
     channel itself and passes it as `sound` would have produced for every
     built-in choice. */
  assert.equal(
    androidPushData({ route: "message", title: "t", body: "b", sound: "messages_ring_burst_v3" }).channelId,
    "messages_chime_v3"
  );
});

test("every sender that reads sound choices also reads the custom version and passes both through", () => {
  for (const sender of [
    "../supabase/functions/notify-on-notification/index.ts",
    "../supabase/functions/notify-new-direct-message/index.ts",
    "../supabase/functions/notify-friend-request/index.ts",
  ]) {
    const source = read(sender);
    /* The token read must include the version, or a custom choice from that
       sender could only ever degrade to the default channel. */
    assert.match(source, /custom_sound_version/, `${sender} must select custom_sound_version`);
    /* And the version must reach androidPushData as its own argument — the
       sound stays a KEY, the version rides separately. (notify-on-notification
       routes it through its dataFor helper; the direct senders inline it.) */
    assert.match(source, /customSoundVersion/, `${sender} must pass the version through`);
    assert.match(
      source,
      /sound: soundForRoute\(|soundChoice,/,
      `${sender} passes the sound KEY, not a resolved channel`
    );
    assert.doesNotMatch(
      source,
      /sound: soundChannelFor\(/,
      `${sender} must not resolve the channel itself - androidPushData owns that`
    );
  }
});

test("the media-type migration is gone: voice is the only call kind", () => {
  const files = readdirSync(new URL("../supabase/migrations", import.meta.url)).filter((f) =>
    f.startsWith("20261018")
  );
  assert.ok(files.includes("202610180004_personalization_market.sql"));
  assert.ok(!files.some((f) => /media_type/.test(f)), "no media_type migration remains");
});
