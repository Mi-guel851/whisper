import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";

/**
 * THE APK VERIFIER'S 16 KB CHECK, PROVEN ON SYNTHETIC ARCHIVES.
 *
 * Android 15 runs on devices with 16 KB memory pages, and Google Play requires
 * every app to support them. When native libraries are stored *uncompressed*
 * (the Play profile: `WHISPER_UNCOMPRESSED_LIBS=1` → `expo.useLegacyPackaging=
 * false`) the loader maps them straight out of the APK, so each `.so` must
 * begin on a 16 KB boundary — `zipalign -P 16`, not the default 4 KB pass.
 *
 * That is a silent, build-time-only property: nothing about the app looks wrong
 * until a 16 KB device refuses to load a library. `scripts/verify-apk.mjs` now
 * reads it out of the ZIP directory, and these tests build real archives — with
 * a real central directory and real local headers — to prove both the success
 * and the failure path. No Android tooling required.
 */

const SCRIPT = new URL("../scripts/verify-apk.mjs", import.meta.url).pathname;
const HERMES_MAGIC = Buffer.from([0xc6, 0x1f, 0xbc, 0x03, 0xc1, 0x03, 0x19, 0x1f]);

/* ------------------------------------------------------------- zip writer --- */

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let value = i;
    for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    table[i] = value;
  }
  return table;
})();

function crc32(buffer) {
  let crc = -1;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

/** Alignment padding the way `zipalign` writes it (an EXTRA field). */
function paddingExtra(length) {
  if (length <= 0) return Buffer.alloc(0);
  const extra = Buffer.alloc(length, 0);
  extra.writeUInt16LE(0xd935, 0); // the id zipalign uses for page alignment
  extra.writeUInt16LE(length - 4, 2);
  return extra;
}

/**
 * Writes a ZIP with the exact structure of an APK: local headers, a central
 * directory, an end-of-central-directory record. `alignTo` pads the local extra
 * field so the payload lands on that boundary — this is the knob under test.
 */
function writeApk(file, entries) {
  const locals = [];
  const offsetOf = [];
  let cursor = 0;

  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const raw = entry.data;
    const method = entry.store === false ? 8 : 0;
    const payload = method === 8 ? deflateRawSync(raw) : raw;
    const crc = crc32(raw);

    let extra = Buffer.alloc(0);
    if (entry.alignTo) {
      const unaligned = cursor + 30 + name.length;
      extra = paddingExtra((entry.alignTo - (unaligned % entry.alignTo)) % entry.alignTo);
    }

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(payload.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(extra.length, 28);

    offsetOf.push(cursor);
    locals.push(local, name, extra, payload, { name, method, crc, payload, raw });
    cursor += 30 + name.length + extra.length + payload.length;
  }

  const centralParts = [];
  let centralSize = 0;
  entries.forEach((entry, index) => {
    const group = locals[index * 5 + 4];
    const name = Buffer.from(group.name, "utf8");
    const header = Buffer.alloc(46);
    header.writeUInt32LE(0x02014b50, 0);
    header.writeUInt16LE(20, 4);
    header.writeUInt16LE(20, 6);
    header.writeUInt16LE(group.method, 10);
    header.writeUInt32LE(group.crc, 16);
    header.writeUInt32LE(group.payload.length, 20);
    header.writeUInt32LE(group.raw.length, 24);
    header.writeUInt16LE(name.length, 28);
    header.writeUInt32LE(offsetOf[index], 42);
    centralParts.push(header, name);
    centralSize += 46 + name.length;
  });

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(cursor, 16);

  writeFileSync(file, Buffer.concat([...locals.filter((part) => Buffer.isBuffer(part)), ...centralParts, eocd]));
}

/* ------------------------------------------------------- the archive under --- */

const BUNDLE = Buffer.concat([HERMES_MAGIC, Buffer.alloc(256, 7)]);
const DEX = Buffer.alloc(512, 1);

function apkEntries({ alignTo, compressed = false }) {
  return [
    { name: "classes.dex", data: DEX },
    { name: "assets/index.android.bundle", data: BUNDLE },
    { name: "META-INF/CERT.RSA", data: Buffer.alloc(64, 9) },
    {
      name: "lib/arm64-v8a/libhermes.so",
      data: Buffer.alloc(4096, 2),
      store: !compressed,
      alignTo: compressed ? undefined : alignTo,
    },
    {
      name: "lib/arm64-v8a/libjingle_peerconnection_so.so",
      data: Buffer.alloc(4096, 3),
      store: !compressed,
      alignTo: compressed ? undefined : alignTo,
    },
  ];
}

function runVerifier(entries, options = {}) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "whisper-apk-"));
  const file = path.join(directory, "app-release.apk");
  writeApk(file, entries);
  try {
    const stdout = execFileSync(process.execPath, [SCRIPT, file], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, stdout };
  } catch (error) {
    return { status: error.status ?? 1, stdout: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

/* ------------------------------------------------------------------ tests --- */

test("uncompressed libraries on a 16 KB boundary pass the alignment check", () => {
  const { status, stdout } = runVerifier(apkEntries({ alignTo: 16 * 1024 }));
  assert.match(stdout, /16 KB page alignment: 2\/2 native libraries stored uncompressed and 16 KB aligned/);
  assert.doesNotMatch(stdout, /not 16 KB aligned/);
  assert.equal(status, 0, "a 16 KB-aligned archive must pass the whole verifier");
});

test("the old 4 KB zipalign is caught, not accepted", () => {
  /* Exactly the regression this check exists for: `zipalign -p 4` (or a
     toolchain that never zipaligned the libraries) leaves them aligned to the
     legacy page size only, which looks perfectly healthy everywhere except on
     the hardware that matters. */
  const { status, stdout } = runVerifier(apkEntries({ alignTo: 4 * 1024 }));
  assert.match(stdout, /stored uncompressed but not 16 KB aligned/);
  assert.match(stdout, /zipalign -P 16/);
  assert.equal(status, 1, "a 16 KB device would refuse to load this build");
});

test("an unsalvageable archive is reported as such", () => {
  const entries = apkEntries({ alignTo: 4 * 1024 });
  /* Strip the alignment padding entirely: no boundary at all. */
  for (const entry of entries) delete entry.alignTo;
  const { status, stdout } = runVerifier(entries);
  assert.match(stdout, /not even 4 KB aligned/);
  assert.equal(status, 1);
});

test("compressed libraries are not falsely accused", () => {
  /* Legacy packaging compresses the libraries, and the loader extracts them at
     install time — the APK offset means nothing then. The verifier must say so
     rather than fail a sideloaded APK that is perfectly valid. */
  const { status, stdout } = runVerifier(apkEntries({ alignTo: 16 * 1024, compressed: true }));
  assert.match(stdout, /Native libraries are compressed \(legacy packaging\)/);
  assert.match(stdout, /ELF segments must still be 16 KB aligned/);
  assert.doesNotMatch(stdout, /not 16 KB aligned/);
  assert.equal(status, 0);
});

test("the alignment check is wired into the profile that needs it", async () => {
  const { readFileSync } = await import("node:fs");
  const eas = JSON.parse(readFileSync(new URL("../eas.json", import.meta.url), "utf8"));
  const plugin = readFileSync(new URL("../plugins/withWhisperAndroid.js", import.meta.url), "utf8");

  /* Play delivery is the build that must be 16 KB aligned — it is also the
     build that stops compressing the libraries. */
  assert.equal(eas.build.play.env.WHISPER_UNCOMPRESSED_LIBS, "1");
  assert.match(plugin, /value: process\.env\.WHISPER_UNCOMPRESSED_LIBS === "1" \? "false" : "true"/);
  /* And the APK profiles that are used for device testing keep them compressed,
     which keeps the sideloaded file small — the verifier explains the
     difference instead of failing it. */
  assert.notEqual(eas.build["production-apk"].env.WHISPER_UNCOMPRESSED_LIBS, "1");
  assert.notEqual(eas.build.production.env.WHISPER_UNCOMPRESSED_LIBS, "1");
});
