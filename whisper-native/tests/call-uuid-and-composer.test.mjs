import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const NATIVE_ROOT = path.resolve(HERE, "..");
const REPO_ROOT = path.resolve(NATIVE_ROOT, "..");

const UUID_V4_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function extractMintCallIdSource(source, label) {
  const match = source.match(/private\s+mintCallId\(\)\s*:\s*string\s*\{([\s\S]*?)\n  \}/);
  assert.ok(match, `${label} must define private mintCallId(): string`);
  return match[1];
}

test("native and web mintCallId generate valid RFC 4122 v4 UUIDs even without crypto.randomUUID", () => {
  const nativeCallSession = fs.readFileSync(
    path.join(NATIVE_ROOT, "lib/calls/callSession.ts"),
    "utf8"
  );
  const webCallSession = fs.readFileSync(
    path.join(REPO_ROOT, "lib/calls/callSession.ts"),
    "utf8"
  );

  for (const [label, source] of [
    ["whisper-native/lib/calls/callSession.ts", nativeCallSession],
    ["lib/calls/callSession.ts", webCallSession],
  ]) {
    const body = extractMintCallIdSource(source, label);
    assert.ok(
      !body.includes("0x100000000"),
      `${label} must not use 0x100000000 (8-hex-digit segments) in mintCallId`
    );
    assert.ok(
      body.includes("0x10000"),
      `${label} fallback must use 0x10000 (4-hex-digit segments) in mintCallId`
    );

    // Evaluate the fallback path (simulating Hermes where crypto.randomUUID is absent)
    const runFallback = new Function("crypto", "globalThis", body);
    const seen = new Set();
    for (let i = 0; i < 200; i += 1) {
      const id = runFallback(undefined, {});
      assert.equal(typeof id, "string");
      assert.equal(id.length, 36, `${label} fallback UUID must be 36 chars, got ${id.length}: ${id}`);
      assert.match(id, UUID_V4_RE, `${label} fallback produced invalid UUID: ${id}`);
      seen.add(id);
    }
    assert.equal(seen.size, 200, `${label} fallback UUIDs must be unique across calls`);
  }
});

test("native createPeerConnection clones iceServers before passing to RTCPeerConnection", () => {
  const nativeCallSession = fs.readFileSync(
    path.join(NATIVE_ROOT, "lib/calls/callSession.ts"),
    "utf8"
  );
  assert.match(
    nativeCallSession,
    /iceServers:\s*iceServers\.map\(\(server\)\s*=>\s*\(\{\s*\.\.\.server\s*\}\)\)/,
    "createPeerConnection should clone iceServers so react-native-webrtc does not mutate urls in place"
  );
});

test("native conversation composer sits flush at the bottom without extra hint row or stuck keyboard offset", () => {
  const conversationSource = fs.readFileSync(
    path.join(NATIVE_ROOT, "app/conversation.tsx"),
    "utf8"
  );

  assert.ok(
    !conversationSource.includes("both play once"),
    "conversation composer must not render the footer hint row below the message input box"
  );
  assert.ok(
    !conversationSource.includes("styles.composerHint"),
    "conversation composer must not keep styles.composerHint spacing below the input pill"
  );
  assert.ok(
    conversationSource.includes("claimKeyboardLift()"),
    "conversation screen must claim keyboard lift so root KeyboardShift does not double-shift the screen"
  );
  assert.ok(
    conversationSource.includes("keyboardDidHide"),
    "conversation screen must reset keyboard inset on keyboardDidHide"
  );
  assert.ok(
    conversationSource.includes("composerBottomInset"),
    "conversation composer must use tight bottom padding above the gesture bar and keyboard"
  );
  /* The mic is a tap, not a hold: the panel it opens owns stop/review/send, and
     no press-and-hold release path may exist. The composer row itself now lives
     in `ComposerRow` and takes the handler as a prop, so the assertion follows
     the wiring (`onStartRecording={beginRecording}`) rather than one literal
     `onPress=` inside the screen. */
  assert.ok(
    conversationSource.includes("onStartRecording={beginRecording}") &&
      !conversationSource.includes("onPressOut={endHold}"),
    "a normal mic tap must remain active for recording until the explicit stop control is pressed"
  );
  assert.ok(
    conversationSource.includes("Tap to start recording; use the panel to stop, review, or send the voice note."),
    "the mic keeps telling the user the panel is where recording ends"
  );
});
