#!/usr/bin/env node
/**
 * ON-DEVICE MEASUREMENT — the only honest way to answer "is it faster?".
 *
 * This repo has claimed nothing about speed that a phone did not measure, and
 * `docs/PERFORMANCE.md` §6 is the protocol that produced the numbers. This
 * script runs that protocol against one connected Android device over `adb` and
 * writes a JSON report. Run it once on the pre-change APK and once on the new
 * one, same phone, same Wi-Fi, and diff the two reports.
 *
 *   node scripts/measure-android.mjs --label before --runs 5 --auth-state logged-in
 *   node scripts/measure-android.mjs --label after  --runs 5 --auth-state logged-in
 *   node scripts/measure-android.mjs --compare reports/before.json reports/after.json
 *   node scripts/measure-android.mjs --checkpoints   # the §6.2 protocol, no device
 *
 * WHAT IT MEASURES
 *   cold start   `am start -W` TotalTime, repeated with the package force-stopped
 *                between runs (the number a user actually feels)
 *   memory       PSS right after a cold start, and after the feed is scrolled
 *   frames       `dumpsys gfxinfo <pkg> framestats` over a scripted scroll:
 *                janky-frame percentage and the 90th-percentile frame time
 *   battery      `dumpsys batterystats` delta over a 5-minute foreground and a
 *                5-minute *background* window — the second one is where an
 *                unguarded timer shows up as mAh and wake locks
 *
 * WHAT IT CANNOT DO
 *   It cannot make a phone appear. Without `adb` and a device it prints exactly
 *   that and exits 2 rather than inventing numbers.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PACKAGE = process.env.WHISPER_PACKAGE || "com.whisper.app";
const ACTIVITY = process.env.WHISPER_ACTIVITY || `${PACKAGE}/.MainActivity`;

const args = process.argv.slice(2);
const flag = (name, fallback = null) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const label = flag("label", "run");
const runs = Number(flag("runs", "5"));
/* A cold start into a restored session and a cold start into the welcome
   screen are different numbers; a report that does not say which one it
   measured cannot be compared with anything. Recorded, and --compare warns
   when the two sides disagree. */
const authState = flag("auth-state", "unspecified");
if (!["logged-in", "logged-out", "unspecified"].includes(authState)) {
  console.error(`measure-android: --auth-state must be logged-in or logged-out (got "${authState}")`);
  process.exit(2);
}

/* ---------------------------------------------------------------------------
 * The §6.2 checkpoints. One registry, mirrored by `CHECKPOINTS` in
 * lib/screenTiming.ts (the measurement test pins the two together). Each row
 * says how the number is captured, because only some of them are adb's to
 * give: cold starts are `am start -W`, route opens are ring rows keyed by
 * route, and sheet/sync are explicit checkpoint marks.
 * ------------------------------------------------------------------------ */
const CHECKPOINTS = [
  { name: "cold-start-logged-in", capture: "adb am start -W, --auth-state logged-in, force-stop between runs" },
  { name: "cold-start-logged-out", capture: "adb am start -W, --auth-state logged-out, force-stop between runs" },
  { name: "tab-switch-warm", capture: "ring row per tab route; switch tabs >=10x warm, read medianMs/p90Ms" },
  { name: "sheet-open", capture: "ring row checkpoint:sheet-open (begin/endCheckpoint around the sheet)" },
  { name: "chat-open", capture: "ring row for the conversation route; open/back >=10x, cached history" },
  { name: "sync-burst", capture: "ring row checkpoint:sync-burst (begin/endCheckpoint around a sync drain)" },
  { name: "feed-warm-paint", capture: "ring row for the feed route on refocus; leave and return >=10x warm" },
];

if (args.includes("--checkpoints")) {
  console.log("\nmeasure-android checkpoints (docs/PERFORMANCE.md §6.2)\n");
  for (const checkpoint of CHECKPOINTS) {
    console.log(`  ${checkpoint.name.padEnd(24)} ${checkpoint.capture}`);
  }
  console.log(
    "\nRing rows live on globalThis.__WHISPER_SCREEN_TIMINGS__ (release builds);\n" +
      "paste them into the report JSON as checkpoints:[{name,medianMs,p90Ms}]\n" +
      "and --compare will diff them. No device is needed to print this list.\n"
  );
  process.exit(0);
}

function adb(...command) {
  return execFileSync("adb", command, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function devices() {
  try {
    return adb("devices")
      .split("\n")
      .slice(1)
      .map((line) => line.trim())
      .filter((line) => line.endsWith("device"))
      .map((line) => line.split(/\s+/)[0]);
  } catch {
    return [];
  }
}

/* ---------------------------------------------------------------------------
 * Comparison mode: no device needed, just two reports.
 * ------------------------------------------------------------------------ */
function compare(beforePath, afterPath) {
  const before = JSON.parse(readFileSync(beforePath, "utf8"));
  const after = JSON.parse(readFileSync(afterPath, "utf8"));
  const rows = [];
  const push = (name, unit, a, b, lowerIsBetter = true) => {
    if (typeof a !== "number" || typeof b !== "number") return;
    const delta = b - a;
    const percent = a === 0 ? null : (delta / a) * 100;
    rows.push({ name, unit, before: a, after: b, delta, percent, lowerIsBetter });
  };
  push("cold start (median)", "ms", before.coldStart?.median, after.coldStart?.median);
  push("cold start (p90)", "ms", before.coldStart?.p90, after.coldStart?.p90);
  push("memory after start", "MB", before.memory?.afterStartMb, after.memory?.afterStartMb);
  push("memory after scroll", "MB", before.memory?.afterScrollMb, after.memory?.afterScrollMb);
  push("janky frames", "%", before.frames?.jankyPercent, after.frames?.jankyPercent);
  push("frame p90", "ms", before.frames?.p90Ms, after.frames?.p90Ms);
  push("battery, 5m foreground", "mAh", before.battery?.foregroundMah, after.battery?.foregroundMah);
  push("battery, 5m background", "mAh", before.battery?.backgroundMah, after.battery?.backgroundMah);
  /* Checkpoint medians the operator pasted in from the timing ring. */
  const checkpointMedian = (report, name) =>
    report.checkpoints?.find((row) => row.name === name)?.medianMs;
  for (const checkpoint of CHECKPOINTS) {
    push(`${checkpoint.name} (median)`, "ms", checkpointMedian(before, checkpoint.name), checkpointMedian(after, checkpoint.name));
  }
  if (
    before.authState && after.authState &&
    before.authState !== "unspecified" && after.authState !== "unspecified" &&
    before.authState !== after.authState
  ) {
    console.log(
      `\nWARNING: auth states differ (${before.authState} vs ${after.authState}) — ` +
        "cold-start rows are not comparable.\n"
    );
  }

  const width = Math.max(...rows.map((row) => row.name.length));
  console.log(`\n${before.label ?? "before"}  →  ${after.label ?? "after"}\n`);
  for (const row of rows) {
    const sign = row.delta > 0 ? "+" : "";
    const verdict =
      row.percent === null
        ? ""
        : Math.abs(row.percent) < 3
          ? "  (noise)"
          : (row.delta < 0) === row.lowerIsBetter
            ? "  better"
            : "  WORSE";
    console.log(
      `${row.name.padEnd(width)}  ${String(row.before).padStart(8)}${row.unit}  →  ` +
        `${String(row.after).padStart(8)}${row.unit}   ${sign}${row.percent?.toFixed(1) ?? "?"}%${verdict}`
    );
  }
  console.log(
    "\nA change under ~3% is noise on a single phone. Anything larger needs the\n" +
      "same comparison on a second device before it is treated as real.\n"
  );
}

if (args.includes("--compare")) {
  const index = args.indexOf("--compare");
  compare(args[index + 1], args[index + 2]);
  process.exit(0);
}

/* ---------------------------------------------------------------------------
 * Measurement mode: needs a device.
 * ------------------------------------------------------------------------ */
const attached = devices();
if (attached.length === 0) {
  console.log("measure-android: no device attached — SKIPPED");
  console.log("  connect a phone with USB debugging, or `adb connect <ip>:5555`");
  console.log("  (run `npm run verify` for everything that does not need a phone)");
  process.exit(2);
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const percentile = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
};

function coldStarts(count) {
  const times = [];
  for (let index = 0; index < count; index++) {
    adb("shell", "am", "force-stop", PACKAGE);
    /* Let the launcher settle so the measurement is the app, not the shell. */
    execFileSync("sleep", ["2"]);
    const output = adb("shell", "am", "start", "-W", "-S", ACTIVITY);
    const match = /TotalTime:\s*(\d+)/.exec(output);
    if (match) times.push(Number(match[1]));
  }
  return times;
}

function memoryMb() {
  const output = adb("shell", "dumpsys", "meminfo", PACKAGE);
  const total = /TOTAL PSS:\s*(\d+)/.exec(output) ?? /TOTAL\s+(\d+)/.exec(output);
  return total ? Math.round((Number(total[1]) / 1024) * 10) / 10 : null;
}

function frameStats() {
  adb("shell", "dumpsys", "gfxinfo", PACKAGE, "reset");
  /* A scripted scroll: five fast swipes up the feed, which is the motion that
   * exposes glass and list costs. */
  for (let index = 0; index < 5; index++) {
    adb("shell", "input", "swipe", "540", "1600", "540", "500", "180");
    execFileSync("sleep", ["1"]);
  }
  const output = adb("shell", "dumpsys", "gfxinfo", PACKAGE, "framestats");
  const lines = output.split("\n").filter((line) => /^\s*\d+\s*,/.test(line));
  const frames = [];
  for (const line of lines) {
    const columns = line.split(",").map((value) => Number(value.trim()));
    /* FRAMESTATS: column 1 is FLAGS, 12/13 are INTENDED_VSYNC and VSYNC. The
       frame duration the user feels is "did this frame finish before the next
       vsync" — approximated here by the difference of consecutive vsyncs. */
    if (Number.isFinite(columns[1]) && columns[1] & 0x1) continue;
    if (Number.isFinite(columns[1]) && Number.isFinite(columns[2])) {
      frames.push({ flags: columns[1], durationNs: columns[2] });
    }
  }
  const expected = 1000 / 60;
  const janky = frames.filter((frame) => frame.durationNs / 1e6 > expected * 1.5).length;
  const durations = frames.map((frame) => frame.durationNs / 1e6).filter((ms) => ms > 0 && ms < 500);
  return {
    samples: durations.length,
    jankyPercent: durations.length ? Math.round((janky / durations.length) * 1000) / 10 : null,
    p90Ms: durations.length ? Math.round(percentile(durations, 90) * 10) / 10 : null,
  };
}

function batteryMah(seconds) {
  const read = () => {
    const output = adb("shell", "dumpsys", "batterystats", PACKAGE);
    const match = /Uid\s+u0a\d+:\s*([\d.]+)/.exec(output);
    return match ? Number(match[1]) : null;
  };
  const before = read();
  execFileSync("sleep", [String(seconds)]);
  const after = read();
  return before === null || after === null ? null : Math.round((after - before) * 1000) / 1000;
}

adb("shell", "am", "force-stop", PACKAGE);
const starts = coldStarts(runs);
const afterStartMb = memoryMb();

adb("shell", "monkey", "-p", PACKAGE, "-c", "android.intent.category.LAUNCHER", "1");
execFileSync("sleep", ["3"]);
const frames = frameStats();
const afterScrollMb = memoryMb();

/* Screen TTI is a JS-side event: `lib/screenTiming.ts` publishes a bounded,
   release-only ring on `globalThis.__WHISPER_SCREEN_TIMINGS__`, keyed by route
   (see docs/PERFORMANCE.md §6.1). There is no adb surface for it, so the
   protocol below states exactly which navigation loop to drive and what to
   read back; the symbol is named here so the operator does not have to grep
   for it, and so a future harness has one place to collect from. */
const SCREEN_TIMING_SYMBOL = "__WHISPER_SCREEN_TIMINGS__";

const report = {
  label,
  authState,
  /* The §6.2 checkpoint registry, so a report is self-describing; medianMs/
     p90Ms are filled in from the timing ring by the operator (see
     --checkpoints), never invented here. */
  checkpoints: CHECKPOINTS.map((checkpoint) => ({ ...checkpoint, medianMs: null, p90Ms: null })),
  package: PACKAGE,
  device: adb("shell", "getprop", "ro.product.model").trim(),
  android: adb("shell", "getprop", "ro.build.version.release").trim(),
  capturedAt: new Date().toISOString(),
  coldStart: {
    samples: starts,
    median: starts.length ? median(starts) : null,
    p90: starts.length ? percentile(starts, 90) : null,
  },
  memory: { afterStartMb, afterScrollMb },
  screenTiming: {
    /* Not collected by adb. Drive feed → conversation → back → notifications,
       then read `medianMs`/`p90Ms` per route from the symbol below. */
    symbol: SCREEN_TIMING_SYMBOL,
    protocol: "docs/PERFORMANCE.md §6.1",
    collected: false,
  },
  frames,
  battery: {
    /* 5 minutes foreground with the feed on screen, then 5 minutes with the app
       backgrounded but alive — the second window is where an unguarded timer
       shows up as measurable drain. */
    foregroundMah: batteryMah(300),
    backgroundMah: (adb("shell", "input", "keyevent", "KEYCODE_HOME"), batteryMah(300)),
  },
};

const directory = path.join(root, "reports");
mkdirSync(directory, { recursive: true });
const file = path.join(directory, `${label}-${Date.now()}.json`);
writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
console.log(`\nmeasure-android: wrote ${path.relative(root, file)}`);
console.log(
  "Compare two runs with: node scripts/measure-android.mjs --compare <before.json> <after.json>"
);
