import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { inspectGoogleServices } from "../scripts/check-env.mjs";

const here = new URL("../", import.meta.url);
const text = (relative) => readFileSync(new URL(relative, here), "utf8");
const json = (relative) => JSON.parse(text(relative));

const googleServices = json("google-services.json");
const appConfig = json("app.json").expo;

/** The project number an OAuth client id belongs to (`843868218772-abc…` → `843868218772`). */
const projectOf = (clientId) => clientId.split("-")[0];

test("the native ID-token client belongs to the Firebase project that signs the app", () => {
  const auth = text("lib/googleAuth.ts");
  const fallback = /const WEB_CLIENT_ID_FALLBACK\s*=\s*"([^"]+)"/.exec(auth)?.[1];
  assert.ok(fallback, "lib/googleAuth.ts must declare WEB_CLIENT_ID_FALLBACK");

  const signedBy = String(googleServices?.project_info?.project_number ?? "");
  assert.notEqual(signedBy, "", "google-services.json must declare project_info.project_number");
  assert.equal(projectOf(fallback), signedBy);
});

test("check-env and the app agree on the web client ID fallback", () => {
  const auth = text("lib/googleAuth.ts");
  const check = text("scripts/check-env.mjs");
  const pick = (source) => /"(843868218772-|226343458064-)[a-z0-9]+\.apps\.googleusercontent\.com"/.exec(source)?.[0];
  const appDefault = pick(auth);
  const envDefault = pick(check);

  assert.ok(appDefault, "the app must carry a default web client id");
  assert.equal(envDefault, appDefault, "check-env's default client id must match the app's fallback");
});

test("the retired project is gone from auth values", () => {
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

const withFixture = (contents, values = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "whisper-google-"));
  try {
    writeFileSync(join(dir, "google-services.json"), JSON.stringify(contents, null, 2));
    return inspectGoogleServices(dir, values);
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

test("an empty Android OAuth client is a warning when browser recovery is enabled", () => {
  const { problems, warnings } = withFixture(baseConfig([]));
  assert.deepEqual(problems, [], "the hosted OAuth recovery path allows this build to work");
  const report = warnings.find((warning) => warning.includes("oauth_client is empty"));
  assert.ok(report, `the missing native client must remain visible, got: ${JSON.stringify(warnings)}`);

  for (const needed of ["Android", "843868218772", "com.whisper.app", "fingerprint", "whisper-native/google-services.json", "fallback"]) {
    assert.ok(report.includes(needed), `the warning must mention ${needed}: ${report}`);
  }
});

test("a missing Android OAuth client blocks native-only builds", () => {
  const { problems } = withFixture(baseConfig([]), { EXPO_PUBLIC_GOOGLE_BROWSER_FALLBACK: "0" });
  assert.ok(problems.some((problem) => problem.includes("oauth_client is empty")));
});

test("a registered Android client for the app package clears the check", () => {
  const { problems, warnings } = withFixture(
    baseConfig([
      {
        client_id: "843868218772-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com",
        client_type: 1,
        android_info: { package_name: "com.whisper.app", certificate_hash: "e2e2865bf25513c01f6abe7baabf85d7fa4da6a2" },
      },
    ])
  );
  assert.deepEqual(problems, []);
  assert.deepEqual(warnings, []);
});

test("a client/project mismatch is recoverable by default and blocking in native-only mode", () => {
  const fixture = baseConfig([]);
  const override = { EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "226343458064-tq6nf31ekoos2h6r7dk4dc1o1cobaoh5.apps.googleusercontent.com" };
  const recovered = withFixture(fixture, override);
  assert.ok(recovered.warnings.some((warning) => warning.includes("Google project mismatch")));
  assert.ok(!recovered.problems.some((problem) => problem.includes("Google project mismatch")));

  const nativeOnly = withFixture(fixture, { ...override, EXPO_PUBLIC_GOOGLE_BROWSER_FALLBACK: "false" });
  assert.ok(nativeOnly.problems.some((problem) => problem.includes("Google project mismatch")));
});

test("native Google failures automatically fall back to hosted OAuth with a PKCE callback", () => {
  const auth = text("lib/googleAuth.ts");
  const supabase = text("lib/supabase.ts");
  const callback = text("app/auth-callback.tsx");

  assert.match(auth, /EXPO_PUBLIC_GOOGLE_BROWSER_FALLBACK === "0"/);
  assert.match(auth, /EXPO_PUBLIC_AUTH_REDIRECT \|\| "whisper:\/\/auth-callback"/);
  assert.match(auth, /supabase\.auth\.signInWithOAuth/);
  assert.match(auth, /skipBrowserRedirect: true/);
  assert.match(auth, /Linking\.openURL\(data\.url\)/);
  assert.match(auth, /status: "redirecting"/);
  assert.match(supabase, /flowType: "pkce"/);
  assert.match(callback, /exchangeCodeForSession\(code\)/);
  assert.match(callback, /parsed\.hostname/);
  assert.match(callback, /destinationAfterAuth\(userId\)/);
  assert.equal(appConfig.scheme, "whisper");
});

test("Login keeps Google sign-in available while the separate signup screen remains gated", () => {
  const login = text('app/(auth)/login.tsx');
  const signup = text('app/(auth)/signup.tsx');

  assert.match(login, /signInWithGoogle\(\)/);
  assert.doesNotMatch(login, /SIGNUPS_CLOSED/);
  assert.match(signup, /SIGNUPS_CLOSED/);
});

test("the real google-services.json is compatible with automatic browser recovery", () => {
  assert.ok(googleServices?.client?.[0]?.oauth_client !== undefined, "oauth_client must be present (possibly empty)");
  const { problems, warnings } = inspectGoogleServices(new URL("../", import.meta.url).pathname, {});
  assert.deepEqual(problems, []);
  if (googleServices.client[0].oauth_client.length === 0) {
    assert.ok(warnings.some((warning) => warning.includes("Hosted OAuth fallback is enabled")));
  }
});
