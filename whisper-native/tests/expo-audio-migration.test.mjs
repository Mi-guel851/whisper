import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { releaseAudioPlayer, waitForAudioPlayerLoad } from "../lib/audioPlayer.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

function fakePlayer() {
  let loaded = false;
  const listeners = new Set();
  return {
    listeners,
    get isLoaded() {
      return loaded;
    },
    addListener(event, callback) {
      assert.equal(event, "playbackStatusUpdate");
      listeners.add(callback);
      return { remove: () => listeners.delete(callback) };
    },
    load() {
      loaded = true;
      for (const callback of [...listeners]) callback({ isLoaded: true });
    },
  };
}

test("SDK 57 keeps expo-audio permissions and enables the New Architecture stack", () => {
  const pkg = JSON.parse(read("../package.json"));
  const config = JSON.parse(read("../app.json")).expo;
  assert.equal(pkg.dependencies["expo-audio"], "~57.0.5");
  assert.equal(pkg.dependencies["expo-av"], undefined);
  assert.equal(pkg.dependencies.expo, "~57.0.27");
  assert.equal(pkg.dependencies.react, "19.2.3");
  assert.equal(pkg.dependencies["react-native"], "0.86.3");
  assert.equal(pkg.dependencies["react-native-reanimated"], "4.5.1");
  assert.equal(pkg.dependencies["react-native-worklets"], "0.10.1");
  /* Task 35: SDK 57 removed this flag from the config schema — the New
     Architecture is always on, and leaving the key in made every build's
     config-schema validation (expo doctor) fail. Its absence IS the
     enablement now. */
  assert.equal(config.newArchEnabled, undefined);
  assert.equal(config.plugins.some((plugin) => plugin === "expo-av"), false);
  const audioPlugin = config.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === "expo-audio");
  assert.ok(audioPlugin, "expo-audio must own native microphone permission setup");
  assert.equal(audioPlugin[1].recordAudioAndroid, true);
  assert.equal(audioPlugin[1].enableBackgroundRecording, false);
});

test("voice note recording preserves AAC, metering, pause/resume and the five-minute cap", () => {
  const recorder = read("../lib/useVoiceRecorder.ts");
  assert.match(recorder, /useAudioRecorder\(RECORDING_OPTIONS\)/);
  assert.match(recorder, /requestRecordingPermissionsAsync\(\)/);
  assert.match(recorder, /isMeteringEnabled: true/);
  assert.match(recorder, /outputFormat: "mpeg4"/);
  assert.match(recorder, /audioEncoder: "aac"/);
  assert.match(recorder, /IOSOutputFormat\.MPEG4AAC/);
  assert.match(recorder, /waveform: peaksRef\.current\.length > 0/);
  assert.match(recorder, /export const MAX_RECORDING_MS = 5 \* 60 \* 1000/);
  assert.match(recorder, /recorder\.pause\(\)/);
  assert.match(recorder, /recorder\.record\(\)/);
  assert.match(recorder, /await recorder\.stop\(\)/);
});

test("voice-note playback claims view-once media before loading and removes the native player", () => {
  const player = read("../components/VoiceNotePlayer.tsx");
  assert.match(player, /createAudioPlayer\(\{ uri: target \}/);
  assert.match(player, /target = await onClaim\(\)/);
  assert.ok(player.indexOf("target = await onClaim()") < player.indexOf("createAudioPlayer({ uri: target }"));
  assert.match(player, /waitForAudioPlayerLoad\(player\)/);
  assert.match(player, /releaseAudioPlayer\(player\)/);
  assert.match(player, /if \(viewOnceRef\.current\)/);
  assert.doesNotMatch(player, /from "expo-av"/);
});

test("ring and send tones retain their bundled clips and use managed expo-audio players", () => {
  const ring = read("../lib/calls/ringTone.ts");
  const send = read("../lib/sendTone.ts");
  const core = read("../lib/calls/ringbackCore.ts");
  assert.match(ring, /ringback-30s\.wav/);
  assert.match(core, /next\.loop = false/);
  assert.match(core, /current\.pause\(\)/);
  assert.ok(core.indexOf("current.pause()") < core.indexOf("deps.release(current)"));
  assert.doesNotMatch(core, /setInterval/);
  assert.match(ring, /keepAudioSessionActive: true/);
  assert.match(ring, /release: releaseAudioPlayer/);
  assert.match(core, /deps\.release\(current\)/);
  assert.match(send, /send-snap\.wav/);
  assert.match(send, /next\.volume = 0\.65/);
  assert.match(send, /releaseAudioPlayer\(current\)/);
  assert.doesNotMatch(`${ring}\n${send}`, /from "expo-av"/);
});

test("player-load wait resolves on the ready event and removes its listener", async () => {
  const player = fakePlayer();
  const pending = waitForAudioPlayerLoad(player, 100);
  assert.equal(player.listeners.size, 1);
  player.load();
  await pending;
  assert.equal(player.listeners.size, 0);
});

test("player-load wait rejects after its timeout and cleans up", async () => {
  const player = fakePlayer();
  await assert.rejects(waitForAudioPlayerLoad(player, 5), /too long to load/);
  assert.equal(player.listeners.size, 0);
});

 test("releasing during load cancels the wait and removes native audio exactly once", async () => {
  const player = fakePlayer();
  let removals = 0;
  player.remove = () => { removals++; };
  const pending = waitForAudioPlayerLoad(player, 1000);
  releaseAudioPlayer(player);
  releaseAudioPlayer(player);
  await assert.rejects(pending, /released/);
  assert.equal(player.listeners.size, 0);
  assert.equal(removals, 1);
  await assert.rejects(waitForAudioPlayerLoad(player), /released/);
 });
 test("a destroyed native player's getter rejects asynchronously", async () => {
  const player = { get isLoaded() { throw new Error("released native object"); } };
  await assert.rejects(waitForAudioPlayerLoad(player), /released native object/);
 });

test("recorder startup checks screen lifetime after each asynchronous setup stage", () => {
  const recorder = read("../lib/useVoiceRecorder.ts");
  assert.match(recorder, /const lifecycle = lifecycleRef\.current/);
  assert.match(recorder, /getRecordingPermissionsAsync\(\);\s*if \(!currentIntent\(\)\) return/);
  const permissionStage = recorder.slice(recorder.indexOf("const existing = await getRecordingPermissionsAsync()"),recorder.indexOf("/* Recording needs an exclusive"));
  assert.match(permissionStage, /requestRecordingPermissionsAsync\(\)/);
  assert.match(permissionStage, /permissionForeground\(abort.signal\)/);
  assert.match(permissionStage, /if \(!isCurrent\(\)\)/);
  assert.match(recorder, /prepareToRecordAsync\(\);\s*if \(!isCurrent\(\)\)/);
  assert.match(recorder, /Promise\.resolve\(\)\.then\(\(\) => recorder\.stop\(\)\)/);
});

