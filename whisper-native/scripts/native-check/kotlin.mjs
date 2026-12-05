#!/usr/bin/env node
/**
 * KOTLIN GATE — compile the app's Android sources against faithful SDK stubs.
 *
 * WHY THIS EXISTS
 * ---------------
 * An EAS build failed on `NativeBlurView.kt` with:
 *
 *     'addView' overrides nothing.
 *     'onRemoveView' overrides nothing.
 *
 * Both are the same class of mistake: an `override` that does not match a real
 * framework signature. Nothing in the JS test suite can see that, `tsc` cannot
 * see it, and the only feedback was a ten-minute cloud build that produced no
 * APK. That is unacceptable for native code this repo owns.
 *
 * The public Android SDK jars are not reachable from this sandbox, so the
 * framework surface these files use is *stubbed* in `scripts/native-check/stubs`
 * with signatures copied from the real SDK. A body that compiles against the
 * stubs compiles against the real thing for everything signature-shaped — which
 * is exactly what broke.
 *
 * USAGE
 *   node scripts/native-check/kotlin.mjs
 *
 * Requires a JDK and a Kotlin compiler. Both are discovered from, in order:
 *   KOTLIN_HOME / PATH (`kotlinc`), or a local `node_modules/kotlin-compiler`
 *   (installed by `npm run native:check` in CI/dev).
 *
 * Exit codes: 0 = compiled, 1 = compile errors, 2 = no toolchain (SKIPPED).
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.dirname(path.dirname(here));
const stubs = path.join(here, "stubs");

/** Every .kt file the app itself owns lives under plugins/android. */
const sources = readdirSync(path.join(root, "plugins", "android"))
  .filter((name) => name.endsWith(".kt"))
  .map((name) => path.join(root, "plugins", "android", name));

/**
 * Files that need no Android/RN stubs beyond what is here. New files must be
 * added deliberately — a silent skip is how a broken file ships.
 */
const COMPILABLE = new Set(["NativeBlurView.kt"]);

function kotlinc() {
  const candidates = [
    process.env.KOTLIN_HOME && path.join(process.env.KOTLIN_HOME, "bin", "kotlinc-jvm"),
    path.join(root, "node_modules", "kotlin-compiler", "bin", "kotlinc-jvm"),
    "/tmp/kt/node_modules/kotlin-compiler/bin/kotlinc-jvm",
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  try {
    return execFileSync("which", ["kotlinc-jvm"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

const compiler = kotlinc();
const targets = sources.filter((file) => COMPILABLE.has(path.basename(file)));

if (!compiler) {
  console.log("native-check: no Kotlin compiler found — SKIPPED");
  console.log("  install with: npm i -D kotlin-compiler  (and make sure java is on PATH)");
  process.exit(2);
}

const out = mkdtempSync(path.join(os.tmpdir(), "whisper-kt-"));
try {
  execFileSync(
    compiler,
    ["-nowarn", "-d", out, ...targets, ...readdirSync(stubs).map((name) => path.join(stubs, name))],
    { stdio: "pipe", encoding: "utf8" }
  );
  console.log(`native-check: ${targets.length} Kotlin file(s) compile against the SDK stubs`);
} catch (error) {
  const diagnostics = `${error.stdout ?? ""}${error.stderr ?? ""}`.trim();
  console.error("native-check: Kotlin compile FAILED");
  console.error(diagnostics);
  process.exit(1);
} finally {
  rmSync(out, { recursive: true, force: true });
}
