#!/usr/bin/env node
/**
 * Verifies a built Whisper APK without a phone, Android Studio or aapt.
 *
 *   npm run verify:apk -- android/app/build/outputs/apk/release/app-release.apk
 *
 * It reads the APK as a ZIP (no dependencies) and answers the questions that
 * actually decide whether the file installs and runs:
 *
 *   1. Is a JS bundle inside it? A release APK without
 *      `assets/index.android.bundle` launches and dies — the classic
 *      "app has stopped" after installing a build.
 *   2. Which CPU architectures are inside? Android 8+ phones need arm64-v8a
 *      and/or armeabi-v7a; x86/x86_64 are emulator-only and only add size.
 *   3. Is the WebRTC library there (calls) and is Hermes the engine?
 *   4. Are the native libraries 16 KB page aligned (Android 15 / Play)? The
 *      ELF-internal half of that requirement needs the NDK's script; this is
 *      the packaging half, which is the half a build can get wrong silently.
 *   5. Is it signed (v1/v2), so `adb install` / tapping the file works?
 *   6. Does the manifest declare minSdk ≤ 26 (Android 8) — read from the binary
 *      XML when possible, skipped with a note when not.
 *   7. Is the source art that must never ship (`img_2026*.jpg`) absent?
 *   8. Does the bundle leak a *secret* credential? The Supabase anon key and
 *      the Paystack public key belong in the APK (the client cannot talk to
 *      those services without them, and anyone can unzip an APK), but a
 *      service-role key (`"role":"service_role"`), a Paystack secret key
 *      (`sk_…`) or a bundled `.env` never does.
 *
 * Exit code is 1 when something that breaks installation or launch is found.
 */

import { closeSync, openSync, readSync, statSync } from "node:fs";
import path from "node:path";
import { inflateRawSync } from "node:zlib";

const HERMES_MAGIC = [0xc6, 0x1f, 0xbc, 0x03, 0xc1, 0x03, 0x19, 0x1f];
const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;

const problems = [];
const warnings = [];
const notes = [];

function fail(message) {
  problems.push(message);
}

function warn(message) {
  warnings.push(message);
}

function human(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} kB`;
  return `${bytes} B`;
}

/* ------------------------------------------------------------------ ZIP --- */

function readAt(fd, offset, length) {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const read = readSync(fd, buffer, filled, length - filled, offset + filled);
    if (read <= 0) break;
    filled += read;
  }
  return buffer.subarray(0, filled);
}

function readEntries(fd, size) {
  const tailLength = Math.min(size, 65_557);
  const tail = readAt(fd, size - tailLength, tailLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i -= 1) {
    if (tail.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("no ZIP end-of-central-directory record — this is not an APK/ZIP file");

  const entryCount = tail.readUInt16LE(eocd + 10);
  const centralSize = tail.readUInt32LE(eocd + 12);
  const centralOffset = tail.readUInt32LE(eocd + 16);
  if (centralOffset === 0xffffffff || entryCount === 0xffff) {
    throw new Error("ZIP64 archive — APKs this large are out of scope for this checker");
  }

  const central = readAt(fd, centralOffset, centralSize);
  const entries = [];
  let cursor = 0;
  for (let i = 0; i < entryCount && cursor + 46 <= central.length; i += 1) {
    if (central.readUInt32LE(cursor) !== CENTRAL_SIGNATURE) break;
    const method = central.readUInt16LE(cursor + 10);
    const crc = central.readUInt32LE(cursor + 16);
    const compressedSize = central.readUInt32LE(cursor + 20);
    const uncompressedSize = central.readUInt32LE(cursor + 24);
    const nameLength = central.readUInt16LE(cursor + 28);
    const extraLength = central.readUInt16LE(cursor + 30);
    const commentLength = central.readUInt16LE(cursor + 32);
    const localOffset = central.readUInt32LE(cursor + 42);
    const name = central.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    entries.push({ name, method, crc, compressedSize, uncompressedSize, localOffset });
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

/** Where an entry's payload actually begins in the file. This is the offset
 *  `zipalign` moves entries to, and therefore the one the loader sees when it
 *  mmaps an uncompressed `.so` straight out of the APK. */
function dataOffsetOf(fd, entry) {
  const header = readAt(fd, entry.localOffset, 30);
  const nameLength = header.readUInt16LE(26);
  const extraLength = header.readUInt16LE(28);
  return entry.localOffset + 30 + nameLength + extraLength;
}

function extract(fd, entry) {
  const dataStart = dataOffsetOf(fd, entry);
  const raw = readAt(fd, dataStart, entry.compressedSize);
  if (entry.method === 0) return raw;
  if (entry.method === 8) return inflateRawSync(raw);
  return Buffer.alloc(0);
}

/* ------------------------------------------------- binary AndroidManifest --- */

/** Minimal AXML reader: enough to pull minSdkVersion / targetSdkVersion out. */
function readSdkLevels(manifest) {
  if (manifest.length < 8 || manifest.readUInt16LE(0) !== 0x0003) return null;
  const stringPool = (() => {
    let offset = 8;
    while (offset + 8 <= manifest.length) {
      const type = manifest.readUInt16LE(offset);
      const headerSize = manifest.readUInt16LE(offset + 2);
      const chunkSize = manifest.readUInt32LE(offset + 4);
      if (type === 0x0001) {
        const count = manifest.readUInt32LE(offset + 8);
        const flags = manifest.readUInt32LE(offset + 16);
        const stringsStart = manifest.readUInt32LE(offset + 20);
        const utf8 = (flags & (1 << 8)) !== 0;
        const offsets = [];
        for (let i = 0; i < count; i += 1) offsets.push(manifest.readUInt32LE(offset + 28 + i * 4));
        /* `stringsStart` is measured from the start of the string pool chunk. */
        const base = offset + stringsStart;
        return {
          get(index) {
            if (index < 0 || index >= offsets.length) return "";
            const start = base + offsets[index];
            if (utf8) {
              const length = manifest[start + 1];
              return manifest.toString("utf8", start + 2, start + 2 + length).replace(/\0$/, "");
            }
            const length = manifest.readUInt16LE(start);
            return manifest.toString("utf16le", start + 2, start + 2 + length * 2);
          },
        };
      }
      if (chunkSize <= 0) break;
      offset += chunkSize;
    }
    return null;
  })();

  if (!stringPool) return null;

  // Resource ids: 0x0101020c minSdkVersion, 0x01010270 targetSdkVersion.
  const RESOURCE_NAMES = { 0x0101020c: "minSdkVersion", 0x01010270: "targetSdkVersion" };
  const result = {};

  let offset = 8;
  while (offset + 8 <= manifest.length) {
    const type = manifest.readUInt16LE(offset);
    const headerSize = manifest.readUInt16LE(offset + 2);
    const chunkSize = manifest.readUInt32LE(offset + 4);
    if (chunkSize <= 0) break;

    if (type === 0x0102 /* START_ELEMENT */) {
      const name = stringPool.get(manifest.readUInt32LE(offset + 20));
      const attributeStart = manifest.readUInt16LE(offset + 24);
      const attributeCount = manifest.readUInt16LE(offset + 28);
      /* Attributes begin at the start of the node extension + attributeStart. */
      const attributesStart = offset + 16 + attributeStart;
      if (name === "uses-sdk") {
        for (let i = 0; i < attributeCount; i += 1) {
          const attribute = attributesStart + i * 20;
          if (attribute + 20 > manifest.length) break;
          const key = stringPool.get(manifest.readUInt32LE(attribute + 4));
          const rawValue = manifest.readUInt32LE(attribute + 8);
          const dataType = manifest[attribute + 15];
          if (RESOURCE_NAMES[rawValue] === undefined) continue;
          if (dataType !== 0x10 /* INT_DEC */) continue;
          result[RESOURCE_NAMES[rawValue]] = manifest.readUInt32LE(attribute + 16);
          if (key === "") continue;
        }
      }
    }
    offset += chunkSize;
  }

  return Object.keys(result).length ? result : null;
}

/* ------------------------------------------------------------------ main --- */

const target = process.argv[2] || "android/app/build/outputs/apk/release/app-release.apk";
const apkPath = path.resolve(process.cwd(), target);

const fd = (() => {
  try {
    return openSync(apkPath, "r");
  } catch {
    console.error(`✖ No APK at ${apkPath}`);
    console.error("  Build one with `npm run apk`, or pass the path to an existing file.");
    process.exit(1);
  }
})();

const size = statSync(apkPath).size;
console.log(`\nAPK: ${apkPath}`);
console.log(`Size: ${human(size)}\n`);

let entries;
try {
  entries = readEntries(fd, size);
} catch (error) {
  console.error(`✖ ${error.message}`);
  process.exit(1);
}

const buckets = new Map();
for (const entry of entries) {
  const key =
    entry.name.endsWith(".dex")
      ? "dex (Java/Kotlin)"
      : entry.name.startsWith("lib/")
        ? "lib (native)"
        : entry.name.startsWith("assets/")
          ? "assets"
          : entry.name.startsWith("res/")
            ? "res"
            : entry.name.startsWith("META-INF/")
              ? "META-INF"
              : entry.name === "resources.arsc"
                ? "resources.arsc"
                : "other";
  buckets.set(key, (buckets.get(key) ?? 0) + entry.uncompressedSize);
}

console.log("Contents:");
for (const [key, bytes] of [...buckets.entries()].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${key.padEnd(18)} ${human(bytes).padStart(9)}`);
}
console.log("");

/* 1. The JS bundle — the difference between an app and a crash. */
const bundle = entries.find((entry) => entry.name === "assets/index.android.bundle");
let bundleBytes = null;
if (!bundle) {
  fail(
    "assets/index.android.bundle is missing: this APK has no JavaScript to run and will die on launch (\"app has stopped\"). Rebuild with `npm run apk`."
  );
} else {
  const head = extract(fd, bundle).subarray(0, 8);
  const isHermes = HERMES_MAGIC.every((byte, index) => head[index] === byte);
  notes.push(
    `JS bundle present: ${human(bundle.uncompressedSize)} ${isHermes ? "Hermes bytecode" : "plain JS"} (${head.toString("hex")})`
  );
  if (!isHermes) {
    warn("The bundle is not Hermes bytecode — Hermes is enabled in gradle.properties; check the build output.");
  }
  bundleBytes = extract(fd, bundle);
  scanCredentials(bundleBytes);
}

/* 2. Which phones can run it. */
const abis = new Set();
for (const entry of entries) {
  const match = entry.name.match(/^lib\/([^/]+)\//);
  if (match) abis.add(match[1]);
}
const arm = [...abis].filter((abi) => abi.startsWith("arm"));
const emulator = [...abis].filter((abi) => abi.startsWith("x86"));
notes.push(`Native ABIs: ${[...abis].sort().join(", ") || "none"}`);
if (!arm.length) {
  fail("No ARM native libraries: the APK cannot install on a phone (only emulator ABIs are present).");
}
if (arm.includes("armeabi-v7a") && arm.includes("arm64-v8a")) {
  notes.push("Both 32-bit and 64-bit ARM are present — every Android 8+ phone is covered.");
} else if (arm.length === 1) {
  warn(
    `Only ${arm[0]} is present. 32-bit-only phones (or 64-bit-only, for armeabi-v7a) will refuse to install. Set reactNativeArchitectures=arm64-v8a,armeabi-v7a for a universal APK.`
  );
}
if (emulator.length) {
  notes.push(`Emulator ABIs included (${emulator.join(", ")}) — these only add size for phone installs.`);
}

const libNames = entries.filter((entry) => entry.name.startsWith("lib/")).map((entry) => path.basename(entry.name));
const hasWebrtc = libNames.some((name) => name.includes("jingle") || name.includes("webrtc"));
if (!hasWebrtc) {
  warn("No WebRTC native library found — voice calls will not start in this build.");
}
if (!libNames.some((name) => name.includes("hermes"))) {
  warn("No Hermes native library found — the JS engine may not match the bundle format.");
}

/* 3. Signature, so the file installs. */
const hasV1 = entries.some((entry) => /^META-INF\/.*\.(RSA|DSA|EC)$/i.test(entry.name));
const tailStart = Math.max(0, size - 2 * 1024 * 1024);
const signingBlock = readAt(fd, tailStart, size - tailStart).includes(Buffer.from("APK Sig Block 42"));
if (hasV1 || signingBlock) {
  notes.push(`Signed: ${[hasV1 ? "v1 (JAR)" : null, signingBlock ? "v2/v3 (APK Signing Block)" : null].filter(Boolean).join(" + ")}`);
} else {
  warn("No APK signature block found — `adb install` will refuse this file.");
}

/* 3b. 16 KB page alignment of the native libraries.
 *
 * Android 15 added devices with 16 KB memory pages, and Google Play requires
 * every app to support them. Two separate things have to be true and this
 * checker can only see one of them:
 *
 *   - IN THE APK: when native libraries are stored *uncompressed*
 *     (`expo.useLegacyPackaging=false`, i.e. WHISPER_UNCOMPRESSED_LIBS=1 —
 *     what the Play profile builds), the loader maps them directly out of the
 *     file, so each `.so` must start on a 16 KB boundary. `zipalign -P 16`
 *     produces that; a plain 4 KB `zipalign` does not.
 *   - INSIDE THE ELF: the library's own LOAD segments must declare 16 KB
 *     alignment. That is a property of how the `.so` was linked and cannot be
 *     read from the ZIP directory — use the NDK's `check_elf_alignment.sh`
 *     (or `llvm-objdump -p <lib>.so | grep LOAD`) when you need to prove it.
 *
 * A misaligned uncompressed library is a hard failure: on a 16 KB-page device
 * the app either refuses to load the library or dies in it. Libraries stored
 * compressed are extracted at install time, so this offset does not apply to
 * them — and that is exactly why the Play profile stops compressing them. */
const nativeLibs = entries.filter((entry) => /^lib\/[^/]+\/.+\.so$/.test(entry.name));
if (nativeLibs.length) {
  const PAGE_16K = 16 * 1024;
  const PAGE_4K = 4 * 1024;
  const stored = nativeLibs.filter((entry) => entry.method === 0);
  const misaligned = [];
  const misaligned4 = [];
  for (const entry of stored) {
    const offset = dataOffsetOf(fd, entry);
    if (offset % PAGE_4K !== 0) misaligned4.push(`${entry.name} @ ${offset}`);
    else if (offset % PAGE_16K !== 0) misaligned.push(`${entry.name} @ ${offset}`);
  }
  if (!stored.length) {
    notes.push(
      `Native libraries are compressed (legacy packaging): ${nativeLibs.length} .so entries. APK offset alignment does not apply to them, ` +
        "but the Play profile builds them uncompressed (WHISPER_UNCOMPRESSED_LIBS=1) — and their ELF segments must still be 16 KB aligned for Android 15 devices."
    );
  } else if (misaligned4.length) {
    fail(
      `Native libraries are not even 4 KB aligned in the APK (${misaligned4.slice(0, 3).join(", ")}). ` +
        "The archive was not zipaligned; the loader cannot map these libraries on any device."
    );
  } else if (misaligned.length) {
    fail(
      `Native libraries are stored uncompressed but not 16 KB aligned (${misaligned.slice(0, 3).join(", ")}` +
        `${misaligned.length > 3 ? `, +${misaligned.length - 3} more` : ""}). ` +
        "Android 15's 16 KB-page devices and Google Play both require it. Fix the packaging with " +
        "`zipalign -P 16 -f -v 4 app-release.apk app-release-aligned.apk`, and keep AGP 8.5+ so the bundle build zipaligns to 16 KB itself."
    );
  } else {
    notes.push(
      `16 KB page alignment: ${stored.length}/${nativeLibs.length} native libraries stored uncompressed and 16 KB aligned` +
        `${nativeLibs.length > stored.length ? ` (${nativeLibs.length - stored.length} compressed)` : ""}`
    );
  }
}

/* 4. minSdk / targetSdk, straight from the binary manifest. */
const manifestEntry = entries.find((entry) => entry.name === "AndroidManifest.xml");
if (manifestEntry) {
  let levels = null;
  try {
    levels = readSdkLevels(extract(fd, manifestEntry));
  } catch {
    levels = null;
  }
  if (levels?.minSdkVersion) {
    notes.push(`minSdkVersion ${levels.minSdkVersion}${levels.targetSdkVersion ? `, targetSdkVersion ${levels.targetSdkVersion}` : ""}`);
    if (levels.minSdkVersion > 26) {
      fail(`minSdkVersion ${levels.minSdkVersion} excludes Android 8 (API 26) phones — it must be 24 or 26.`);
    }
  } else {
    notes.push(
      "Could not read minSdkVersion from the binary manifest (optional check). Use `aapt2 dump badging <apk> | head -3` if you need it."
    );
  }
}


/* ------------------------------------------------- credentials -------------- */

/** Decodes the payload of every JWT-looking string in a buffer. Hermes stores
 *  string literals as plain UTF-8, so a byte scan finds them. */
function findJwtRoles(buffer) {
  const text = buffer.toString("latin1");
  const roles = [];
  for (const match of text.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.(eyJ[A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]{0,}/g)) {
    try {
      const payload = JSON.parse(Buffer.from(match[1], "base64url").toString("utf8"));
      if (payload && typeof payload.role === "string") roles.push(payload.role);
    } catch {
      /* not a decodable JWT — ignore */
    }
  }
  return [...new Set(roles)];
}

/** Secrets that must never reach a phone, whatever the build tooling does. */
function scanCredentials(bundle) {
  if (!bundle?.length) return;

  for (const role of findJwtRoles(bundle)) {
    if (role === "service_role") {
      fail(
        "The JS bundle contains a Supabase 'service_role' key — that key bypasses every RLS policy. " +
          "Anyone can unzip an APK and read it. Replace EXPO_PUBLIC_SUPABASE_ANON_KEY with the anon key and " +
          "keep the service-role key on the server (it belongs in the Next.js deployment's env, never in EXPO_PUBLIC_*)."
      );
    } else {
      notes.push(`Supabase key in the bundle has role "${role}" — the public key, as expected`);
    }
  }

  const paystackSecret = bundle.toString("latin1").match(/\bsk_(?:live|test)_[A-Za-z0-9]{8,}/);
  if (paystackSecret) {
    fail(
      "The JS bundle contains a Paystack secret key (sk_…) — the server-side key. " +
        "Use the public key (pk_…) in EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY and keep sk_ on the server."
    );
  }

  for (const marker of ["SUPABASE_SERVICE_ROLE_KEY", "PAYSTACK_SECRET_KEY", "CLOUDINARY_API_SECRET"]) {
    if (bundle.toString("latin1").includes(marker)) {
      warn(`The bundle mentions ${marker} — check that it is a variable *name* in code, not a value that was inlined.`);
    }
  }
}

/* 5. Nothing that should never ship. */
// Metro copies a required image into the bundler's asset dir, and AAPT2 then
// files it as a *resource* (`res/drawable-mdpi/img_2026….jpg`) rather than under
// `assets/`, so match the name anywhere in the archive.
// `img_2026…` is how the uploaded launch art is named, but a render or a pasted
// screenshot arrives named after its own date (`20260928_113100.png`) and slipped
// past the original pattern. The icon's own source is covered by name too.
const stowaways = entries.filter((entry) =>
  /(img_2026.*|2026\d{4}_\d+|icon-source)\.(jpe?g|png|webp)$/i.test(entry.name)
);
if (stowaways.length) {
  warn(`Source art is bundled (${stowaways.map((entry) => entry.name).join(", ")}) — check assetBundlePatterns in app.json and image fallbacks in the code.`);
}
const dotenv = entries.filter((entry) => /(^|\/)\.env(\.|$)/.test(entry.name));
if (dotenv.length) {
  fail(`An environment file was packaged (${dotenv.map((entry) => entry.name).join(", ")}) — delete it and rebuild.`);
}

if (entries.some((entry) => entry.name === "classes.dex")) {
  notes.push(`Dex files: ${entries.filter((entry) => entry.name.endsWith(".dex")).length}`);
} else {
  fail("No classes.dex — this is not a valid application APK.");
}

closeSync(fd);

console.log("Checks:");
for (const note of notes) console.log(`  ✔ ${note}`);
for (const warning of warnings) console.log(`  ▲ ${warning}`);
for (const problem of problems) console.log(`  ✖ ${problem}`);

if (problems.length) {
  console.log(`\n✖ ${problems.length} problem(s) that would break install/launch.\n`);
  process.exit(1);
}
console.log(`\n✔ This APK should install and launch on Android 8+ phones.${warnings.length ? " (warnings above)" : ""}\n`);
