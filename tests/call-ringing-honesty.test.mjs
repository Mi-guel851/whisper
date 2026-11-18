/**
 * The honest ring, on both platforms.
 *
 * The report was three symptoms that turned out to be one missing protocol:
 *
 *   1. "calls from web to native are not instant"
 *   2. "web says Ringing… while the phone is not ringing"
 *   3. "web never gives up dialing, native stops at 30s"
 *
 * Delivery latency (1) is physics — a realtime row in the foreground, an FCM
 * push in the background, a killed app that may not wake at all. What the app
 * controls is whether it *lies* about it: the native app has always known the
 * difference, because the callee writes `call_logs.ringing_received_at` when its
 * ring is on a screen and the caller waits for that receipt before saying
 * "Ringing…". The web never sent that receipt and never read it, so it announced
 * a ring at the instant it sent an invitation, and kept announcing one after the
 * phone had already given up at 30s.
 *
 * These tests pin the protocol itself, on both sides, so it cannot silently
 * regress to an optimistic "Ringing…" again.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

const webEngine = read("lib/calls/callSession.ts");
const webSignaling = read("lib/calls/signaling.ts");
const webSheet = read("components/calls/InCallSheet.tsx");
const webPill = read("components/calls/InCallPill.tsx");
const webProvider = read("components/calls/CallSessionProvider.tsx");
const nativeEngine = read("whisper-native/lib/calls/callSession.ts");
const nativeCopy = read("whisper-native/lib/calls/callStatusCopyCore.ts");
const nativeRingWindow = read("whisper-native/lib/calls/incomingCallChannelCore.ts");
const receiptsSql = read("supabase/migrations/202611010009_call_delivery_receipts.sql");

const number = (source, name) => {
  const match = source.match(new RegExp(`${name}\\s*=\\s*([0-9_]+)`));
  assert.ok(match, `${name} is declared`);
  return Number(match[1].replaceAll("_", ""));
};

test("one ring window everywhere: 30 seconds", () => {
  assert.equal(number(webEngine, "OUTGOING_TIMEOUT_MS"), 30_000, "the web dialer gives up at 30s");
  assert.equal(number(webEngine, "RING_WINDOW_MS"), 30_000, "the web callee rings for 30s");
  assert.equal(number(nativeRingWindow, "RING_WINDOW_MS"), 30_000, "the native callee rings for 30s");
  assert.match(
    receiptsSql,
    /started_at > now\(\) - interval '30 seconds'/,
    "the server accepts a receipt only inside the same 30s window",
  );
});

test("the dial clock starts with the ring, not after the microphone prompt", () => {
  /* The clock used to be armed after `acquireMedia()` + `getIceServers()`, so a
     slow permission prompt bought the call extra seconds and the 30s give-up
     never matched the phone's own window. */
  const ringStart = webEngine.indexOf('this.setStatus("outgoing")');
  const clock = webEngine.indexOf("OUTGOING_TIMEOUT_MS);", ringStart);
  const media = webEngine.indexOf("await this.acquireMedia()", ringStart);
  const ice = webEngine.indexOf("await getIceServers()", ringStart);
  assert.ok(ringStart > 0 && clock > ringStart, "the timeout is armed during the ring");
  assert.ok(media > clock && ice > clock, "and it is armed before media and ICE resolve");
});

test("the web callee publishes the receipt the native app has always published", () => {
  assert.match(webEngine, /acknowledgeIncomingPresentation = \(\) => \{/);
  assert.match(webEngine, /event: "ringing", payload: \{ callId \}/, "the fast signal");
  assert.match(webEngine, /rpc\("acknowledge_call_ringing", \{ p_call_id: callId \}\)/, "the durable receipt");
  /* Presenting is the gate: a background tab that merely received a push has
     rung nothing a human can see. */
  assert.match(webEngine, /document\.visibilityState !== "visible"\) return;/);
  assert.match(webEngine, /watchRingPresentation\(\);/, "the ring arms the presentation ack");
  /* Native does the same from Modal.onShow — parity, not a local dialect. */
  assert.match(nativeEngine, /acknowledgeIncomingPresentation/);
  assert.match(nativeEngine, /acknowledge_call_ringing/);
});

test("the web caller refuses to say Ringing… without that receipt", () => {
  assert.match(webSignaling, /\|\s*"ringing"/, "the web dialect includes the receipt event");
  assert.match(nativeEngine, /case "ringing": \{\s*this\.receiveRingingReceipt/, "native handles it too");
  assert.match(webEngine, /case "ringing": \{/);
  assert.match(webEngine, /private receiveRingingReceipt\(/);
  /* Fast path: the broadcast. Slow, authoritative path: the committed column. */
  assert.match(webEngine, /private watchRingingReceipt\(/);
  assert.match(webEngine, /select\("call_id,status,ringing_received_at"\)/);
  assert.match(webEngine, /RING_RECEIPT_POLL_MS/);
  /* And it stops the moment the receipt lands, so an idle caller is not polling. */
  assert.match(webEngine, /if \(this\.receiptTimer\) \{\s*clearInterval\(this\.receiptTimer\);/);
});

test("the copy is honest on both platforms, from one vocabulary", () => {
  assert.match(webSheet, /export function outgoingLabel\(remoteRinging: boolean\): string \{/);
  assert.match(webSheet, /return remoteRinging \? "Ringing…" : "Calling…";/);
  /* The native app's rule, verbatim: "Calling…" until the receipt. */
  assert.match(nativeCopy, /remoteRinging \? "Ringing…" : "Calling…"/);
  /* The sheet must not fall back to a static "Ringing…" for an outgoing call. */
  assert.doesNotMatch(webSheet, /outgoing: "Ringing…"/);
  assert.match(webPill, /outgoingLabel\(remoteRinging\)/);
});

test("remoteRinging reaches both surfaces as state, not as a guess", () => {
  assert.match(webEngine, /remoteRinging: boolean;/, "it is part of the snapshot");
  assert.match(webEngine, /remoteRinging: false,/, "and starts false");
  assert.match(webProvider, /remoteRinging=\{call\.remoteRinging\}/);
  assert.equal(
    (webProvider.match(/remoteRinging=\{call\.remoteRinging\}/g) ?? []).length,
    2,
    "both the sheet and the pill",
  );
});

test("a callee with call alerts off is named before the caller waits", () => {
  /* `start_call_log` returns `alerted: false` when it could not create any
     incoming-call alert at all — the one case where a silent phone is already
     known before a packet is sent. */
  assert.match(webEngine, /if \(receipt\.alerted === false\)/);
  assert.match(webEngine, /Their call alerts are off, so their phone may not ring\./);
  /* Said once per call, and the call keeps dialing: an open app can still answer. */
  assert.match(webEngine, /private peerAlertsOff = false;/);
  assert.match(webEngine, /this\.peerAlertsOff = false;/);
});
