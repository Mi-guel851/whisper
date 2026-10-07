import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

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

const baseConfig = (oauthClients = [], packageName = "com.whisper.app") => ({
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
  assert.match(check, /843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk\.apps\.googleusercontent\.com/);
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
  const { problems, warnings } = withFixture(baseConfig([VALID_ANDROID_CLIENT]));
  assert.deepEqual(problems, []);
  assert.deepEqual(warnings, []);
});

test("a client for the wrong package or without a SHA-1 fingerprint is rejected", () => {
  const wrongPackage = {
    ...VALID_ANDROID_CLIENT,
    android_info: { ...VALID_ANDROID_CLIENT.android_info, package_name: "com.other.app" },
  };
  const wrongPackageResult = withFixture(baseConfig([wrongPackage]));
  assert.ok(wrongPackageResult.problems.some((entry) => entry.includes("does not name package com.whisper.app")));

  const noSha1 = {
    ...VALID_ANDROID_CLIENT,
    android_info: { ...VALID_ANDROID_CLIENT.android_info, certificate_hash: "" },
  };
  const noSha1Result = withFixture(baseConfig([noSha1]));
  assert.ok(noSha1Result.problems.some((entry) => entry.includes("no valid 40-character SHA-1")));

  const wrongProject = {
    ...VALID_ANDROID_CLIENT,
    client_id: "226343458064-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
  };
  const wrongProjectResult = withFixture(baseConfig([wrongProject]));
  assert.ok(wrongProjectResult.problems.some((entry) => entry.includes("does not belong to Firebase project 843868218772")));
});

test("a Web client from another Google project is always a build error", () => {
  const result = withFixture(baseConfig([VALID_ANDROID_CLIENT]), {
    EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID:
      "226343458064-tq6nf31ekoos2h6r7dk4dc1o1cobaoh5.apps.googleusercontent.com",
  });
  assert.ok(result.problems.some((entry) => entry.includes("Google project mismatch")));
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

test("the committed google-services.json is not yet ready for native Google builds", () => {
  assert.equal(appConfig?.android?.googleServicesFile, "./google-services.json");
  const result = inspectGoogleServices(new URL("../", import.meta.url).pathname, {});
  assert.ok(
    result.problems.some((problem) => problem.includes("no Android OAuth client")),
    "the current empty oauth_client must remain a blocking build issue, not silently use Chrome",
  );
});
