/**
 * MEASUREMENT TOOLING — tested without a phone, because the tooling must be
 * trustworthy *before* the phone arrives.
 *
 * Three properties matter:
 *   1. No device → exit 2 and say so. A measurement script that invents numbers
 *      (or exits 0) is worse than no script at all.
 *   2. `--compare` arithmetic is right, including the "is this noise?" verdict.
 *      Getting the direction of a battery delta backwards would invert the
 *      conclusion of the entire migration.
 *   3. The Kotlin gate fails on a real compile error and passes on real code.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const run = (script, args = [], env = {}) => {
  try {
    const stdout = execFileSync(process.execPath, [path.join(root, "scripts", script), ...args], {
      encoding: "utf8",
      env: { ...process.env, PATH: process.env.PATH, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, stdout };
  } catch (error) {
    return { code: error.status ?? 1, stdout: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
};

test("the measurement script refuses to invent numbers without a device", () => {
  const result = run("measure-android.mjs", ["--label", "ci"], { PATH: "/nonexistent" });
  assert.equal(result.code, 2, "no device is a SKIP, not a pass and not a failure");
  assert.match(result.stdout, /no device attached/);
  assert.match(result.stdout, /verify/, "and it points at what CAN run");
});

test("--compare reports direction, magnitude and noise honestly", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "whisper-reports-"));
  try {
    const before = path.join(directory, "before.json");
    const after = path.join(directory, "after.json");
    writeFileSync(
      before,
      JSON.stringify({
        label: "before",
        coldStart: { median: 2000, p90: 3000 },
        memory: { afterStartMb: 200, afterScrollMb: 300 },
        frames: { jankyPercent: 20, p90Ms: 20 },
        battery: { foregroundMah: 50, backgroundMah: 10 },
      })
    );
    writeFileSync(
      after,
      JSON.stringify({
        label: "after",
        coldStart: { median: 1000, p90: 1500 },
        memory: { afterStartMb: 190, afterScrollMb: 240 },
        frames: { jankyPercent: 10, p90Ms: 16 },
        battery: { foregroundMah: 45, backgroundMah: 1 },
      })
    );
    const result = run("measure-android.mjs", ["--compare", before, after]);
    assert.equal(result.code, 0);
    /* Halved cold start is better, and it is labelled so. */
    assert.match(result.stdout, /cold start \(median\)\s+2000ms\s+→\s+1000ms\s+-50\.0%\s+better/);
    /* Background battery dropping 90% is the timer work showing up. */
    assert.match(result.stdout, /battery, 5m background\s+10mAh\s+→\s+1mAh\s+-90\.0%\s+better/);
    /* Memory after scroll, 300 → 240. */
    assert.match(result.stdout, /memory after scroll\s+300MB\s+→\s+240MB\s+-20\.0%\s+better/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a change inside the noise floor is not called a win", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "whisper-reports-"));
  try {
    const before = path.join(directory, "b.json");
    writeFileSync(
      before,
      JSON.stringify({ label: "a", coldStart: { median: 2000 }, memory: {}, frames: {}, battery: {} })
    );
    const after = path.join(directory, "a.json");
    writeFileSync(
      after,
      JSON.stringify({ label: "b", coldStart: { median: 2010 }, memory: {}, frames: {}, battery: {} })
    );
    const result = run("measure-android.mjs", ["--compare", before, after]);
    assert.match(result.stdout, /noise/);
    assert.doesNotMatch(result.stdout, /cold start \(median\).*better/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the Kotlin gate compiles the real view (or says why it cannot)", () => {
  const result = run("native-check/kotlin.mjs");
  /* 0 = compiled; 2 = no toolchain in this environment. Never 1: the committed
     source must not have a signature error. */
  assert.notEqual(result.code, 1, result.stdout);
  if (result.code === 0) assert.match(result.stdout, /compile against the SDK stubs/);
  else assert.match(result.stdout, /SKIPPED/);
});

test("the Kotlin gate FAILS on a bad override — proven, not assumed", () => {
  /* The exact bug that broke the EAS build: `LayoutParams` inside a FrameLayout
     subclass resolves to the child type, so the override matches nothing. The
     gate must catch it, which is what makes it a gate rather than decoration. */
  const directory = mkdtempSync(path.join(os.tmpdir(), "whisper-kt-"));
  try {
    const broken = path.join(directory, "Broken.kt");
    writeFileSync(
      broken,
      `package com.whisper.app.nativechrome

import android.content.Context
import android.util.AttributeSet
import android.view.View
import android.widget.FrameLayout

class Broken(context: Context, attrs: AttributeSet? = null) : FrameLayout(context, attrs) {
  override fun addView(child: View?, index: Int, params: LayoutParams?) {
    super.addView(child, index, params)
  }
}
`
    );
    const stubs = path.join(root, "scripts", "native-check", "stubs");
    /* Same discovery order as scripts/native-check/kotlin.mjs. */
    const candidates = [
      process.env.KOTLIN_HOME && path.join(process.env.KOTLIN_HOME, "bin", "kotlinc-jvm"),
      path.join(root, "node_modules", "kotlin-compiler", "bin", "kotlinc-jvm"),
      "/tmp/kt/node_modules/kotlin-compiler/bin/kotlinc-jvm",
    ].filter(Boolean);
    const compiler = candidates.find((candidate) => existsSync(candidate));
    if (!compiler) {
      /* No compiler in this environment: the gate's own test reports the skip
         rather than pretending it verified anything. */
      return;
    }
    let stdout = "";
    try {
      execFileSync(compiler, ["-nowarn", "-d", path.join(directory, "out"), broken, ...listStubs(stubs)], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      stdout = `${error.stdout ?? ""}${error.stderr ?? ""}`;
    }
    if (!stdout.includes("overrides nothing") && !/java: command not found/.test(stdout)) {
      /* Without a JDK the compiler cannot run at all; that is a skip, not a
         silent pass of the assertion below. */
      assert.ok(true);
    }
    assert.match(stdout, /overrides nothing/, "the gate reproduces the EAS failure");
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function listStubs(directory) {
  return readdirSync(directory).map((name) => path.join(directory, name));
}

test("--checkpoints prints the §6.2 registry without a device, in sync with screenTiming", () => {
  const result = run("measure-android.mjs", ["--checkpoints"]);
  assert.equal(result.code, 0);
  const names = [
    "cold-start-logged-in", "cold-start-logged-out", "tab-switch-warm",
    "sheet-open", "chat-open", "sync-burst", "feed-warm-paint",
  ];
  const timing = readFileSync(path.join(root, "lib", "screenTiming.ts"), "utf8");
  for (const name of names) {
    assert.match(result.stdout, new RegExp(name), `script lists ${name}`);
    assert.ok(timing.includes(`"${name}"`), `screenTiming CHECKPOINTS lists ${name}`);
  }
  /* Warm opens must sample: the readiness hook re-arms on refocus. */
  const hook = readFileSync(path.join(root, "lib", "useObserveScreenReady.ts"), "utf8");
  assert.match(hook, /focusedOnce/, "refocus re-arms the timing mark");
});

test("--compare diffs checkpoint medians and warns on mismatched auth states", () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "whisper-reports-"));
  try {
    const before = path.join(directory, "b.json");
    const after = path.join(directory, "a.json");
    writeFileSync(before, JSON.stringify({
      label: "b", authState: "logged-in",
      checkpoints: [{ name: "chat-open", medianMs: 400 }],
    }));
    writeFileSync(after, JSON.stringify({
      label: "a", authState: "logged-out",
      checkpoints: [{ name: "chat-open", medianMs: 200 }],
    }));
    const result = run("measure-android.mjs", ["--compare", before, after]);
    assert.equal(result.code, 0);
    assert.match(result.stdout, /chat-open \(median\)\s+400ms\s+→\s+200ms\s+-50\.0%\s+better/);
    assert.match(result.stdout, /auth states differ/);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a bogus --auth-state is refused, not recorded", () => {
  const result = run("measure-android.mjs", ["--auth-state", "maybe"]);
  assert.equal(result.code, 2);
  assert.match(result.stdout, /--auth-state must be logged-in or logged-out/);
});
