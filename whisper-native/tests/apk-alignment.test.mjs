import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { deflateRawSync } from "node:zlib";
import { resourceTable } from "./helpers/android-resource-table.mjs";

const require = createRequire(import.meta.url);
const rendererVersion = require("../plugins/notificationRendererVersion.js");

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
function writeApk(file, entries, signingBlock = Buffer.alloc(0)) {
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
  /* The APK Signing Block sits between the local entries and the central
     directory, and the EOCD's central-directory offset must point past it —
     exactly what a real signer rewrites. */
  eocd.writeUInt32LE(cursor + signingBlock.length, 16);

  writeFileSync(
    file,
    Buffer.concat([
      ...locals.filter((part) => Buffer.isBuffer(part)),
      signingBlock,
      ...centralParts,
      eocd,
    ]),
  );
}

/* ------------------------------------------- v2 signing block + fake certs --- */

const uint64 = (value) => {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(BigInt(value));
  return buffer;
};
const uint32 = (value) => {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32LE(value);
  return buffer;
};

/** Minimal DER writer — enough for a certificate and a PKCS#7 wrapper. */
function der(tag, ...parts) {
  const content = Buffer.concat(parts);
  if (content.length < 0x80) return Buffer.concat([Buffer.from([tag, content.length]), content]);
  const length = [];
  let remaining = content.length;
  while (remaining > 0) {
    length.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return Buffer.concat([Buffer.from([tag, 0x80 | length.length, ...length]), content]);
}

const OID = (...bytes) => der(0x06, Buffer.from(bytes));
const INTEGER = (value) => der(0x02, Buffer.from([value]));

const SIGNATURE_OID = OID(0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b);
const PKCS7_SIGNED_DATA_OID = OID(0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x07, 0x02);

/** X.509-shaped enough for the structural reader: version, serial, algorithm,
 *  issuer, validity, subject, SPKI. AlgorithmIdentifier is a SEQUENCE, as in a
 *  real certificate. The SHA-1 is over these bytes. */
const CERT_DER = der(
  0x30,
  der(
    0x30,
    der(0xa0, INTEGER(2)),
    INTEGER(1),
    der(0x30, SIGNATURE_OID),
    der(0x30, Buffer.alloc(0)),
    der(0x30, Buffer.alloc(0)),
    der(0x30, Buffer.alloc(0)),
    der(0x30, Buffer.alloc(0)),
  ),
  der(0x30, SIGNATURE_OID),
  der(0x03, Buffer.from([0x00, 0xde, 0xad, 0xbe, 0xef])),
);

/** PKCS#7 SignedData carrying `CERT_DER`, as META-INF/CERT.RSA does. */
const PKCS7_DER = der(
  0x30,
  PKCS7_SIGNED_DATA_OID,
  der(
    0xa0,
    der(
      0x30,
      INTEGER(1),
      der(0x31),
      der(0x30, PKCS7_SIGNED_DATA_OID),
      der(0xa0, CERT_DER),
    ),
  ),
);

/** A v2 APK Signing Block with one signer that carries `certificate`. */
function v2SigningBlock(certificate) {
  const certificates = Buffer.concat([uint64(certificate.length), certificate]);
  const signedData = Buffer.concat([
    uint64(0), // digests
    uint64(certificates.length),
    certificates,
    uint64(0), // additional attributes
  ]);
  const signer = Buffer.concat([
    uint64(signedData.length),
    signedData,
    uint64(0), // signatures
    uint64(0), // public key
  ]);
  const value = Buffer.concat([uint64(signer.length), signer]);
  const pair = Buffer.concat([uint32(0x7109871a), value]);
  const pairs = Buffer.concat([uint64(pair.length), pair]);
  const size = pairs.length + 8 + 16;
  return Buffer.concat([uint64(size), pairs, uint64(size), Buffer.from("APK Sig Block 42")]);
}

const sha1Of = (buffer) => createHash("sha1").update(buffer).digest("hex");

/** A google-services.json with one Android client for `hash`. */
const googleServices = (hash, packageName = "com.whisper.app") => ({
  project_info: { project_number: "843868218772", project_id: "whisper-8390a" },
  client: [
    {
      client_info: { android_client_info: { package_name: packageName } },
      oauth_client: [
        {
          client_id: "843868218772-6ale91nq9vju53khfr8gs10h1rggivqt.apps.googleusercontent.com",
          client_type: 1,
          android_info: { package_name: packageName, certificate_hash: hash },
        },
      ],
    },
  ],
});

/* ------------------------------------------------------- the archive under --- */

const BUNDLE = Buffer.concat([HERMES_MAGIC, Buffer.alloc(256, 7)]);

/* The verifier reads three things out of a release build that a 16 KB
   regression must not be able to hide behind:
     - the notification renderer revision, which R8 keeps as a literal;
     - the incoming-call ringing service class, which OTA cannot add;
     - the service declaration in AndroidManifest.xml.
   A fixture without them is rejected for the right reason, so the fixture
   carries them exactly as a prebuilt APK does. */
const INCOMING_CALL_SERVICE = "expo.modules.notifications.whisper.WhisperIncomingCallService";
const DEX = Buffer.alloc(512, 1);
DEX.write(rendererVersion, 64);
DEX.write(`L${INCOMING_CALL_SERVICE.replaceAll(".", "/")};`, 256);

/* AXML stores its strings as UTF-16; the verifier scans the manifest for the
   service declaration in either encoding. */
const MANIFEST = Buffer.from(
  `<manifest><application><service android:name="${INCOMING_CALL_SERVICE}" /></application></manifest>`,
  "utf16le",
);

function apkEntries({ alignTo, compressed = false }) {
  return [
    { name: "classes.dex", data: DEX },
    { name: "AndroidManifest.xml", data: MANIFEST },
    { name: "resources.arsc", data: resourceTable({ paths: ["whisper_chime", "ring_burst", "send_snap"].map(name => `res/raw/${name}.wav`) }) },
    ...["whisper_chime","ring_burst","send_snap"].map(name => ({name: `res/raw/${name}.wav`,data: Buffer.from("RIFF-fixture")})),
    { name: "assets/index.android.bundle", data: BUNDLE },
    { name: "META-INF/CERT.RSA", data: Buffer.alloc(64, 9) },
    {
      name: "lib/arm64-v8a/libhermes.so",
      data: Buffer.alloc(4096, 2),
      store: !compressed,
      alignTo: compressed ? undefined : alignTo,
    },
    {
      name: "lib/arm64-v8a/librnskia.so",
      data: Buffer.alloc(4096, 4),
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
  writeApk(file, entries, options.signingBlock ?? Buffer.alloc(0));

  const args = [SCRIPT, file];
  if (options.googleServices) {
    const configFile = path.join(directory, "google-services.json");
    writeFileSync(configFile, JSON.stringify(options.googleServices, null, 2));
    args.push("--google-services", configFile);
  }
  if (options.expectSha1) args.push("--expect-sha1", options.expectSha1);

  try {
    const stdout = execFileSync(process.execPath, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    return { status: 0, stdout };
  } catch (error) {
    return { status: error.status ?? 1, stdout: `${error.stdout ?? ""}${error.stderr ?? ""}` };
  }
}

/* ------------------------------------------------------------------ tests --- */

test("uncompressed libraries on a 16 KB boundary pass the alignment check", () => {
  const { status, stdout } = runVerifier(apkEntries({ alignTo: 16 * 1024 }));
  assert.match(stdout, /16 KB page alignment: 3\/3 native libraries stored uncompressed and 16 KB aligned/);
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

/* ----------------------------------- Google Sign-In signing certificate --- */

test("a v2-signed APK whose certificate google-services.json registers passes the sign-in check", () => {
  const fingerprint = sha1Of(CERT_DER);
  const { status, stdout } = runVerifier(apkEntries({ alignTo: 16 * 1024 }), {
    signingBlock: v2SigningBlock(CERT_DER),
    googleServices: googleServices(fingerprint),
  });
  assert.match(stdout, new RegExp(`Signing certificate SHA-1: ${fingerprint} \\(v2\\)`));
  assert.match(
    stdout,
    new RegExp(`Google Sign-In: SHA-1 ${fingerprint} is registered for com\\.whisper\\.app`),
  );
  assert.doesNotMatch(stdout, /DEVELOPER_ERROR/);
  assert.equal(status, 0);
});

test("an APK signed with an unregistered certificate is called out as DEVELOPER_ERROR", () => {
  /* The failure this check exists for: the app's client ids are all correct,
     and the build still cannot sign in because the certificate is not one of
     the fingerprints the Android OAuth client was registered with. */
  const fingerprint = sha1Of(CERT_DER);
  const registered = "e2e2865bf25513c01f6abe7baabf85d7fa4da6a2";
  const { status, stdout } = runVerifier(apkEntries({ alignTo: 16 * 1024 }), {
    signingBlock: v2SigningBlock(CERT_DER),
    googleServices: googleServices(registered),
  });
  assert.match(stdout, new RegExp(`SHA-1 ${fingerprint}`));
  assert.match(stdout, new RegExp(`registered: ${registered}`));
  assert.match(stdout, /DEVELOPER_ERROR \(10\)/);
  assert.match(stdout, /Add fingerprint/);
  /* Sign-in breaks; installation does not. The verifier's exit code is about
     install/launch, so this must stay a warning rather than a false failure. */
  assert.equal(status, 0);
});

test("the v1 (JAR) certificate is read out of a DER PKCS#7 signature file", () => {
  const fingerprint = sha1Of(CERT_DER);
  const entries = apkEntries({ alignTo: 16 * 1024 }).map((entry) =>
    entry.name === "META-INF/CERT.RSA" ? { ...entry, data: PKCS7_DER } : entry,
  );
  const { status, stdout } = runVerifier(entries, { googleServices: googleServices(fingerprint) });
  assert.match(stdout, new RegExp(`Signing certificate SHA-1: ${fingerprint} \\(v1 \\(JAR\\)\\)`));
  assert.match(stdout, new RegExp(`SHA-1 ${fingerprint} is registered for com\\.whisper\\.app`));
  assert.equal(status, 0);
});

test("--expect-sha1 proves which certificate signed a release APK", () => {
  /* The EAS production build must carry the certificate whose SHA-1 is
     registered in google-services.json; a local build must never pass for it. */
  const fingerprint = sha1Of(CERT_DER);
  const colonised = fingerprint.toUpperCase().match(/../g).join(":");

  const right = runVerifier(apkEntries({ alignTo: 16 * 1024 }), {
    signingBlock: v2SigningBlock(CERT_DER),
    expectSha1: colonised,
  });
  assert.match(right.stdout, /Signing certificate matches the expected SHA-1/);
  assert.equal(right.status, 0);

  const wrong = runVerifier(apkEntries({ alignTo: 16 * 1024 }), {
    signingBlock: v2SigningBlock(CERT_DER),
    expectSha1: "e2e2865bf25513c01f6abe7baabf85d7fa4da6a2",
  });
  assert.match(wrong.stdout, /not the expected e2e2865b/);
  assert.equal(wrong.status, 1);
});

test("the verifier prints both fingerprints, as EAS and Play report them", () => {
  const { stdout } = runVerifier(apkEntries({ alignTo: 16 * 1024 }), {
    signingBlock: v2SigningBlock(CERT_DER),
  });
  const sha1 = sha1Of(CERT_DER);
  const sha256 = createHash("sha256").update(CERT_DER).digest("hex");
  assert.match(stdout, new RegExp(`Signing certificate SHA-1: ${sha1}`));
  assert.match(stdout, new RegExp(`Signing certificate SHA-256: ${sha256}`));
});



test("an APK with stale native notification code or missing sounds fails verification", () => {
  const old = apkEntries({alignTo:16*1024}).map(entry => entry.name === "classes.dex" ? {...entry,data:Buffer.alloc(512,1)} : entry);
  assert.notEqual(runVerifier(old).status,0);
  const noSound=apkEntries({alignTo:16*1024}).filter(entry=>entry.name!=="res/raw/ring_burst.wav");
  const result=runVerifier(noSound);assert.notEqual(result.status,0);assert.match(result.stdout,/ring_burst.*no packaged/);
});

test("a DEX carrying an older renderer revision fails the current build check", () => {
  const staleVersion = "whisper-android-notifications-7";
  assert.notEqual(staleVersion, rendererVersion);
  const staleDex = Buffer.alloc(512, 1);
  staleDex.write(staleVersion, 64);
  const stale = apkEntries({alignTo:16*1024}).map(entry => entry.name === "classes.dex" ? {...entry,data:staleDex} : entry);
  const result = runVerifier(stale);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /does not contain the current native notification renderer/);
});
