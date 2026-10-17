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

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, "..");

/** Variables without which the app cannot reach its backend at all. */
export const REQUIRED = [
  "EXPO_PUBLIC_SUPABASE_URL",
  "EXPO_PUBLIC_SUPABASE_ANON_KEY",
  "EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY",
];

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

  for (const [name, value] of Object.entries(values)) {
    if (!name.startsWith("EXPO_PUBLIC_") || !value) continue;
    if (PLACEHOLDERS.some((token) => value.toLowerCase().includes(token))) {
      warnings.push(`${name} still looks like a placeholder (${value}).`);
    }
  }

  return { problems, warnings };
}

/**
 * The Web (server) OAuth client `GoogleSignin.configure` uses as the ID-token
 * audience.
 *
 * Keep identical to `WEB_CLIENT_ID_FALLBACK` in `lib/googleAuth.ts`: this is the
 * value a build without `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` requests its Google
 * ID token for, and `tests/google-signin.test.mjs` fails if the two drift.
 *
 * An *Android* OAuth client (`client_type: 1`) must never be used here: the
 * token's `aud` would no longer be a Web client, and the native picker fails
 * with DEVELOPER_ERROR (status 10) before Supabase ever sees a token.
 */
export const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  "843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk.apps.googleusercontent.com";

/**
 * Native Google Sign-In is the only Android Google door, so a matching Android
 * OAuth client and signing SHA-1 are required before any APK/release build.
 */
export function inspectGoogleServices(root = DEFAULT_ROOT, values = {}) {
  const problems = [];
  const warnings = [];
  const file = path.join(root, "google-services.json");

  if (!existsSync(file)) {
    problems.push(
      "google-services.json is missing — native Google Sign-In requires the Firebase configuration for this Android app."
    );
    return { problems, warnings };
  }

  let config;
  try {
    config = JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    problems.push(`google-services.json is not valid JSON: ${error instanceof Error ? error.message : error}`);
    return { problems, warnings };
  }

  let appConfig;
  try {
    appConfig = JSON.parse(readFileSync(path.join(root, "app.json"), "utf8"))?.expo;
  } catch {
    appConfig = null;
  }

  const expectedPackage = appConfig?.android?.package ? String(appConfig.android.package) : null;
  const projectNumber = config?.project_info?.project_number ? String(config.project_info.project_number) : null;
  const clients = Array.isArray(config?.client) ? config.client : [];
  const client =
    clients.find((entry) => entry?.client_info?.android_client_info?.package_name === expectedPackage) ??
    clients[0] ??
    null;
  const actualPackage = client?.client_info?.android_client_info?.package_name ?? null;
  const packageName = expectedPackage ?? actualPackage;
  const oauthClients = Array.isArray(client?.oauth_client) ? client.oauth_client : [];

  if (!projectNumber) {
    problems.push("google-services.json has no project_info.project_number.");
  }
  if (!client) {
    problems.push(`google-services.json has no Android app entry for package ${packageName ?? "<unknown>"}.`);
  } else if (expectedPackage && actualPackage !== expectedPackage) {
    problems.push(
      `google-services.json names package ${actualPackage ?? "<missing>"}, but app.json builds ${expectedPackage}.`
    );
  }

  const androidClients = oauthClients.filter((entry) => entry?.client_type === 1);
  if (androidClients.length === 0) {
    problems.push(
      `google-services.json has no Android OAuth client (client_type: 1) for package ${packageName ?? "<package>"}. ` +
        "Create an Android OAuth client with this package and its signing SHA-1 fingerprint(s), then re-download " +
        "the file to whisper-native/google-services.json."
    );
  } else {
    const packageClients = androidClients.filter((entry) => entry?.android_info?.package_name === packageName);
    if (packageClients.length === 0) {
      problems.push(
        `The Android OAuth client does not name package ${packageName ?? "<package>"}; match the android.package in app.json.`
      );
    } else {
      const sameProjectClients = packageClients.filter(
        (entry) => String(entry?.client_id ?? "").split("-")[0] === projectNumber,
      );
      if (projectNumber && sameProjectClients.length === 0) {
        problems.push(
          `The Android OAuth client for ${packageName} does not belong to Firebase project ${projectNumber}. Create it in the same Google Cloud project and re-download google-services.json.`
        );
      }
      const hasSha1 = sameProjectClients.some((entry) =>
        /^[0-9a-f]{40}$/i.test(String(entry?.android_info?.certificate_hash ?? ""))
      );
      if (!hasSha1) {
        problems.push(
          `The Android OAuth client for ${packageName} has no valid 40-character SHA-1 certificate_hash in Firebase project ${projectNumber ?? "<unknown>"}. ` +
            "Register the debug, release/EAS, and Play App Signing fingerprints in Firebase/Google Cloud and re-download google-services.json."
        );
      }
    }
  }

  const webClientId = (values.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID || "").trim();
  const clientId = webClientId || DEFAULT_GOOGLE_WEB_CLIENT_ID;
  const source = webClientId ? "EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID" : "the built-in Web client default";
  const clientProject = clientId.split("-")[0];
  if (!/^\d+-[a-z0-9-]+\.apps\.googleusercontent\.com$/i.test(clientId)) {
    problems.push(`${source} is not a valid Google Web OAuth client ID (${clientId || "<empty>"}).`);
  }
  if (projectNumber && clientProject && projectNumber !== clientProject) {
    problems.push(
      `Google project mismatch: google-services.json is project ${projectNumber}, but ${source} belongs to project ${clientProject}. Use the Web client from the same Google Cloud project.`
    );
  }

  /* THE ORIGINAL DEVELOPER_ERROR: an Android client id in `webClientId`.
   *
   * `client_type: 1` entries are Android OAuth clients — their identity is the
   * package + signing certificate, not a callable audience. Asking the picker
   * for an ID token addressed to one of them is not a valid Google Sign-In
   * configuration; it fails with DEVELOPER_ERROR (10) at the account picker.
   * `client_type: 3` is the Web application client the ID token must be minted
   * for. The file lists every OAuth client in the Firebase project, so this
   * comparison is exact — no guessing from the id's shape. */
  const webClients = oauthClients.filter((entry) => entry?.client_type === 3);
  const androidClientIds = new Set(
    oauthClients.filter((entry) => entry?.client_type === 1).map((entry) => String(entry?.client_id ?? ""))
  );
  if (clientId && androidClientIds.has(clientId)) {
    problems.push(
      `${source} is the Android OAuth client ${clientId} (client_type: 1). \`webClientId\` must be a Web ` +
        "application client (client_type: 3) — Google would mint the ID token for an Android client and the " +
        "native picker fails with DEVELOPER_ERROR (10). Use the Web client from the same project " +
        `(${DEFAULT_GOOGLE_WEB_CLIENT_ID}).`
    );
  } else if (clientId && !webClients.some((entry) => String(entry?.client_id ?? "") === clientId)) {
    problems.push(
      `${source} (${clientId}) is not listed as a Web OAuth client (client_type: 3) in google-services.json ` +
        `(project ${projectNumber ?? "<unknown>"}). A Web client must exist in the same Google Cloud project and ` +
        "be exported into this file; re-download google-services.json from Firebase after creating/verifying it."
    );
  }

  return { problems, warnings };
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
