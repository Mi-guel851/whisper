#!/usr/bin/env node
/**
 * Does the environment this build will use actually match what the app reads?
 *
 *   npm run check:env            # before a local build
 *   npm run check:env -- --strict   # also fail on optional variables that are unset
 *
 * `EXPO_PUBLIC_*` values are *inlined into the JS bundle at build time*, so a
 * value that is missing here is not "missing at runtime" — it is permanently
 * absent from the APK, and every screen falls back to its built-in default
 * (`http://localhost:54321`, a placeholder Paystack key, bundled social URLs).
 * That is why "it works in `expo start` but not in the APK" happens: the two
 * builds read two different sets of values.
 *
 * The variable names are *scanned from the app source*, not listed here, so this
 * cannot go stale when a screen starts reading something new.
 *
 * Where each build gets its values:
 *
 *   npx expo start / npm run apk   →   .env, then .env.local, then the shell
 *   eas build (expo.dev)           →   the EAS environment named in the build
 *                                      profile (eas.json → environment), which
 *                                      for `preview` and `production` is
 *                                      "production": eas env:list --environment production
 *
 * `eas env:pull --environment production` writes the EAS values into a local
 * `.env.local`, which is the simplest way to make the two match.
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import googleOAuth from "./google-oauth-config.cjs";

/** The Web client a build without EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID requests an ID token for. */
export const DEFAULT_GOOGLE_WEB_CLIENT_ID = googleOAuth.DEFAULT_GOOGLE_WEB_CLIENT_ID;
const { inspectGoogleOAuth } = googleOAuth;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, "..");

/** Variables without which the app cannot reach its backend at all. */
export const REQUIRED = [
  "EXPO_PUBLIC_SUPABASE_URL",
  "EXPO_PUBLIC_SUPABASE_ANON_KEY",
  "EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY",
];

/** The hostname this app shipped on before https://whi-sper.me. */
const RETIRED_PUBLIC_HOST = "whisper-anonymous.vercel.app";

/** Values that look like they were never filled in. */
const PLACEHOLDERS = [
  "your-project",
  "your-anon-key",
  "xxxx",
  "changeme",
  "example.com",
  "missing-anon-key",
];

/** Every `process.env.EXPO_PUBLIC_*` the app reads, sorted. */
export function referencedVariables(root = DEFAULT_ROOT) {
  const sources = ["app", "lib", "components", "screens"];
  const found = new Set();
  const walk = (dir) => {
    for (const entry of readDirSafe(path.join(root, dir))) {
      const full = path.join(root, dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
        walk(path.join(dir, entry.name));
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        const text = readFileSync(full, "utf8");
        for (const match of text.matchAll(/process\.env\.(EXPO_PUBLIC_[A-Z0-9_]+)/g)) {
          found.add(match[1]);
        }
      }
    }
  };
  for (const source of sources) walk(source);
  return [...found].sort();
}

function readDirSafe(dir) {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/** Minimal dotenv parsing: `KEY=value`, optional quotes, `export` prefix. */
export function parseDotEnv(text) {
  const values = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    values[match[1]] = value;
  }
  return values;
}

/** `.env` then `.env.local` then the real environment (process wins). */
export function resolveEnvironment(root = DEFAULT_ROOT, processEnv = process.env) {
  const files = [".env", ".env.local"]
    .map((name) => path.join(root, name))
    .filter((file) => existsSync(file))
    .map((file) => parseDotEnv(readFileSync(file, "utf8")));
  const merged = Object.assign({}, ...files);
  for (const [key, value] of Object.entries(processEnv)) {
    if (value !== undefined) merged[key] = value;
  }
  return { values: merged, files: files.length };
}

/** The role claim of a Supabase JWT, or null if it is not one. */
export function jwtRole(token) {
  const parts = String(token || "").split(".");
  if (parts.length < 2 || !parts[0].startsWith("eyJ")) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return typeof payload?.role === "string" ? payload.role : null;
  } catch {
    return null;
  }
}

/** Problems that must stop a build, and warnings worth reading. */
export function inspect(values) {
  const problems = [];
  const warnings = [];

  for (const name of REQUIRED) {
    if (!values[name]) problems.push(`${name} is not set — the app would ship its localhost fallback.`);
  }

  const supabaseUrl = values.EXPO_PUBLIC_SUPABASE_URL;
  if (supabaseUrl && !/^https?:\/\/[^\s]+$/.test(supabaseUrl)) {
    problems.push(`EXPO_PUBLIC_SUPABASE_URL is not a URL: ${supabaseUrl}`);
  }
  if (supabaseUrl && supabaseUrl.includes("localhost")) {
    problems.push("EXPO_PUBLIC_SUPABASE_URL points at localhost — unreachable from a phone.");
  }

  const anon = values.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (anon && anon !== "missing-anon-key") {
    const role = jwtRole(anon);
    if (role === "service_role") {
      problems.push(
        "EXPO_PUBLIC_SUPABASE_ANON_KEY is a service_role key — it bypasses every RLS policy and would be readable in the APK. Use the anon key."
      );
    } else if (role === null) {
      problems.push("EXPO_PUBLIC_SUPABASE_ANON_KEY is not a JWT — check you copied the anon key.");
    } else if (role !== "anon") {
      warnings.push(`EXPO_PUBLIC_SUPABASE_ANON_KEY has role "${role}" (expected "anon").`);
    }
  }

  const paystack = (values.EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY || "").trim();
  if (paystack) {
    if (/^sk_/.test(paystack)) {
      problems.push("EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY is a secret key (sk_…) — use the public key (pk_…).");
    } else if (!/^pk_/.test(paystack)) {
      warnings.push("EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY does not start with pk_ — check it.");
    }
  }

  /* A build that still points at the retired hostname will keep minting old
     links for its whole life: EXPO_PUBLIC_* values are inlined into the bundle
     and cannot be corrected by a server-side change. Warn loudly; do not block,
     because the API base may legitimately stay on the legacy host while older
     installs are in the field. */
  for (const name of ["EXPO_PUBLIC_SITE_URL", "EXPO_PUBLIC_API_BASE_URL", "EXPO_PUBLIC_API_URL"]) {
    const value = (values[name] || "").trim();
    if (!value) continue;
    let host = "";
    try {
      host = new URL(value).hostname.toLowerCase();
    } catch {
      warnings.push(`${name} is not a URL: ${value}`);
      continue;
    }
    if (host === RETIRED_PUBLIC_HOST) {
      warnings.push(
        `${name} still points at the retired ${RETIRED_PUBLIC_HOST} — this build would mint old-domain links. Use https://whi-sper.me.`
      );
    }
  }

  for (const [name, value] of Object.entries(values)) {
    if (!name.startsWith("EXPO_PUBLIC_") || !value) continue;
    if (PLACEHOLDERS.some((token) => value.toLowerCase().includes(token))) {
      warnings.push(`${name} still looks like a placeholder (${value}).`);
    }
  }

  return { problems, warnings };
}

/**
 * Native Google Sign-In is the only Android Google door. The rules themselves
 * live in scripts/google-oauth-config.cjs so that `npm run check:env`, the
 * prebuild every EAS build runs, and the tests all apply the same ones; this
 * wrapper only supplies the files.
 */
export function inspectGoogleServices(root = DEFAULT_ROOT, values = {}) {
  const file = path.join(root, "google-services.json");
  if (!existsSync(file)) {
    return {
      problems: [
        "google-services.json is missing — native Google Sign-In requires the Firebase configuration for this Android app.",
      ],
      warnings: [],
    };
  }

  let config;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    return {
      problems: [`google-services.json is not valid JSON: ${error instanceof Error ? error.message : error}`],
      warnings: [],
    };
  }

  let expectedPackage = null;
  try {
    expectedPackage = JSON.parse(readFileSync(path.join(root, "app.json"), "utf8"))?.expo?.android?.package ?? null;
  } catch {
    expectedPackage = null;
  }

  return inspectGoogleOAuth({
    googleServices: config,
    expectedPackage: expectedPackage ? String(expectedPackage) : null,
    webClientId: values.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
  });
}

/** Names the app reads, in three buckets, for reporting. */
export function audit(root = DEFAULT_ROOT, processEnv = process.env) {
  const { values, files } = resolveEnvironment(root, processEnv);
  const referenced = referencedVariables(root);
  const required = referenced.filter((name) => REQUIRED.includes(name));
  const optional = referenced.filter((name) => !REQUIRED.includes(name));
  const missingRequired = required.filter((name) => !values[name]);
  const missingOptional = optional.filter((name) => !values[name]);
  const { problems, warnings } = inspect(values);
  const google = inspectGoogleServices(root, values);
  problems.push(...google.problems);
  warnings.push(...google.warnings);
  return {
    files,
    referenced,
    values,
    required,
    optional,
    missingRequired,
    missingOptional,
    problems,
    warnings,
  };
}

function main() {
  const strict = process.argv.includes("--strict");
  const result = audit();
  const line = (status, text) => console.log(`  ${status} ${text}`);

  console.log(
    `\nEnvironment check  (${result.files ? `${result.files} dotenv file(s) + shell` : "shell only"}, ${result.referenced.length} variables read by the app)\n`
  );

  console.log("Required:");
  for (const name of result.required) {
    const value = result.values[name];
    if (!value) line("✖", `${name} — missing`);
    else if (name === "EXPO_PUBLIC_SUPABASE_ANON_KEY") {
      const role = jwtRole(value);
      line(role === "anon" ? "✔" : "▲", `${name} — role "${role ?? "unknown"}"`);
    } else {
      line("✔", `${name} — ${value.length > 42 ? `${value.slice(0, 24)}… (${value.length} chars)` : value}`);
    }
  }

  console.log("\nOptional (each has a built-in default, but the APK only matches your dev run if both get the same values):");
  for (const name of result.optional) {
    line(result.values[name] ? "✔" : "·", `${name}${result.values[name] ? "" : " — unset, using the app's default"}`);
  }

  if (result.warnings.length) {
    console.log("");
    for (const warning of result.warnings) line("▲", warning);
  }

  const failed = result.problems.length > 0 || (strict && result.missingOptional.length > 0);
  if (result.problems.length) {
    console.log("");
    for (const problem of result.problems) line("✖", problem);
  }

  if (failed) {
    console.log(
      "\n✖ Fix the values above before building.\n" +
        "  Local build:  put them in whisper-native/.env\n" +
        "  Cloud build:  eas env:create --environment production --visibility plaintext --name <NAME> --value <value>\n" +
        "                (or pull the cloud set locally: eas env:pull --environment production)\n" +
        "  Note: a variable with *secret* visibility cannot be read while the app config is\n" +
        "  resolved or inlined into the bundle — EXPO_PUBLIC_* values must be plaintext or sensitive.\n"
    );
    process.exit(1);
  }

  if (result.missingOptional.length && !strict) {
    console.log(
      `\n· ${result.missingOptional.length} optional variable(s) unset — fine for a working app, but set them the same way on EAS if you want the APK to match your dev run exactly.`
    );
  }
  console.log("\n✔ The environment this build will use has everything the app reads.\n");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
