import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { waitForAudioPlayerLoad } from "../lib/audioPlayer.ts";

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

test("SDK 56 keeps expo-audio permissions and enables the New Architecture stack", () => {
  const pkg = JSON.parse(read("../package.json"));
  const config = JSON.parse(read("../app.json")).expo;
  assert.equal(pkg.dependencies["expo-audio"], "~56.0.13");
  assert.equal(pkg.dependencies["expo-av"], undefined);
  assert.equal(pkg.dependencies.expo, "~56.0.23");
  assert.equal(pkg.dependencies.react, "19.2.3");
  assert.equal(pkg.dependencies["react-native"], "0.85.3");
  assert.equal(pkg.dependencies["react-native-reanimated"], "4.3.1");
  assert.equal(pkg.dependencies["react-native-worklets"], "0.8.3");
  assert.equal(config.newArchEnabled, true);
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
  assert.match(player, /player\.remove\(\)/);
  assert.match(player, /if \(viewOnceRef\.current\)/);
  assert.doesNotMatch(player, /from "expo-av"/);
});

test("ring and send tones retain their bundled clips and use managed expo-audio players", () => {
  const ring = read("../lib/calls/ringTone.ts");
  const send = read("../lib/sendTone.ts");
  assert.match(ring, /ring-burst\.wav/);
  assert.match(ring, /BURST_ON_MS \+ BURST_OFF_MS/);
  assert.match(ring, /keepAudioSessionActive: true/);
  assert.match(ring, /current\?\.remove\(\)/);
  assert.match(send, /send-snap\.wav/);
  assert.match(send, /next\.volume = 0\.65/);
  assert.match(send, /current\?\.remove\(\)/);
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
