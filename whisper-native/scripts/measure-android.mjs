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
 *   node scripts/measure-android.mjs --budgets       # WhatsApp-class targets, no device
 *   node scripts/measure-android.mjs --runbook       # the full device checklist, no device
 *   node scripts/measure-android.mjs --baseline-profile  # profile generation/verify steps, no device
 *   node scripts/measure-android.mjs --template [path]  # blank results template, no device
 *
 * ONE-COMMAND RELEASE PROFILE (docs/DEVICE-PROFILING.md is the checklist):
 *   npm run measure:profile -- --label release-1.4.2 --auth-state logged-in --dm-id <conversation-uuid>
 *   Cold starts (launcher + direct-DM deep link), feed-scroll fps/jank and
 *   memory run over adb; the script then pauses while the operator drives the
 *   tab/sheet/chat/sync loops by hand, and the timing-ring export is merged
 *   afterwards with --ingest-ring. Battery (10 min) is opt-in via --battery.
 *   node scripts/measure-android.mjs --ingest-ring reports/<run>.json ring.json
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
import { createInterface } from "node:readline/promises";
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
const profile = args.includes("--profile");
/* Direct-DM cold start: a VIEW intent on the canonical chat link, exactly the
   shape app/+native-intent.ts maps to /conversation. The id is validated the
   same UUID way and never written into the report (only that one was given). */
const dmId = flag("dm-id");
if (dmId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(dmId)) {
  console.error(`measure-android: --dm-id must be a conversation UUID (got "${dmId}")`);
  process.exit(2);
}
if (!Number.isInteger(runs) || runs < 1 || runs > 50) {
  console.error(`measure-android: --runs must be an integer 1..50 (got "${flag("runs", "5")}")`);
  process.exit(2);
}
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
/* Budgets are WhatsApp-class targets for a mid-range 60Hz phone, not results:
   tap feedback and warm navigation feel instant under ~300ms, a cached chat
   is usable in ~300ms, and a cold start that takes over ~1.2s median is the
   thing users call "slow to open" against WhatsApp. feed-warm-paint/chat-open
   keep the §6.1 targets. A low-end (<=3GB) device is judged on p90, and the
   report records the device so the two are never averaged together. */
const CHECKPOINTS = [
  { name: "cold-start-logged-in", capture: "adb am start -W, --auth-state logged-in, force-stop between runs", budget: { medianMs: 1200, p90Ms: 2000 } },
  { name: "cold-start-logged-out", capture: "adb am start -W, --auth-state logged-out, force-stop between runs", budget: { medianMs: 1000, p90Ms: 1600 } },
  { name: "cold-start-direct-dm", capture: "adb am start -W VIEW https://whi-sper.me/chat/<id> (--dm-id), force-stop between runs; ring conversation row is the usable-chat supplement", budget: { medianMs: 1500, p90Ms: 2500 } },
  { name: "tab-switch-warm", capture: "ring row per tab route; switch tabs >=10x warm, read medianMs/p90Ms (worst tab quoted)", budget: { medianMs: 150, p90Ms: 300 } },
  { name: "sheet-open", capture: "ring row checkpoint:sheet-open (begin/endCheckpoint around the sheet); until wired, screen-record frame count per docs/DEVICE-PROFILING.md", budget: { medianMs: 200, p90Ms: 350 } },
  { name: "chat-open", capture: "ring row for the conversation route; open/back >=10x, cached history", budget: { medianMs: 300, p90Ms: 700 } },
  { name: "sync-burst", capture: "ring row checkpoint:sync-burst (begin/endCheckpoint around a sync drain); until wired, airplane-mode reconnect timing per docs/DEVICE-PROFILING.md", budget: { medianMs: 1000, p90Ms: 2500 } },
  { name: "feed-warm-paint", capture: "ring row for the feed route on refocus; leave and return >=10x warm", budget: { medianMs: 400, p90Ms: 800 } },
  { name: "feed-scroll", capture: "adb dumpsys gfxinfo framestats over the scripted feed scroll: fps, janky %, frame p90", budget: { fpsMin: 55, jankyPercentMax: 5, frameP90MsMax: 16.7 } },
];

/* Ring route -> checkpoint. Tab routes collapse to tab-switch-warm quoting the
   WORST tab (max median): an average would hide the one slow tab users feel. */
const ROUTE_TO_CHECKPOINT = {
  feed: "feed-warm-paint",
  conversation: "chat-open",
  dms: "tab-switch-warm",
  discover: "tab-switch-warm",
  notifications: "tab-switch-warm",
  profile: "tab-switch-warm",
  "checkpoint:sheet-open": "sheet-open",
  "checkpoint:sync-burst": "sync-burst",
  "checkpoint:tab-switch-warm": "tab-switch-warm",
  "checkpoint:chat-open": "chat-open",
  "checkpoint:feed-warm-paint": "feed-warm-paint",
};

const budgetText = (budget) =>
  budget.fpsMin
    ? `fps >=${budget.fpsMin}, janky <=${budget.jankyPercentMax}%, frame p90 <=${budget.frameP90MsMax}ms (60Hz)`
    : `median <=${budget.medianMs}ms, p90 <=${budget.p90Ms}ms`;

/* ---------------------------------------------------------------------------
 * Phase C finesse checks. Deliberately NOT checkpoints: morph/sheet frame
 * quality and Skia surface cost are not timing-ring rows, and adding them
 * to CHECKPOINTS would break the lib/screenTiming.ts mirror. These are
 * device-observed budgets with the capture method named; numbers are filled
 * by hand into the template's `finesse` block (null until measured) and no
 * verdict is computed from them here — the operator reads them against the
 * budget text. Baseline-profile effect is read off the existing cold-start
 * checkpoints via --compare on a fresh install (docs/BASELINE-PROFILE.md).
 * ------------------------------------------------------------------------ */
const FINESSE_CHECKS = [
  { name: "morph-open", capture: "gfxinfo framestats while tapping avatar->profile and post card->detail >=10x warm; or 120fps screen-record frame count", budget: "janky <=5%, frame p90 <=16.7ms (60Hz); no clone left behind, no tap swallowed" },
  { name: "sheet-drag-release", capture: "gfxinfo framestats while drag-dismissing + flinging sheets >=10x; watch for the one-frame jump on release", budget: "janky <=5%, frame p90 <=16.7ms (60Hz); release continues drag velocity, never resets" },
  { name: "skia-skeleton", capture: "cold feed + inbox loading states, both themes; count canvases (1 per skeleton screen by construction)", budget: "sheen sweeps smoothly, no layout shift on content swap, mono shows no violet; reduced-motion shows static pulse fallback" },
  { name: "skia-waveform", capture: "record a voice note (live bars) + play one back (progress bars), both themes", budget: "bars track meter/playback with no chat repaint jank; mono bars near-white/grey only" },
  { name: "baseline-profile", capture: "fresh install, dumpsys package dexopt shows speed-profile; cold-start checkpoints via --compare vs pre-profile build, same phone", budget: "profile installed (not placeholder); cold-start medians reported as measured — no promised %" },
  { name: "predictive-back", capture: "Android 13-16 back-gesture QA: pushed screen, drawer/sheet/modal, call screen, root double-press exit (Phase B, native-build gated)", budget: "every gesture commits exactly once; no hardwareBackPress regression" },
];

/** PASS/FAIL per checkpoint that has numbers; null numbers are "not measured". */
function verdictsFor(report) {
  const verdicts = {};
  for (const checkpoint of CHECKPOINTS) {
    const row = report.checkpoints?.find((entry) => entry.name === checkpoint.name);
    if (checkpoint.name === "feed-scroll") {
      const frames = report.frames ?? {};
      verdicts[checkpoint.name] =
        typeof frames.jankyPercent !== "number" ? "not measured"
        : frames.jankyPercent <= checkpoint.budget.jankyPercentMax &&
            (typeof frames.p90Ms !== "number" || frames.p90Ms <= checkpoint.budget.frameP90MsMax) &&
            (typeof frames.fps !== "number" || frames.fps >= checkpoint.budget.fpsMin)
          ? "PASS" : "FAIL";
      continue;
    }
    /* Cold-start checkpoints may carry their numbers at report level. */
    const cold = {
      "cold-start-logged-in": report.authState === "logged-in" ? report.coldStart : null,
      "cold-start-logged-out": report.authState === "logged-out" ? report.coldStart : null,
      "cold-start-direct-dm": report.directDm,
    }[checkpoint.name];
    const medianMs = row?.medianMs ?? cold?.median ?? null;
    const p90Ms = row?.p90Ms ?? cold?.p90 ?? null;
    verdicts[checkpoint.name] =
      typeof medianMs !== "number" ? "not measured"
      : medianMs <= checkpoint.budget.medianMs &&
          (typeof p90Ms !== "number" || p90Ms <= checkpoint.budget.p90Ms)
        ? "PASS" : "FAIL";
  }
  return verdicts;
}

function printBudgets() {
  console.log("\nmeasure-android budgets (WhatsApp-class targets, mid-range 60Hz; judge low-end on p90)\n");
  for (const checkpoint of CHECKPOINTS) {
    console.log(`  ${checkpoint.name.padEnd(24)} ${budgetText(checkpoint.budget)}`);
  }
  console.log("\nmeasure-android finesse checks (Phase C; device-observed, hand-filled)\n");
  for (const check of FINESSE_CHECKS) {
    console.log(`  ${check.name.padEnd(24)} ${check.budget}`);
    console.log(`  ${"".padEnd(24)} capture: ${check.capture}`);
  }
  console.log("\nTargets, not results. docs/DEVICE-PROFILING.md is the run checklist.\n");
}

const MANUAL_STEPS = [
  "tab-switch-warm: switch between all tabs >=10x warm (let each settle ~1s)",
  "chat-open: open a cached conversation and go back >=10x",
  "feed-warm-paint: leave the feed tab and return >=10x",
  "sheet-open: open/close a sheet (e.g. message actions, attach) >=10x; screen-record if no ring row",
  "sync-burst: airplane mode ON 30s (send a message), OFF, time until the outbox drains / inbox is current; repeat 3x",
  "finesse morph/sheet: avatar->profile + card->detail morphs and sheet drag/fling >=10x warm, gfxinfo framestats (see --budgets finesse checks)",
  "finesse skia: feed/inbox skeleton sheen + voice record/playback waveforms in BOTH themes; reduced-motion fallback check",
  "export the ring: copy __WHISPER_SCREEN_TIMINGS__ JSON (inspector) to ring.json, then --ingest-ring",
];

if (args.includes("--checkpoints")) {
  console.log("\nmeasure-android checkpoints (docs/PERFORMANCE.md §6.2)\n");
  for (const checkpoint of CHECKPOINTS) {
    console.log(`  ${checkpoint.name.padEnd(24)} ${checkpoint.capture}`);
    console.log(`  ${"".padEnd(24)} budget: ${budgetText(checkpoint.budget)}`);
  }
  console.log(
    "\nRing rows live on globalThis.__WHISPER_SCREEN_TIMINGS__ (release builds).\n" +
      "Export them to ring.json and merge with --ingest-ring <report.json> ring.json;\n" +
      "--compare diffs checkpoints and prints budget verdicts. No device needed here.\n"
  );
  process.exit(0);
}

if (args.includes("--budgets")) {
  printBudgets();
  process.exit(0);
}

if (args.includes("--baseline-profile")) {
  console.log(`
BASELINE PROFILE — full runbook: docs/BASELINE-PROFILE.md

 Wiring is in the repo (plugins/withWhisperBaselineProfile.js): pinned
 profileinstaller dependency, ProfileInstallReceiver manifest declaration,
 and plugins/baseline-profile/baseline-prof.txt copied to
 android/app/src/main/baseline-prof.txt on every prebuild. The committed
 profile is a comment-only PLACEHOLDER until generated on a device —
 never hand-write rules into it.

 Generate (release build; rooted device or API 33+ emulator):
   Route A  Macrobenchmark BaselineProfileRule over the critical journey
            (cold start -> feed -> scroll -> open cached chat -> back ->
            tabs -> sheet), on a throwaway prebuild branch; commit only
            the generated baseline-prof.txt.
   Route B  Run the journey by hand, then:
              adb shell cmd package compile -m speed-profile -f ${PACKAGE}
              adb shell cmd package dump-profiles ${PACKAGE}
            and pull the human-readable profile from the printed path.

 Verify on a FRESH install:
   adb shell dumpsys package dexopt | grep -A 5 ${PACKAGE}
   adb logcat -d | grep -i profileinstaller
 Then cold-start --compare vs the pre-profile build, same phone.
 Ship with the biometric native/store build; OTA cannot change it.
`);
  process.exit(0);
}

if (args.includes("--runbook")) {
  console.log(`
DEVICE PROFILING RUNBOOK — full checklist: docs/DEVICE-PROFILING.md

 0. Install a RELEASE build (never Expo Go / dev client), charge >50%,
    battery saver OFF, phone cool, same Wi-Fi for before/after.
 1. Logged-in run (the headline numbers):
      npm run measure:profile -- --label <build> --auth-state logged-in --dm-id <conversation-uuid>
    adb measures cold start, direct-DM cold start, feed-scroll fps/jank and
    memory, then pauses for the manual loops below.
 2. Manual loops while it pauses (release build, warm):`);
  for (const step of MANUAL_STEPS) console.log(`      - ${step}`);
  console.log(`
 3. Merge the ring export and read the verdicts:
      node scripts/measure-android.mjs --ingest-ring reports/<run>.json ring.json
 4. Logged-out cold start (sign out first, welcome screen):
      npm run measure:profile -- --label <build>-logged-out --auth-state logged-out --no-prompt
 5. Compare builds (same phone, same auth state):
      node scripts/measure-android.mjs --compare reports/<before>.json reports/<after>.json
 6. Optional 10-minute battery windows: add --battery to step 1.
 7. Finesse checks (morph/sheet frames, Skia skeleton/waveform in both
    themes, predictive back): budgets + capture under --budgets; fill the
    template's finesse block by hand, null until observed.
 8. Baseline profile (native builds only): generation + fresh-install
    verification under --baseline-profile / docs/BASELINE-PROFILE.md.
`);
  printBudgets();
  process.exit(0);
}

/** The blank results template: every field a run produces, numbers null. */
function buildTemplate() {
  return {
    _notes: [
      "Copy of docs/perf-results-template.json. Fill numbers only from a release-build device run; leave unmeasured fields null (never 0).",
      "Generate with: node scripts/measure-android.mjs --template [path]",
      "Verdicts are computed by --ingest-ring / --compare against the budgets below; do not hand-edit a FAIL into a PASS.",
    ],
    label: null, authState: "logged-in | logged-out", mode: "profile",
    package: PACKAGE,
    build: { versionName: null, versionCode: null, debuggable: false },
    device: null, android: null, refreshHz: null, capturedAt: null,
    coldStart: { samples: [], median: null, p90: null },
    directDm: { provided: false, samples: [], median: null, p90: null },
    memory: { afterStartMb: null, afterScrollMb: null },
    frames: { samples: null, fps: null, jankyPercent: null, p50Ms: null, p90Ms: null, p95Ms: null, p99Ms: null },
    battery: { foregroundMah: null, backgroundMah: null },
    checkpoints: CHECKPOINTS.map((c) => ({ name: c.name, capture: c.capture, budget: c.budget, medianMs: null, p90Ms: null, samples: null })),
    finesse: FINESSE_CHECKS.map((c) => ({ name: c.name, capture: c.capture, budget: c.budget, observed: null, notes: null })),
    ringRows: [],
    verdicts: Object.fromEntries(CHECKPOINTS.map((c) => [c.name, "not measured"])),
    manualChecklist: MANUAL_STEPS.map((step) => ({ step, done: false })),
  };
}

if (args.includes("--template")) {
  const target = flag("template") && !flag("template").startsWith("--")
    ? flag("template") : path.join(root, "docs", "perf-results-template.json");
  mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
  writeFileSync(target, `${JSON.stringify(buildTemplate(), null, 2)}\n`);
  console.log(`measure-android: wrote template ${target}`);
  process.exit(0);
}

/**
 * Merge a timing-ring export into a report. Ring shape is the published
 * __WHISPER_SCREEN_TIMINGS__ array [{route,samples,medianMs,p90Ms,lastMs}]
 * (an object wrapping it under rows/timings is also accepted). Route rows map
 * to checkpoints via ROUTE_TO_CHECKPOINT; unknown routes are kept verbatim in
 * ringRows so nothing the phone said is silently dropped.
 */
function ingestRing(reportPath, ringPath, outPath) {
  const report = JSON.parse(readFileSync(reportPath, "utf8"));
  const ringRaw = JSON.parse(readFileSync(ringPath, "utf8"));
  const rows = Array.isArray(ringRaw) ? ringRaw : ringRaw.rows ?? ringRaw.timings ?? [];
  if (!Array.isArray(rows) || rows.length === 0) {
    console.error("measure-android: ring export has no rows — was it copied from a release build after navigating?");
    process.exit(2);
  }
  report.ringRows = rows;
  report.checkpoints = CHECKPOINTS.map((checkpoint) => ({
    ...checkpoint,
    ...(report.checkpoints?.find((row) => row.name === checkpoint.name) ?? {}),
    name: checkpoint.name, capture: checkpoint.capture, budget: checkpoint.budget,
  }));
  for (const row of rows) {
    const name = ROUTE_TO_CHECKPOINT[row.route];
    if (!name || typeof row.medianMs !== "number") continue;
    const target = report.checkpoints.find((entry) => entry.name === name);
    /* Worst tab wins for tab-switch-warm; other checkpoints have one route. */
    if (typeof target.medianMs !== "number" || row.medianMs > target.medianMs) {
      target.medianMs = row.medianMs;
      target.p90Ms = typeof row.p90Ms === "number" ? row.p90Ms : null;
      target.samples = typeof row.samples === "number" ? row.samples : null;
      target.ringRoute = row.route;
    }
  }
  report.verdicts = verdictsFor(report);
  const destination = outPath ?? reportPath;
  writeFileSync(destination, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`\nmeasure-android: merged ${rows.length} ring rows into ${destination}\n`);
  for (const checkpoint of CHECKPOINTS) {
    const row = report.checkpoints.find((entry) => entry.name === checkpoint.name);
    const value = checkpoint.name === "feed-scroll"
      ? `janky ${report.frames?.jankyPercent ?? "?"}%, fps ${report.frames?.fps ?? "?"}`
      : `median ${row.medianMs ?? "—"}ms, p90 ${row.p90Ms ?? "—"}ms`;
    console.log(`  ${checkpoint.name.padEnd(24)} ${value.padEnd(34)} ${report.verdicts[checkpoint.name]}  (budget: ${budgetText(checkpoint.budget)})`);
  }
  console.log("");
}

if (args.includes("--ingest-ring")) {
  const index = args.indexOf("--ingest-ring");
  if (!args[index + 1] || !args[index + 2]) {
    console.error("measure-android: --ingest-ring <report.json> <ring.json> [out.json]");
    process.exit(2);
  }
  ingestRing(args[index + 1], args[index + 2], args[index + 3]);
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
  push("feed scroll fps", "fps", before.frames?.fps, after.frames?.fps, false);
  push("direct-DM cold start (median)", "ms", before.directDm?.median, after.directDm?.median);
  push("battery, 5m foreground", "mAh", before.battery?.foregroundMah, after.battery?.foregroundMah);
  push("battery, 5m background", "mAh", before.battery?.backgroundMah, after.battery?.backgroundMah);
  /* Checkpoint medians the operator pasted in from the timing ring. */
  const checkpointField = (report, name, field) =>
    report.checkpoints?.find((row) => row.name === name)?.[field];
  for (const checkpoint of CHECKPOINTS) {
    if (checkpoint.name === "feed-scroll") continue; /* frames rows above carry it */
    push(`${checkpoint.name} (median)`, "ms", checkpointField(before, checkpoint.name, "medianMs"), checkpointField(after, checkpoint.name, "medianMs"));
    push(`${checkpoint.name} (p90)`, "ms", checkpointField(before, checkpoint.name, "p90Ms"), checkpointField(after, checkpoint.name, "p90Ms"));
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
  const afterVerdicts = verdictsFor(after);
  console.log(`Budget verdicts for ${after.label ?? "after"} (--budgets for the targets):`);
  for (const checkpoint of CHECKPOINTS) {
    console.log(`  ${checkpoint.name.padEnd(24)} ${afterVerdicts[checkpoint.name]}`);
  }
  console.log("");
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

function coldStarts(count, startArgs = ["-n", ACTIVITY]) {
  const times = [];
  for (let index = 0; index < count; index++) {
    adb("shell", "am", "force-stop", PACKAGE);
    /* Let the launcher settle so the measurement is the app, not the shell. */
    execFileSync("sleep", ["2"]);
    const output = adb("shell", "am", "start", "-W", "-S", ...startArgs);
    const match = /TotalTime:\s*(\d+)/.exec(output);
    if (match) times.push(Number(match[1]));
  }
  return times;
}

/** Installed? Release or debuggable? A dev-client number is not a profile. */
function preflight() {
  let packagePath = "";
  try { packagePath = adb("shell", "pm", "path", PACKAGE).trim(); } catch { /* handled below */ }
  if (!packagePath) {
    console.log(`measure-android: ${PACKAGE} is not installed on the attached device — SKIPPED`);
    console.log("  install the release APK first (docs/DEVICE-PROFILING.md step 0)");
    process.exit(2);
  }
  let dump = "";
  try { dump = adb("shell", "dumpsys", "package", PACKAGE); } catch { /* version stays null */ }
  const debuggable = /\bDEBUGGABLE\b/.test(dump);
  if (debuggable) {
    console.log("WARNING: installed build is DEBUGGABLE (dev client / debug APK).");
    console.log("  Its numbers are not a release profile and must not be quoted as one.");
    if (args.includes("--require-release")) process.exit(2);
  }
  return {
    versionName: /versionName=(\S+)/.exec(dump)?.[1] ?? null,
    versionCode: Number(/versionCode=(\d+)/.exec(dump)?.[1]) || null,
    debuggable,
  };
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
  /* The summary block is Android's own accounting (janky %, percentiles) and
     is preferred over re-deriving it from raw rows; raw rows remain the
     fallback for builds whose summary shape differs. */
  const summaryNumber = (pattern) => {
    const match = pattern.exec(output);
    return match ? Number(match[1]) : null;
  };
  const summary = {
    totalFrames: summaryNumber(/Total frames rendered:\s*(\d+)/),
    jankyPercent: summaryNumber(/Janky frames:\s*\d+\s*\(([\d.]+)%\)/),
    p50Ms: summaryNumber(/50th percentile:\s*(\d+)ms/),
    p90Ms: summaryNumber(/90th percentile:\s*(\d+)ms/),
    p95Ms: summaryNumber(/95th percentile:\s*(\d+)ms/),
    p99Ms: summaryNumber(/99th percentile:\s*(\d+)ms/),
  };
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
  const round1 = (value) => (value === null ? null : Math.round(value * 10) / 10);
  /* Sustained fps over the scripted scroll window (5 swipes, ~1s apart plus
     swipe time): frames actually rendered / window. Approximate by design —
     janky % and frame p90 are the verdict numbers, fps is the headline. */
  const windowSeconds = 5 * (1 + 0.18);
  const rendered = summary.totalFrames ?? durations.length;
  return {
    samples: rendered || null,
    fps: rendered ? round1(rendered / windowSeconds) : null,
    jankyPercent: summary.jankyPercent ?? (durations.length ? round1((janky / durations.length) * 100) : null),
    p50Ms: summary.p50Ms ?? (durations.length ? round1(percentile(durations, 50)) : null),
    p90Ms: summary.p90Ms ?? (durations.length ? round1(percentile(durations, 90)) : null),
    p95Ms: summary.p95Ms ?? (durations.length ? round1(percentile(durations, 95)) : null),
    p99Ms: summary.p99Ms ?? (durations.length ? round1(percentile(durations, 99)) : null),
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

const build = preflight();
console.log(`measure-android: ${profile ? "profile" : "measure"} label=${label} auth=${authState} runs=${runs}` +
  `${dmId ? " direct-dm=yes" : ""} build=${build.versionName ?? "?"} (${build.versionCode ?? "?"})${build.debuggable ? " DEBUGGABLE" : ""}`);

adb("shell", "am", "force-stop", PACKAGE);
const starts = coldStarts(runs);
const afterStartMb = memoryMb();
console.log(`  cold start (${authState}): median ${starts.length ? median(starts) : "?"}ms over ${starts.length} runs`);

/* Direct-DM cold start: the notification-tap path. VIEW on the canonical chat
   link, force-stopped between runs, same TotalTime accounting. */
let directDmStarts = [];
if (dmId) {
  directDmStarts = coldStarts(runs, [
    "-a", "android.intent.action.VIEW",
    "-d", `https://whi-sper.me/chat/${dmId}`,
    "-n", ACTIVITY,
  ]);
  console.log(`  cold start (direct DM): median ${directDmStarts.length ? median(directDmStarts) : "?"}ms over ${directDmStarts.length} runs`);
}

adb("shell", "monkey", "-p", PACKAGE, "-c", "android.intent.category.LAUNCHER", "1");
execFileSync("sleep", ["3"]);
console.log("  feed scroll: scripted swipes (keep the feed tab in front)…");
const frames = frameStats();
const afterScrollMb = memoryMb();
console.log(`  feed scroll: fps ${frames.fps ?? "?"}, janky ${frames.jankyPercent ?? "?"}%, frame p90 ${frames.p90Ms ?? "?"}ms`);

/* Screen TTI is a JS-side event: `lib/screenTiming.ts` publishes a bounded,
   release-only ring on `globalThis.__WHISPER_SCREEN_TIMINGS__`, keyed by route
   (see docs/PERFORMANCE.md §6.1). There is no adb surface for it, so the
   profile pauses here while the operator drives the manual loops, and the
   ring export is merged afterwards with --ingest-ring. */
const SCREEN_TIMING_SYMBOL = "__WHISPER_SCREEN_TIMINGS__";

let manualDone = false;
if (profile && !args.includes("--no-prompt")) {
  console.log("\nManual loops — drive these on the phone now (warm, release build):");
  for (const step of MANUAL_STEPS) console.log(`  - ${step}`);
  if (process.stdin.isTTY) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    await rl.question("\nPress Enter when the loops are done (the ring keeps the samples)… ");
    rl.close();
    manualDone = true;
  } else {
    console.log("  (stdin is not a TTY: not pausing — do the loops, then --ingest-ring)");
  }
}

/* Battery is 10 minutes of wall clock: opt-in for --profile, still the
   default for the legacy bare run, skippable either way. */
const measureBattery = args.includes("--battery") || (!profile && !args.includes("--skip-battery"));
const battery = measureBattery
  ? {
      /* 5 minutes foreground with the feed on screen, then 5 minutes with the
         app backgrounded but alive — the second window is where an unguarded
         timer shows up as measurable drain. */
      foregroundMah: batteryMah(300),
      backgroundMah: (adb("shell", "input", "keyevent", "KEYCODE_HOME"), batteryMah(300)),
    }
  : { foregroundMah: null, backgroundMah: null };

let refreshHz = null;
try {
  const display = adb("shell", "dumpsys", "display");
  refreshHz = Number(/refreshRate[= ](\d+(?:\.\d+)?)/.exec(display)?.[1]) || null;
} catch { /* recorded as null; frame budget is quoted at 60Hz */ }

const report = {
  label,
  authState,
  mode: profile ? "profile" : "measure",
  /* The §6.2 checkpoint registry with budgets, so a report is
     self-describing; medianMs/p90Ms are filled by --ingest-ring from the
     timing ring, never invented here. */
  checkpoints: CHECKPOINTS.map((checkpoint) => ({ ...checkpoint, medianMs: null, p90Ms: null, samples: null })),
  package: PACKAGE,
  build,
  device: adb("shell", "getprop", "ro.product.model").trim(),
  android: adb("shell", "getprop", "ro.build.version.release").trim(),
  refreshHz,
  capturedAt: new Date().toISOString(),
  coldStart: {
    samples: starts,
    median: starts.length ? median(starts) : null,
    p90: starts.length ? percentile(starts, 90) : null,
  },
  directDm: {
    provided: Boolean(dmId),
    samples: directDmStarts,
    median: directDmStarts.length ? median(directDmStarts) : null,
    p90: directDmStarts.length ? percentile(directDmStarts, 90) : null,
  },
  memory: { afterStartMb, afterScrollMb },
  screenTiming: {
    symbol: SCREEN_TIMING_SYMBOL,
    protocol: "docs/DEVICE-PROFILING.md",
    collected: false,
    mergeWith: "node scripts/measure-android.mjs --ingest-ring <this-report> ring.json",
  },
  frames,
  battery,
  manualChecklist: MANUAL_STEPS.map((step) => ({ step, done: manualDone })),
};
report.verdicts = verdictsFor(report);

const directory = path.join(root, "reports");
mkdirSync(directory, { recursive: true });
const file = path.join(directory, `${label}-${Date.now()}.json`);
writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
console.log(`\nmeasure-android: wrote ${path.relative(root, file)}`);
for (const checkpoint of CHECKPOINTS) {
  console.log(`  ${checkpoint.name.padEnd(24)} ${report.verdicts[checkpoint.name]}`);
}
console.log(
  "\nNext: export the ring to ring.json and merge it:\n" +
  `  node scripts/measure-android.mjs --ingest-ring ${path.relative(root, file)} ring.json\n` +
  "Compare two runs with: node scripts/measure-android.mjs --compare <before.json> <after.json>"
);
