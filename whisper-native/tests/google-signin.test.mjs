import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

import { inspectGoogleServices } from "../scripts/check-env.mjs";

/**
 * GOOGLE SIGN-IN — THE PART THAT LIVES IN THIS REPOSITORY.
 *
 * The bug this guards was invisible to every other check in the suite and to
 * TypeScript: the app asked Google for an ID token for a client id belonging to
 * project `226343458064`, while the app itself was signed by Firebase project
 * `843868218772`, whose `google-services.json` declared no Android OAuth client
 * at all. Google answered `DEVELOPER_ERROR` before any account picker appeared.
 * Three separate values have to agree, from three different places, and nothing
 * compared them:
 *
 *   1. the web client id the app requests a token with
 *      (`lib/googleAuth.ts`, overridable by `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`);
 *   2. the project that owns `google-services.json` — the project that signs the
 *      Android app;
 *   3. the Android OAuth client registered for this package and SHA-1, which is
 *      what `google-services.json`'s `oauth_client` array carries once the
 *      fingerprint has been registered and the file **re-downloaded**.
 *
 * `npm run check:env` reports these at build time. This suite is the cheap copy
 * that runs on every `npm test`, and it also fixes the file's provenance: a
 * `google-services.json` downloaded before the SHA-1 was added has an empty
 * `oauth_client`, which is precisely the state that shipped.
 */

const here = new URL("../", import.meta.url);
const text = (relative) => readFileSync(new URL(relative, here), "utf8");
const json = (relative) => JSON.parse(text(relative));

const googleServices = json("google-services.json");
const appConfig = json("app.json").expo;

/** The project number an OAuth client id belongs to (`843868218772-abc…` → `843868218772`). */
const projectOf = (clientId) => clientId.split("-")[0];

test("the app's default web client belongs to the project that signs the app", () => {
  const auth = text("lib/googleAuth.ts");
  const fallback = /const WEB_CLIENT_ID_FALLBACK\s*=\s*"([^"]+)"/.exec(auth)?.[1];
  assert.ok(fallback, "lib/googleAuth.ts must declare WEB_CLIENT_ID_FALLBACK");

  const signedBy = String(googleServices?.project_info?.project_number ?? "");
  assert.notEqual(signedBy, "", "google-services.json must declare project_info.project_number");

  assert.equal(
    projectOf(fallback),
    signedBy,
    `the app requests an ID token for project ${projectOf(fallback)}, but the APK is signed by Firebase project ${signedBy}. ` +
      "Google answers DEVELOPER_ERROR before the account picker. Point the fallback (or EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID) at a client created in " +
      signedBy
  );
});

test("check-env and the app agree on that id, so a green build means a working app", () => {
  /* `check-env` has its own copy of the default: it validates the *build's*
     effective value, and a build with no `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` will
     request a token for the app's fallback. If the two ever drift, the check
     clears a build that cannot sign in. */
  const auth = text("lib/googleAuth.ts");
  const check = text("scripts/check-env.mjs");
  const pick = (source) => /"(843868218772-|226343458064-)[a-z0-9]+\.apps\.googleusercontent\.com"/.exec(source)?.[0];
  const appDefault = pick(auth);
  const envDefault = pick(check);

  assert.ok(appDefault, "the app must carry a default web client id");
  assert.equal(envDefault, appDefault, "check-env's default client id must match the app's fallback");
});

test("the retired project is gone from the code", () => {
  /* 226343458064 was the web app's client and the Capacitor shell's
     `serverClientId`. It is still referenced in the history comments that
     explain the bug, but no longer as a value — a quoted client id from that
     project anywhere in the app or the checks is a regression. */
  for (const file of ["lib/googleAuth.ts", "scripts/check-env.mjs"]) {
    assert.doesNotMatch(
      text(file),
      /"226343458064-[a-z0-9]+\.apps\.googleusercontent\.com"/,
      `${file} still carries a client id from the retired project as a value`
    );
  }
});

test("google-services.json is wired to the app, for the right package", () => {
  assert.equal(appConfig?.android?.googleServicesFile, "./google-services.json");
  assert.equal(appConfig?.android?.package, googleServices?.client?.[0]?.client_info?.android_client_info?.package_name);
});

/* ---------------------------------------------------------------------------
 * The state that shipped: a file downloaded before the SHA-1 was registered.
 * `inspectGoogleServices` is given fixtures rather than the real file because
 * the real file's job here is to be *fixed*, not asserted.
 * ------------------------------------------------------------------------ */

const withFixture = (contents) => {
  const dir = mkdtempSync(join(tmpdir(), "whisper-google-"));
  try {
    writeFileSync(join(dir, "google-services.json"), JSON.stringify(contents, null, 2));
    return inspectGoogleServices(dir, {});
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

const baseConfig = (oauthClients) => ({
  project_info: { project_number: "843868218772", project_id: "whisper-8390a" },
  client: [
    {
      client_info: {
        mobilesdk_app_id: "1:843868218772:android:72e72193e7695146e7db81",
        android_client_info: { package_name: "com.whisper.app" },
      },
      oauth_client: oauthClients,
    },
  ],
});

test("an empty oauth_client is reported as the DEVELOPER_ERROR it causes", () => {
  const { problems } = withFixture(baseConfig([]));
  const report = problems.find((problem) => problem.includes("oauth_client"));
  assert.ok(report, `an empty oauth_client must be a build-blocking problem, got: ${JSON.stringify(problems)}`);

  /* The message has to be a set of instructions, not just a complaint: it names
     the ground truth to check (the Android client in the Cloud console), the
     fingerprint step, and the exact path the re-downloaded file belongs at —
     the mistake this whole test file exists because of was a file placed in
     android/app/ while the app reads whisper-native/. */
  for (const needed of ["Android", "843868218772", "com.whisper.app", "fingerprint", "whisper-native/google-services.json"]) {
    assert.ok(report.includes(needed), `the report must mention ${needed}: ${report}`);
  }
});

test("a registered Android client for the app's package clears the check", () => {
  const { problems } = withFixture(
    baseConfig([
      {
        client_id: "843868218772-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
        client_type: 1,
        android_info: { package_name: "com.whisper.app", certificate_hash: "e2e2865bf25513c01f6abe7baabf85d7fa4da6a2" },
      },
    ])
  );
  assert.deepEqual(problems, [], "a client of type 1 for this package must satisfy the check");
});

test("an env override pointing at another project is refused", () => {
  /* The default now agrees with google-services.json, so the mismatch can only
     arrive through an override — the case where a build sets
     `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` to a client in a different project than
     the app was signed by. That is the original bug, and it must still fail the
     build rather than ship a sign-in button that cannot work. */
  const dir = mkdtempSync(join(tmpdir(), "whisper-google-"));
  try {
    writeFileSync(join(dir, "google-services.json"), JSON.stringify(baseConfig([]), null, 2));
    const { problems } = inspectGoogleServices(dir, {
      EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "226343458064-tq6nf31ekoos2h6r7dk4dc1o1cobaoh5.apps.googleusercontent.com",
    });
    assert.ok(
      problems.some((problem) => problem.includes("project mismatch")),
      `a mismatch between the override and google-services.json must block the build, got: ${JSON.stringify(problems)}`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the real google-services.json is the file this test suite describes", () => {
  /* Not an assertion that it is *correct* — a reminder that its `oauth_client`
     is what the check reads. If this file is ever replaced by a copy downloaded
     before the fingerprint was registered, the check above stays honest; this
     one keeps the shape of the file from drifting silently. */
  assert.ok(googleServices?.client?.[0]?.oauth_client !== undefined, "oauth_client must be present (possibly empty)");
  assert.equal(projectOf(text("lib/googleAuth.ts").match(/"(843868218772-[a-z0-9]+\.apps\.googleusercontent\.com)"/)?.[1] ?? "-"), "843868218772");
});
