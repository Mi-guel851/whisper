import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import googleOAuth from "../scripts/google-oauth-config.cjs";
import { inspectGoogleServices } from "../scripts/check-env.mjs";

const here = new URL("../", import.meta.url);
const text = (relative) => readFileSync(new URL(relative, here), "utf8");
const json = (relative) => JSON.parse(text(relative));
const appConfig = json("app.json").expo;
const googleServices = json("google-services.json");
const auth = text("lib/googleAuth.ts");
const check = text("scripts/check-env.mjs");

/** The project number an OAuth client id belongs to (`843868218772-abc…` → `843868218772`). */
const projectOf = (clientId) => clientId.split("-")[0];
const VALID_ANDROID_CLIENT = {
  client_id: "843868218772-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
  client_type: 1,
  android_info: {
    package_name: "com.whisper.app",
    certificate_hash: "e2e2865bf25513c01f6abe7baabf85d7fa4da6a2",
  },
};

/** The Web application client — the only valid `webClientId` audience. */
const WEB_CLIENT = {
  client_id: "843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk.apps.googleusercontent.com",
  client_type: 3,
};

const baseConfig = (oauthClients = [WEB_CLIENT], packageName = "com.whisper.app") => ({
  project_info: { project_number: "843868218772", project_id: "whisper-8390a" },
  client: [
    {
      client_info: {
        mobilesdk_app_id: "1:843868218772:android:72e72193e7695146e7db81",
        android_client_info: { package_name: packageName },
      },
      oauth_client: oauthClients,
    },
  ],
});

const withFixture = (contents, values = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "whisper-google-"));
  try {
    writeFileSync(join(dir, "google-services.json"), JSON.stringify(contents, null, 2));
    writeFileSync(
      join(dir, "app.json"),
      JSON.stringify({ expo: { android: { package: "com.whisper.app" } } }, null, 2),
    );
    return inspectGoogleServices(dir, values);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test("the Web client used for ID tokens belongs to the Firebase project", () => {
  const fallback = /const WEB_CLIENT_ID_FALLBACK\s*=\s*"([^"]+)"/.exec(auth)?.[1];
  assert.ok(fallback, "lib/googleAuth.ts must declare WEB_CLIENT_ID_FALLBACK");
  assert.equal(projectOf(fallback), String(googleServices?.project_info?.project_number));

  /* ONE LITERAL, THREE CONSUMERS. googleAuth.ts is what the app requests, the
     shared rules file is what check:env and the prebuild enforce, and check-env
     must re-export it rather than hold a second copy that can drift. */
  assert.equal(fallback, googleOAuth.DEFAULT_GOOGLE_WEB_CLIENT_ID);
  assert.match(check, /export const DEFAULT_GOOGLE_WEB_CLIENT_ID = googleOAuth\.DEFAULT_GOOGLE_WEB_CLIENT_ID/);
  assert.doesNotMatch(check, /843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk/);
});

test("Expo points Android at google-services.json for the app package", () => {
  assert.equal(appConfig?.android?.googleServicesFile, "./google-services.json");
  assert.equal(appConfig?.android?.package, "com.whisper.app");
});

test("check-env blocks a native Android build when its Android OAuth client is missing", () => {
  const { problems, warnings } = withFixture(baseConfig([]));
  assert.deepEqual(warnings, []);
  const problem = problems.find((entry) => entry.includes("no Android OAuth client"));
  assert.ok(problem, `missing native setup must fail every build: ${JSON.stringify(problems)}`);
  for (const needed of ["client_type: 1", "com.whisper.app", "SHA-1", "whisper-native/google-services.json"]) {
    assert.ok(problem.includes(needed), `the diagnostic should mention ${needed}: ${problem}`);
  }
});

test("a matching Android package and SHA-1 OAuth client clears the Google preflight", () => {
  const { problems, warnings } = withFixture(baseConfig([VALID_ANDROID_CLIENT, WEB_CLIENT]));
  assert.deepEqual(problems, []);
  assert.deepEqual(warnings, []);
});

test("a client for the wrong package or without a SHA-1 fingerprint is rejected", () => {
  const wrongPackage = {
    ...VALID_ANDROID_CLIENT,
    android_info: { ...VALID_ANDROID_CLIENT.android_info, package_name: "com.other.app" },
  };
  const wrongPackageResult = withFixture(baseConfig([wrongPackage, WEB_CLIENT]));
  assert.ok(wrongPackageResult.problems.some((entry) => entry.includes("does not name package com.whisper.app")));

  const noSha1 = {
    ...VALID_ANDROID_CLIENT,
    android_info: { ...VALID_ANDROID_CLIENT.android_info, certificate_hash: "" },
  };
  const noSha1Result = withFixture(baseConfig([noSha1, WEB_CLIENT]));
  assert.ok(noSha1Result.problems.some((entry) => entry.includes("no valid 40-character SHA-1")));

  const wrongProject = {
    ...VALID_ANDROID_CLIENT,
    client_id: "226343458064-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
  };
  const wrongProjectResult = withFixture(baseConfig([wrongProject, WEB_CLIENT]));
  assert.ok(wrongProjectResult.problems.some((entry) => entry.includes("does not belong to Firebase project 843868218772")));
});

test("a Web client from another Google project is always a build error", () => {
  const result = withFixture(baseConfig([VALID_ANDROID_CLIENT, WEB_CLIENT]), {
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID:
      "226343458064-tq6nf31ekoos2h6r7dk4dc1o1cobaoh5.apps.googleusercontent.com",
  });
  assert.ok(result.problems.some((entry) => entry.includes("Google project mismatch")));
});

test("choosing the Android OAuth client as webClientId is the DEVELOPER_ERROR configuration", () => {
  /* The classic mistake: the id is in the same project, is 40+ characters of
     the right shape, and still cannot be an ID-token audience. It must fail the
     build, not reach a phone and fail at the account picker. */
  const result = withFixture(baseConfig([VALID_ANDROID_CLIENT, WEB_CLIENT]), {
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: VALID_ANDROID_CLIENT.client_id,
  });
  const problem = result.problems.find((entry) => entry.includes("client_type: 1"));
  assert.ok(problem, `an Android client id must be rejected: ${JSON.stringify(result.problems)}`);
  assert.match(problem, /DEVELOPER_ERROR/);
  assert.match(problem, /client_type: 3/);
});

test("a Web client that google-services.json does not export is a build error", () => {
  /* A same-project id that the file does not list as client_type: 3 cannot be
     confirmed as a Web client. Builds are blocked until the Firebase download
     contains it, rather than shipping an unverifiable audience. */
  const result = withFixture(baseConfig([VALID_ANDROID_CLIENT]));
  assert.ok(
    result.problems.some((entry) => entry.includes("not listed as a Web OAuth client")),
    JSON.stringify(result.problems),
  );
});

test("Google sign-in is native ID-token auth with no browser or callback path", () => {
  const login = text('app/(auth)/login.tsx');
  const signup = text('app/(auth)/signup.tsx');
  const layout = text("app/_layout.tsx");
  const supabase = text("lib/supabase.ts");
  const setup = text("docs/GOOGLE-SIGNIN-SETUP.md");
  const packageJson = json("package.json");

  assert.match(auth, /GoogleSignin\.configure\(/);
  assert.match(auth, /GoogleSignin\.signIn\(\)/);
  assert.match(auth, /supabase\.auth\.signInWithIdToken\(\{ provider: "google", token: idToken \}\)/);
  assert.doesNotMatch(auth, /signInWithOAuth|Linking\.openURL|EXPO_PUBLIC_GOOGLE_BROWSER_FALLBACK|EXPO_PUBLIC_AUTH_REDIRECT|status: "redirecting"/);
  assert.doesNotMatch(layout, /auth-callback/);
  assert.equal(existsSync(new URL("app/auth-callback.tsx", here)), false);
  assert.match(supabase, /detectSessionInUrl: false/);
  assert.match(login, /signInWithGoogle\(\)/);
  assert.match(signup, /signInWithGoogle\(\)/);
  assert.doesNotMatch(login + signup, /status === "redirecting"/);
  assert.match(login, /finally \{\s*setGoogleBusy\(false\);/);
  assert.match(setup, /Leave “Skip nonce check” off/);
  assert.match(setup, /has no caller-supplied nonce parameter/);
  assert.match(setup, /not the newer Android Credential Manager/);
  assert.equal(packageJson.dependencies["@react-native-google-signin/google-signin"], "^16.1.5");
  assert.ok(
    appConfig.plugins.some((plugin) =>
      Array.isArray(plugin) ? plugin[0] === "@react-native-google-signin/google-signin" : plugin === "@react-native-google-signin/google-signin",
    ),
    "the Expo native module plugin must be configured before rebuilding",
  );
});

test("cancel, in-progress, Play Services, and developer errors have explicit outcomes", () => {
  for (const token of ["IN_PROGRESS", "SIGN_IN_CANCELLED", "PLAY_SERVICES_NOT_AVAILABLE", "DEVELOPER_ERROR"]) {
    assert.ok(auth.includes(token), `native Google error ${token} is handled`);
  }
  assert.match(auth, /failure: "in-progress"/);
  assert.match(auth, /failure: "cancelled"/);
  assert.match(auth, /failure: "no-play-services"/);
  assert.match(auth, /failure: "developer-error"/);
  assert.match(auth, /finally \{[\s\S]*?signInRequestActive = false;/);
});

test("the committed google-services.json is ready for native Google builds", () => {
  assert.equal(appConfig?.android?.googleServicesFile, "./google-services.json");

  /* The supplied Web client must be present as a client_type: 3 entry — the
     audience the picker is asked for — and the Android app entry must carry
     the package and a registered certificate hash. */
  const entries = googleServices?.client?.flatMap((entry) => entry?.oauth_client ?? []) ?? [];
  const suppliedWebClient = entries.find(
    (entry) =>
      entry?.client_type === 3 &&
      entry?.client_id === "843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk.apps.googleusercontent.com",
  );
  assert.ok(suppliedWebClient, "the supplied Web client must be a client_type: 3 entry");

  const androidClient = entries.find((entry) => entry?.client_type === 1);
  assert.equal(androidClient?.android_info?.package_name, "com.whisper.app");
  assert.match(String(androidClient?.android_info?.certificate_hash), /^[0-9a-f]{40}$/i);

  const result = inspectGoogleServices(new URL("../", import.meta.url).pathname, {});
  assert.deepEqual(result.problems, [], JSON.stringify(result.problems));
  assert.deepEqual(result.warnings, []);
});

test("the EAS production signing certificate stays registered for the app", () => {
  /* E2:E2:86:5B:… is the verified SHA-1 of the EAS production upload key. It is
     what every production APK is signed with, and Google accepts the picker
     only for a certificate registered on the Android OAuth client — so a
     re-downloaded google-services.json that silently drops it would break the
     store build with DEVELOPER_ERROR (10) and nothing else would notice. */
  const EAS_PRODUCTION_SHA1 = "e2e2865bf25513c01f6abe7baabf85d7fa4da6a2";
  const androidClients = (googleServices?.client ?? [])
    .flatMap((entry) => entry?.oauth_client ?? [])
    .filter((entry) => entry?.client_type === 1);

  assert.ok(
    androidClients.some(
      (entry) =>
        String(entry?.android_info?.certificate_hash ?? "").toLowerCase() === EAS_PRODUCTION_SHA1 &&
        entry?.android_info?.package_name === "com.whisper.app"
    ),
    "google-services.json must register the EAS production SHA-1 for com.whisper.app"
  );

  /* The setup guide names the same fingerprint, so whoever re-downloads the
     file can see which key it is supposed to contain. */
  const setup = text("docs/GOOGLE-SIGNIN-SETUP.md");
  assert.match(setup, /E2:E2:86:5B:F2:55:13:C0:1F:6A:BE:7B:AA:BF:85:D7:FA:4D:A6:A2/);
});
