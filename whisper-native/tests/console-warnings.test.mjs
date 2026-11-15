/**
 * Console-warning regressions (2026-10-22).
 *
 * Every warning in the reported bundle log is pinned here so it cannot
 * quietly come back:
 *
 *   Require cycle: lib/push.ts -> lib/notificationSounds.ts -> lib/push.ts
 *   Deep imports from 'react-native' are deprecated (TextAncestor)
 *   LOG  WebRTC not available in this environment
 *   [dms] preview RPC unavailable, windowing: … (repeated per inbox paint)
 *   Realtime send() is automatically falling back to REST API
 *   InteractionManager has been deprecated
 *   [Worklets] Tried to modify key `current` … (once per chat row)
 *   "theater-outline" is not a valid icon name for family "ionicons"
 *   [feed] impression batch failed: impressions were not recorded
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const read = (rel) => readFileSync(new URL(rel, root), "utf8");

function sources() {
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules") continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry.name)) {
        out.push({ path, text: readFileSync(path, "utf8") });
      }
    }
  };
  for (const dir of ["lib", "app", "components", "screens"]) {
    walk(new URL(dir, root).pathname);
  }
  return out;
}

test("the push <-> notificationSounds require cycle is broken at the token store", () => {
  const sounds = read("lib/notificationSounds.ts");
  assert.ok(
    !/from\s+"\.\/push"/.test(sounds),
    "notificationSounds must not import lib/push (the cycle Metro warned about)"
  );
  assert.ok(/from\s+"\.\/pushToken"/.test(sounds), "notificationSounds reads the token from the leaf module");
  const token = read("lib/pushToken.ts");
  assert.match(token, /export async function readStoredPushToken/);
  assert.ok(
    !/from\s+"\.\/(push|notificationSounds)"/.test(token),
    "pushToken is a leaf: it imports neither side of the old cycle"
  );
  const push = read("lib/push.ts");
  assert.match(push, /export \{ clearStoredPushToken, readStoredPushToken \} from "\.\/pushToken"/);
});

test("no deep imports from the react-native package remain", () => {
  for (const { path, text } of sources()) {
    assert.ok(
      !/(?:from\s+["']|require\(["'])react-native\//.test(text),
      `${path} still deep-imports from react-native`
    );
  }
  assert.match(read("lib/textDefaults.ts"), /WhisperTextAncestor = createContext/);
});

test("the WebRTC capability probe is silent", () => {
  const stub = read("lib/calls/webrtcStub.ts");
  assert.ok(!/console\.(log|warn|error)/.test(stub), "webrtcStub must not log its expected Expo Go probe");
  assert.match(stub, /export const WEBRTC_AVAILABLE/);
});

test("missing inbox RPCs warn once and are not retried on every paint", () => {
  const dms = read("lib/dms.ts");
  assert.match(dms, /warnFallbackOnce/);
  assert.match(dms, /previewRpcUnavailableUntil/);
  assert.match(dms, /PREVIEW_RPC_RETRY_MS/);
  assert.ok(
    !dms.includes('console.warn("[dms] preview RPC unavailable'),
    "the preview fallback warning is gated by warnFallbackOnce"
  );
});

test("broadcasts choose their delivery explicitly (httpSend, never the implicit fallback)", () => {
  const helper = read("lib/realtimeBroadcast.ts");
  assert.match(helper, /channel\.state === "joined"/);
  assert.match(helper, /channel\.httpSend\(event, payload\)/);
  const signaling = read("lib/calls/signaling.ts");
  assert.match(signaling, /sendBroadcast\(/, "call signaling uses the explicit helper");
  assert.ok(!/\.send\(\{\s*type: "broadcast"/.test(signaling));
  const typing = read("lib/typing.ts");
  assert.match(typing, /supabase\.rpc\("set_whisper_typing"/);
  assert.ok(!/\.send\(\{\s*type: "broadcast"/.test(typing), "typing uses its RPC path, not implicit channel.send");
});

test("InteractionManager is gone; idle work uses scheduleIdleTask", () => {
  for (const { path, text } of sources()) {
    assert.ok(!/InteractionManager\.runAfterInteractions\(/.test(text), `${path} still calls InteractionManager`);
    assert.ok(
      !/(?:from\s+["'][^"']*["']|import)[^\n]*\bInteractionManager\b/.test(text) &&
        !/^\s*InteractionManager,?\s*$/m.test(text),
      `${path} still imports InteractionManager`
    );
  }
  assert.ok(!read("app/conversation.tsx").includes("InteractionManager"));
  assert.match(read("app/conversation.tsx"), /scheduleUiWork\(/);
  assert.match(read("lib/idleTask.ts"), /requestIdleCallback/);
});

test("no ref object is read inside a worklet (the per-row Worklets warning)", () => {
  const conversation = read("app/conversation.tsx");
  const dissolve = read("components/chat/DissolveRow.tsx");
  assert.ok(!/measured\.current/.test(conversation + dissolve), "DissolveRow must not read a ref in its animated style");
  assert.match(dissolve, /height = useSharedValue\(0\)/, "the measured height is a shared value, not a ref");
  for (const { path, text } of sources()) {
    /* An animated style whose body touches `.current` serializes a ref
       object onto the UI thread; every later JS assignment to it warns. */
    for (const match of text.matchAll(/useAnimatedStyle\(\(\) => \{([\s\S]*?)\}\)\)/g)) {
      assert.ok(!/\.current\b/.test(match[1]), `${path} reads a ref inside useAnimatedStyle`);
    }
  }
});

test("every game icon is a real Ionicons glyph", () => {
  const games = read("lib/games.ts");
  assert.ok(!/icon:\s*"theater-outline"/.test(games), "theater-outline is not an Ionicons glyph");
  /* Verified against the @expo/vector-icons 15.0.3 Ionicons glyph map. */
  const valid = new Set([
    "star-outline", "eye-outline", "flag-outline", "ellipse",
    "game-controller-outline", "help-circle-outline", "lock-closed-outline",
    "mail-outline", "dice-outline", "happy-outline", "moon-outline",
    "sparkles-outline", "flame-outline", "people-outline", "school-outline",
    "briefcase-outline",
  ]);
  for (const match of games.matchAll(/icon:\s*"([^"]+)"/g)) {
    assert.ok(valid.has(match[1]), `${match[1]} is not a verified Ionicons glyph`);
  }
});

test("a failed impression batch cools down instead of warning per batch", () => {
  const screen = read("screens/feed/PublicFeedScreen.tsx");
  assert.ok(!screen.includes('throw new Error("impressions were not recorded")'));
  assert.ok(!/console\.warn\("\[feed\] (open-)?impression batch failed/.test(screen));
  assert.match(screen, /useFeedImpressionTracker/);
  const queue = readFileSync(new URL("../../shared/feedImpressions.ts", import.meta.url), "utf8");
  assert.match(queue, /retryAt = .*now\(\) \+ 5000/);
});
