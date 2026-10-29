import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createRingbackController } from "../lib/calls/ringbackCore.ts";
import { remainingRingMs, RING_WINDOW_MS } from "../lib/calls/incomingCallChannelCore.ts";

const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};
const flush = () => new Promise((resolve) => setImmediate(resolve));

test("the native ring window is 30 seconds, including stale and clock-skewed timestamps", () => {
  assert.equal(RING_WINDOW_MS, 30_000);
  assert.equal(remainingRingMs(100_000, 100_000), 30_000);
  assert.equal(remainingRingMs(100_000, 129_999), 1);
  assert.equal(remainingRingMs(100_000, 130_000), 0);
  assert.equal(remainingRingMs(100_000, 140_000), 0);
  assert.equal(remainingRingMs(101_000, 100_000), 30_000, "a future clock cannot extend the window");
  assert.equal(remainingRingMs(NaN, 100_000), 0);
});

test("the actual bundled WAV is a finite 30-second repetition of the existing cadence", () => {
  const bytes = readFileSync(new URL("../assets/sounds/ringback-30s.wav", import.meta.url));
  assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
  assert.equal(bytes.toString("ascii", 8, 12), "WAVE");
  assert.equal(bytes.toString("ascii", 12, 16), "fmt ");
  assert.equal(bytes.readUInt16LE(20), 1, "PCM");
  assert.equal(bytes.readUInt16LE(22), 1, "mono");
  assert.equal(bytes.readUInt32LE(24), 8_000);
  assert.equal(bytes.readUInt16LE(34), 16);
  assert.equal(bytes.toString("ascii", 36, 40), "data");
  const sampleBytes = bytes.readUInt32LE(40);
  assert.equal(sampleBytes, 8_000 * 2 * 30);
  assert.equal(bytes.length, sampleBytes + 44);
  const periodBytes = 8_000 * 2 * 3;
  const first = bytes.subarray(44, 44 + periodBytes);
  assert.equal(createHash("sha256").update(first).digest("hex"), "0b4416916210733f3e4358056a148412addd32dcd6f212efa21e2906c3187e63", "the original cadence is unchanged");
  assert.ok(first.some((byte) => byte !== 0), "the cadence is audible, not an empty clip");
  for (let i = 1; i < 10; i++) {
    assert.deepEqual(bytes.subarray(44 + i * periodBytes, 44 + (i + 1) * periodBytes), first);
  }
  assert.ok(first.subarray(8_000 * 2).every((byte) => byte === 0), "two silent seconds separate the tones");
});

test("slow loading seeks into the original deadline and never enables looping", async () => {
  let clock = 10_000;
  const load = deferred(), calls = [];
  const player = {
    loop: true, volume: 0,
    pause() { calls.push("pause"); },
    play() { calls.push("play"); },
    async seekTo(...args) { calls.push(["seek", ...args]); },
  };
  const controller = createRingbackController({
    durationMs: 30_000, now: () => clock,
    configure: async () => {}, create: () => player,
    waitForLoad: () => load.promise,
    release: () => calls.push("release"), onError: assert.fail,
  });
  assert.equal(controller.start(40_000), true);
  await flush();
  clock += 5_000;
  load.resolve(); await flush();
  assert.equal(player.loop, false);
  assert.deepEqual(calls, [["seek", 5, 0, 0], "play"]);
  controller.stop(); controller.stop();
  assert.deepEqual(calls.slice(-2), ["pause", "release"]);
});

test("a suspended seek catches up before playing rather than extending the ring", async () => {
  let now = 0, seeks = 0, plays = 0; const positions = [];
  const controller = createRingbackController({
    durationMs: 30_000, now: () => now,
    configure: async () => {},
    create: () => ({ loop: true, volume: 0, pause() {}, play() { plays++; }, async seekTo(seconds) { positions.push(seconds); if (++seeks === 1) now += 4_000; } }),
    waitForLoad: async () => {}, release: () => {}, onError: assert.fail,
  });
  controller.start(30_000); await flush();
  assert.deepEqual(positions, [0, 4]);
  assert.equal(plays, 1);
  controller.stop();
});

test("repeatedly stalled seeks fail silent and release the player", async () => {
  let now = 0, plays = 0, releases = 0, errors = 0;
  const controller = createRingbackController({
    durationMs: 30_000, now: () => now,
    configure: async () => {},
    create: () => ({ loop: true, volume: 0, pause() {}, play() { plays++; }, async seekTo() { now += 2_000; } }),
    waitForLoad: async () => {}, release: () => releases++, onError: () => errors++,
  });
  controller.start(30_000); await flush();
  assert.equal(plays, 0);
  assert.equal(releases, 1);
  assert.equal(errors, 1);
});

test("ringback does not begin after a suspended configure, load or seek", async () => {
  for (const phase of ["configure", "load", "seek"]) {
    let now = 0, creates = 0, plays = 0, pauses = 0, releases = 0, errors = 0;
    const blocked = deferred();
    const controller = createRingbackController({
      durationMs: 30_000, now: () => now,
      configure: () => phase === "configure" ? blocked.promise : Promise.resolve(),
      create: () => {
        creates++;
        return { loop: true, volume: 0, pause() { pauses++; }, play() { plays++; },
          seekTo: () => phase === "seek" ? blocked.promise : Promise.resolve() };
      },
      waitForLoad: () => phase === "load" ? blocked.promise : Promise.resolve(),
      release: () => releases++, onError: () => errors++,
    });
    controller.start(30_000); await flush();
    now = 30_001; blocked.resolve(); await flush();
    assert.equal(plays, 0, `${phase} cannot start stale sound`);
    assert.equal(creates, phase === "configure" ? 0 : 1);
    assert.equal(pauses, phase === "configure" ? 0 : 1);
    assert.equal(releases, phase === "configure" ? 0 : 1);
    assert.equal(errors, 0);
  }
});

test("stopping while seek is pending prevents later playback, even if pause throws", async () => {
  const seek = deferred(); let plays = 0, releases = 0;
  const controller = createRingbackController({
    durationMs: 30_000, now: () => 0,
    configure: async () => {},
    create: () => ({ loop: true, volume: 0, pause() { throw new Error("already destroyed"); }, play() { plays++; }, seekTo: () => seek.promise }),
    waitForLoad: async () => {}, release: () => releases++, onError: assert.fail,
  });
  controller.start(30_000); await flush();
  controller.stop(); seek.resolve(); await flush();
  assert.equal(plays, 0);
  assert.equal(releases, 1, "a pause failure must not skip unregistering");
});
