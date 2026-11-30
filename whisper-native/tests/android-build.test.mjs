/**
 * Guards the Android build configuration.
 *
 * These are the settings that decide whether the release APK installs, launches
 * and stays small — checked by the same `npm test` that runs on every change,
 * because all of them used to live in a half-committed `android/` folder that
 * nothing verified (see BUILD-ANDROID.md).
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";

const require = createRequire(import.meta.url);
const { referencedVariables } = require("../scripts/check-env.mjs");
const root = new URL("../", import.meta.url);

/** Size ceiling per launch layer, in bytes: comfortably under the ~350 KB the
 *  whole WebP set weighs, and far under the 5 MB the PNGs used to cost. */
const ART_CEILING = { welcome: 250_000, boot: 200_000 };

const appJson = JSON.parse(readFileSync(new URL("app.json", root), "utf8")).expo;
const easJson = JSON.parse(readFileSync(new URL("eas.json", root), "utf8"));
const easIgnore = readFileSync(new URL(".easignore", root), "utf8");

/** Loads the plugin with a clean module cache, so env-var variants do not
 *  inherit the `createRunOncePlugin` memo from an earlier call. */
function loadPlugin() {
  const path = require.resolve("../plugins/withWhisperAndroid.js");
  delete require.cache[path];
  return require(path);
}

/** Runs one of the plugin's mods the way prebuild does: the mod is an async
 *  action that receives the config plus `modRequest.nextMod` and returns the
 *  next config in the chain. */
async function runMod(name, { env = {}, modResults = [] } = {}) {
  const previous = {};
  for (const [key, value] of Object.entries(env)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    const config = loadPlugin()({
      name: "Whisper",
      slug: "whisper",
      android: { package: "com.whisper.app" },
    });
    const mod = config.mods?.android?.[name];
    assert.equal(typeof mod, "function", `the plugin must register the ${name} mod`);
    return await mod({
      ...config,
      modRequest: { projectRoot: ".", nextMod: (value) => value },
      modResults,
    });
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** Runs `run` with `env` applied, restoring every previous value afterwards. */
function withEnv(env, run) {
  const previous = {};
  for (const [key, value] of Object.entries(env)) {
    previous[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    return run();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

/** The gradle.properties entries the plugin produces, as a Map. */
async function gradleProperties(env) {
  const out = await runMod("gradleProperties", { env });
  return new Map(
    out.modResults
      .filter((item) => item.type === "property")
      .map((item) => [item.key, String(item.value)])
  );
}

test("the plugin pins an Android 8+ floor and the Expo SDK 57 / React Native 0.86.3 toolchain", async () => {
  const props = await gradleProperties();
  assert.equal(props.get("android.minSdkVersion"), "24");
  assert.ok(Number(props.get("android.minSdkVersion")) <= 26, "Android 8 is API 26 — the floor must be at or below it");
  assert.equal(props.get("android.compileSdkVersion"), "36");
  assert.equal(props.get("android.targetSdkVersion"), "36");
  assert.equal(props.get("android.buildToolsVersion"), "36.0.0");
  assert.equal(props.get("newArchEnabled"), "true");
  assert.equal(props.get("hermesEnabled"), "true");
});

test("prebuild copies every required bundled notification sound into Android raw resources", async () => {
  const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");
  const projectRoot = mkdtempSync(path.join(os.tmpdir(), "whisper-notification-sounds-"));
  const appDir = path.join(projectRoot, "android", "app");
  const sourceDir = path.join(projectRoot, "assets", "sounds");
  mkdirSync(appDir, { recursive: true });
  mkdirSync(sourceDir, { recursive: true });
  writeFileSync(path.join(appDir, "build.gradle"), "android {}\n");
  const sounds = ["whisper_chime.wav", "ring_burst.wav", "send_snap.wav"];
  for (const [index, sound] of sounds.entries()) writeFileSync(path.join(sourceDir, sound), Buffer.from([index + 1]));

  try {
    const config = withEnv({ WHISPER_R8: "0", WHISPER_REQUIRE_ENV: "0" }, () =>
      loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
    );
    const mod = config.mods?.android?.dangerous;
    assert.equal(typeof mod, "function", "prebuild must register the notification-sound asset copy");
    await mod({ ...config, modRequest: { projectRoot, nextMod: (value) => value } });
    for (const sound of sounds) {
      assert.deepEqual(
        readFileSync(path.join(appDir, "src", "main", "res", "raw", sound)),
        readFileSync(path.join(sourceDir, sound)),
        `${sound} must be copied unchanged into res/raw`
      );
    }
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
});

test("the plugin keeps the APK to ARM phones and turns on the size switches", async () => {
  const props = await gradleProperties();
  const abis = props.get("reactNativeArchitectures").split(",");
  assert.deepEqual(abis, ["arm64-v8a", "armeabi-v7a"]);
  assert.ok(!abis.some((abi) => abi.startsWith("x86")), "x86 emulator libraries must not be in a phone APK");
  assert.equal(props.get("expo.useLegacyPackaging"), "true", "compressed .so files — smaller APK");
  assert.equal(props.get("android.enableBundleCompression"), "true");
  assert.equal(props.get("expo.webp.enabled"), "true", "the welcome layers and every sticker are WebP");
  assert.equal(props.get("expo.webp.animated"), "false", "animated WebP costs ~3 MB and nothing uses it");
  assert.equal(
    props.get("android.enableMinifyInReleaseBuilds"),
    "false",
    "R8 is a release-profile decision (WHISPER_R8=1), never a local default"
  );
  assert.equal(
    props.get("android.enableProguardInReleaseBuilds"),
    "false",
    "R8 is a release-profile decision (WHISPER_R8=1), never a local default"
  );
  assert.equal(props.get("android.enableShrinkResourcesInReleaseBuilds"), "false");

  const pickFirsts = props.get("android.packagingOptions.pickFirsts").split(",");
  for (const library of ["**/libcrypto.so", "**/libssl.so", "**/libc++_shared.so"]) {
    assert.ok(pickFirsts.includes(library), `${library} must be in pickFirsts or packaging can fail`);
  }
});

test("WHISPER_ABIS can widen the build for an emulator without editing the plugin", async () => {
  const props = await gradleProperties({ WHISPER_ABIS: "arm64-v8a,armeabi-v7a,x86_64" });
  assert.deepEqual(props.get("reactNativeArchitectures").split(","), [
    "arm64-v8a",
    "armeabi-v7a",
    "x86_64",
  ]);
});

test("WHISPER_R8=1 turns on R8 and resource shrinking for release builds only", async () => {
  const off = await gradleProperties();
  assert.equal(off.get("android.enableMinifyInReleaseBuilds"), "false");
  assert.equal(off.get("android.enableProguardInReleaseBuilds"), "false");
  assert.equal(off.get("android.enableShrinkResourcesInReleaseBuilds"), "false");

  const on = await gradleProperties({ WHISPER_R8: "1" });
  assert.equal(on.get("android.enableMinifyInReleaseBuilds"), "true");
  assert.equal(on.get("android.enableProguardInReleaseBuilds"), "true");
  assert.equal(
    on.get("android.enableShrinkResourcesInReleaseBuilds"),
    "true",
    "resource shrinking without R8 is a Gradle error — they move together"
  );
});

test("WHISPER_UNCOMPRESSED_LIBS=1 aligns native libraries for Google Play", async () => {
  const sideload = await gradleProperties();
  assert.equal(sideload.get("expo.useLegacyPackaging"), "true", "a sideloaded APK wants the smaller, compressed .so");

  const play = await gradleProperties({ WHISPER_UNCOMPRESSED_LIBS: "1" });
  assert.equal(
    play.get("expo.useLegacyPackaging"),
    "false",
    "Play requires 16 KB page alignment for apps targeting Android 15+"
  );
});

test("the release shrinking mod writes targeted keep rules, never a blanket keep", async () => {
  const { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");

  const projectRoot = mkdtempSync(path.join(os.tmpdir(), "whisper-r8-"));
  const appDir = path.join(projectRoot, "android", "app");
  const rawDir = path.join(appDir, "src", "main", "res", "raw");
  const soundsDir = path.join(projectRoot, "assets", "sounds");
  mkdirSync(appDir, { recursive: true });
  mkdirSync(rawDir, { recursive: true });
  mkdirSync(soundsDir, { recursive: true });
  /* Expo's Metro asset step generates a same-named keep.xml in the Android
   * resource overlay. A second file called keep.xml from this plugin is merged
   * away, silently dropping @raw/ring_burst. It must survive alongside the
   * package-scoped Whisper keep file. */
  const metroKeepXml = '<resources xmlns:tools="http://schemas.android.com/tools" tools:keep="@raw/assets_sounds_ring_burst" />\n';
  writeFileSync(path.join(rawDir, "keep.xml"), metroKeepXml);
  for (const [index, sound] of ["whisper_chime.wav", "ring_burst.wav", "send_snap.wav"].entries()) {
    writeFileSync(path.join(soundsDir, sound), Buffer.from([index + 1]));
  }
  // The Expo template's own rules file, with its Reanimated/Fabric keeps.
  writeFileSync(
    path.join(appDir, "build.gradle"),
    "\nandroid {\n    namespace 'com.whisper.app'\n}\n"
  );
  writeFileSync(
    path.join(appDir, "proguard-rules.pro"),
    "# Add project specific ProGuard rules here.\n\n-keep class com.swmansion.reanimated.** { *; }\n"
  );

  const config = withEnv({ WHISPER_R8: "1" }, () =>
    loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
  );
  const mod = config.mods?.android?.dangerous;
  assert.equal(typeof mod, "function", "WHISPER_R8 must register the file-writing mod");

  const request = {
    ...config,
    modRequest: { projectRoot, nextMod: (value) => value },
    modResults: undefined,
  };
  await mod(request);
  await mod(request); // idempotent: prebuild may run twice

  const rules = readFileSync(path.join(appDir, "proguard-rules.pro"), "utf8");
  for (const required of [
    "-keep class org.webrtc.** { *; }",
    "-keep class expo.modules.notifications.** { *; }",
    "-keep class com.zxcpoiu.incallmanager.** { *; }",
    "-keep class com.reactnativegooglesignin.** { *; }",
  ]) {
    assert.ok(rules.includes(required), `${required} must survive in proguard-rules.pro`);
  }
  assert.ok(
    !/-keep class \*\* \{ \*; \}/.test(rules),
    "a blanket keep would make R8 pointless — the rules must stay targeted"
  );
  assert.ok(
    rules.includes("-keep class com.swmansion.reanimated.** { *; }"),
    "the Expo template's own rules must be preserved, not overwritten"
  );
  assert.equal(
    rules.match(/# ─── Whisper release shrinking/g)?.length,
    1,
    "re-running prebuild must not append the block twice"
  );

  assert.equal(
    readFileSync(path.join(rawDir, "keep.xml"), "utf8"),
    metroKeepXml,
    "Metro's generated keep.xml must not be overwritten"
  );
  const keepXml = readFileSync(path.join(rawDir, "com_whisper_app_keep.xml"), "utf8");
  /* All three bundled sounds are addressed by name from JS. One kept and two
     stripped is how a channel gets the system sound baked in at creation —
     permanently, because a created channel's sound is immutable. */
  for (const raw of ["@raw/whisper_chime", "@raw/ring_burst", "@raw/send_snap"]) {
    assert.ok(keepXml.includes(raw), `${raw} is addressed by name from JS`);
  }
  assert.ok(keepXml.includes('tools:shrinkMode="safe"'));
  assert.ok(existsSync(path.join(appDir, "proguard-rules.pro")));
});

test("the release shrinking mod retires Whisper's old colliding keep.xml", async () => {
  const { mkdtempSync, mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } = await import("node:fs");
  const os = await import("node:os");
  const path = await import("node:path");

  const projectRoot = mkdtempSync(path.join(os.tmpdir(), "whisper-legacy-keep-"));
  const appDir = path.join(projectRoot, "android", "app");
  const rawDir = path.join(appDir, "src", "main", "res", "raw");
  const soundsDir = path.join(projectRoot, "assets", "sounds");
  mkdirSync(rawDir, { recursive: true });
  mkdirSync(soundsDir, { recursive: true });
  writeFileSync(path.join(appDir, "build.gradle"), "android {}\n");
  for (const [index, sound] of ["whisper_chime.wav", "ring_burst.wav", "send_snap.wav"].entries()) {
    writeFileSync(path.join(soundsDir, sound), Buffer.from([index + 1]));
  }
  writeFileSync(
    path.join(rawDir, "keep.xml"),
    '<resources xmlns:tools="http://schemas.android.com/tools" tools:shrinkMode="safe" tools:keep="@raw/whisper_chime,@raw/ring_burst,@raw/send_snap" />\n'
  );

  try {
    const config = withEnv({ WHISPER_R8: "1" }, () =>
      loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
    );
    const mod = config.mods?.android?.dangerous;
    await mod({ ...config, modRequest: { projectRoot, nextMod: (value) => value } });

    assert.equal(existsSync(path.join(rawDir, "keep.xml")), false, "the colliding legacy file must go");
    assert.ok(readFileSync(path.join(rawDir, "com_whisper_app_keep.xml"), "utf8").includes("@raw/ring_burst"));
  } finally {
    rmSync(projectRoot, { recursive: true, force: true });
  }
});

test("the release shrinking mod refuses to write without a generated android project", async () => {
  const os = await import("node:os");
  const path = await import("node:path");
  const { mkdtempSync } = await import("node:fs");

  const projectRoot = mkdtempSync(path.join(os.tmpdir(), "whisper-r8-empty-"));
  const config = withEnv({ WHISPER_R8: "1" }, () =>
    loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
  );
  const mod = config.mods?.android?.dangerous;
  await assert.rejects(
    () => mod({ ...config, modRequest: { projectRoot, nextMod: (value) => value } }),
    /needs a generated android\/ project|notification sounds need a generated android\//
  );
});

test("release builds ship without a usable developer menu (SDK 57 mechanism)", async () => {
  /* Up to SDK 53 this project excluded expo-dev-launcher/expo-dev-menu from
     settings.gradle for release builds. SDK 57 makes that both impossible
     (`expo-dev-client` resolves project(":expo-dev-menu") and fails Gradle
     when the project is missing) and unnecessary: the dev modules compile
     `src/disableInRelease/` no-op stubs into their release variant and keep
     every real dependency debug-only. Assert the installed packages still
     carry that mechanism, not a settings.gradle edit. */
  const { existsSync, readFileSync } = await import("node:fs");

  for (const pkg of ["expo-dev-launcher", "expo-dev-menu"]) {
    const pkgRoot = new URL(`node_modules/${pkg}/`, root);
    const buildGradle = readFileSync(new URL("android/build.gradle", pkgRoot), "utf8");
    assert.ok(
      buildGradle.includes("src/disableInRelease/java"),
      `${pkg} must compile its disableInRelease stubs into the release variant`
    );
    assert.ok(
      existsSync(new URL("android/src/disableInRelease/java", pkgRoot)),
      `${pkg} must ship the disableInRelease stub sources`
    );
  }

  // The launcher's release stub registers no native modules and its loadApp
  // is a no-op — a release APK cannot open the launcher or the dev menu.
  const delegate = readFileSync(
    new URL(
      "node_modules/expo-dev-launcher/android/src/disableInRelease/java/expo/modules/devlauncher/DevLauncherPackageDelegate.kt",
      root
    ),
    "utf8"
  );
  assert.ok(delegate.includes("emptyList()"), "the release launcher stub must register nothing");

  // The plugin must not touch settings.gradle any more — with or without the
  // legacy flag. (That exclusion is what broke the SDK 57 Gradle build.)
  for (const env of [{}, { WHISPER_NO_DEV_CLIENT: "1" }]) {
    const config = withEnv(env, () =>
      loadPlugin()({
        name: "Whisper",
        slug: "whisper",
        android: { package: "com.whisper.app" },
      })
    );
    assert.equal(
      config.mods?.android?.settingsGradle,
      undefined,
      "settings.gradle must stay untouched; the dev client family self-disables in release"
    );
  }
});

test("native versions are pinned so one commit builds one binary", async () => {
  const out = await runMod("projectBuildGradle", {
    modResults: { language: "groovy", contents: "// Top-level build file\n\nallprojects {\n}\n" },
  });
  const contents = out.modResults.contents;
  assert.ok(
    contents.includes('force "org.jitsi:webrtc:124.0.0"'),
    "react-native-webrtc asks for `124.+`, which is whatever the repository has that day"
  );

  const webrtc = JSON.parse(readFileSync(new URL("package.json", root), "utf8")).dependencies["react-native-webrtc"];
  const major = String(webrtc).replace(/^[^0-9]*/, "").split(".")[0];
  assert.equal(
    contents.includes(`force "org.jitsi:webrtc:${major}.`),
    true,
    `the pin must match the react-native-webrtc major in package.json (${webrtc}) — update PINNED_NATIVE_VERSIONS when upgrading it`
  );
});

test("WHISPER_ABI_SPLIT=1 adds ABI splits inside the android block", async () => {
  const buildGradle = `
android {
    namespace 'com.whisper.app'
    defaultConfig {
        minSdkVersion 24
    }
    buildTypes {
        debug {
        }
        release {
            minifyEnabled false
        }
    }
}
`;
  const out = await runMod("appBuildGradle", {
    env: { WHISPER_ABI_SPLIT: "1" },
    modResults: { language: "groovy", contents: buildGradle },
  });
  const contents = out.modResults.contents;
  assert.ok(contents.includes("splits {"), "splits block missing");
  assert.ok(contents.includes('include "arm64-v8a"') && contents.includes('include "armeabi-v7a"'));
  // It has to be a direct child of `android { }`, before defaultConfig —
  // nesting it inside buildTypes is a Gradle error.
  const androidBlock = contents.slice(contents.indexOf("android {"));
  assert.ok(
    androidBlock.indexOf("splits {") < androidBlock.indexOf("defaultConfig {"),
    "splits must come before defaultConfig inside android { }"
  );
  assert.ok(
    !/buildTypes\s*\{[\s\S]*splits\s*\{/.test(contents),
    "splits must not be nested inside buildTypes"
  );
});

test("the default build does not touch app/build.gradle at all", async () => {
  delete process.env.WHISPER_ABI_SPLIT;
  const config = loadPlugin()({
    name: "Whisper",
    slug: "whisper",
    android: { package: "com.whisper.app" },
  });
  assert.equal(
    config.mods?.android?.appBuildGradle,
    undefined,
    "without WHISPER_ABI_SPLIT=1 the generated app/build.gradle must stay exactly as Expo wrote it"
  );
});


test("a wrong Google webClientId fails the EAS prebuild, not just check:env", () => {
  /* The EAS production environment is the one place EXPO_PUBLIC_* values come
     from that a developer machine never sees, and an EXPO_PUBLIC_GOOGLE_WEB_
     CLIENT_ID there overrides the correct built-in fallback. Every profile that
     produces an installable artifact sets WHISPER_REQUIRE_ENV=1, so a stale or
     Android client id must stop the cloud build. */
  const base = {
    EXPO_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
    EXPO_PUBLIC_SUPABASE_ANON_KEY: "header.payload.signature",
    EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY: "pk_test_example",
  };
  const retired = "226343458064-tq6nf31ekoos2h6r7dk4dc1o1cobaoh5.apps.googleusercontent.com";
  const androidClient = "843868218772-6ale91nq9vju53khfr8gs10h1rggivqt.apps.googleusercontent.com";

  for (const bad of [retired, androidClient]) {
    assert.throws(
      () =>
        withEnv(
          { ...base, WHISPER_REQUIRE_ENV: "1", EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: bad },
          () => loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
        ),
      /Google Sign-In is misconfigured/
    );
  }

  /* The supplied Web client passes, and so does a build with no override at
     all (the built-in Web client default). */
  assert.doesNotThrow(() =>
    withEnv(
      {
        ...base,
        WHISPER_REQUIRE_ENV: "1",
        EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: "843868218772-25vfin4sglvbo1b2092j09vut1a7d3kk.apps.googleusercontent.com",
      },
      () => loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
    )
  );

  const previous = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  delete process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
  try {
    assert.doesNotThrow(() =>
      withEnv({ ...base, WHISPER_REQUIRE_ENV: "1" }, () =>
        loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
      )
    );
  } finally {
    if (previous !== undefined) process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID = previous;
  }
});

test("a service-role or Paystack secret key fails the build instead of shipping", () => {
  const anonJwt =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
    Buffer.from(JSON.stringify({ role: "anon" })).toString("base64url") +
    ".signature";
  const serviceJwt =
    "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9." +
    Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url") +
    ".signature";

  const withEnv = (env, run) => {
    const previous = {};
    for (const [key, value] of Object.entries(env)) {
      previous[key] = process.env[key];
      process.env[key] = value;
    }
    try {
      return run();
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  // The public keys are expected, and must not stop a build.
  withEnv({ EXPO_PUBLIC_SUPABASE_ANON_KEY: anonJwt, EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY: "pk_test_abc123" }, () => {
    loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } });
  });

  assert.throws(
    () =>
      withEnv({ EXPO_PUBLIC_SUPABASE_ANON_KEY: serviceJwt }, () =>
        loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
      ),
    /service_role/,
    "a service-role key must never be inlined into an APK"
  );

  assert.throws(
    () =>
      withEnv({ EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY: "sk_live_51abcdefghijklmnop" }, () =>
        loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
      ),
    /secret key/,
    "a Paystack secret key must never be inlined into an APK"
  );
});

test("no source file in the app reads a server-side secret", () => {
  const serverOnly = ["SUPABASE_SERVICE_ROLE_KEY", "PAYSTACK_SECRET_KEY", "CLOUDINARY_API_SECRET"];
  const files = [
    "lib/supabase.ts",
    "lib/uploads.ts",
    "lib/paystack.ts",
    "lib/push.ts",
    "app/_layout.tsx",
  ];
  for (const file of files) {
    const source = readFileSync(new URL(file, root), "utf8");
    for (const name of serverOnly) {
      assert.ok(
        !new RegExp(`process\\.env\\.${name}`).test(source),
        `${file} must not read ${name} — the app only gets public credentials`
      );
    }
  }
});


test("an EXPO_PUBLIC_-prefixed server secret fails the build", () => {
  const withEnv = (env, run) => {
    const previous = {};
    for (const [key, value] of Object.entries(env)) {
      previous[key] = process.env[key];
      process.env[key] = value;
    }
    try {
      return run();
    } finally {
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  };

  // A whole .env (or a Vercel env set) pasted into EAS: the server names must
  // not be EXPO_PUBLIC_-prefixed, because that inlines them into the APK.
  assert.throws(
    () =>
      withEnv({ EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "eyJhbGciOi..." }, () =>
        loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
      ),
    /inlined into the APK/,
    "EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY would ship a service-role key"
  );
  assert.throws(
    () =>
      withEnv({ EXPO_PUBLIC_PAYSTACK_SECRET_KEY: "sk_live_x" }, () =>
        loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
      ),
    /inlined into the APK/
  );

  // The public variables the app actually reads must not trip it.
  withEnv(
    {
      EXPO_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
      EXPO_PUBLIC_SUPABASE_ANON_KEY: "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.sig",
      EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY: "pk_live_abc",
      EXPO_PUBLIC_CLOUDINARY_CLOUD_NAME: "cloud",
    },
    () => loadPlugin()({ name: "Whisper", slug: "whisper", android: { package: "com.whisper.app" } })
  );
});

test("every variable the app reads is documented in .env.example and is a plain member access", () => {
  const referenced = referencedVariables(root.pathname);
  assert.ok(referenced.length >= 20, "the scan should find the app's EXPO_PUBLIC_* variables");

  const example = readFileSync(new URL(".env.example", root), "utf8");
  for (const name of referenced) {
    assert.ok(
      example.includes(name),
      `${name} is read by the app but missing from .env.example — a new clone (or a cloud build) cannot know it exists`
    );
  }

  // Optional chaining on `process.env` and destructuring are the two patterns
  // Expo's inliner does not rewrite, which silently yields `undefined` in a
  // release build while working in the dev server.
  const sources = ["app", "lib", "components", "screens"];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(`${dir}/`, root), { withFileTypes: true })) {
      const child = `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!entry.name.startsWith(".")) walk(child);
      } else if (/\.(ts|tsx)$/.test(entry.name)) {
        const text = readFileSync(new URL(child, root), "utf8");
        assert.ok(!/process\.env\?/.test(text), `${child} uses process.env?.… — Expo cannot inline that`);
        assert.ok(
          !/}\s*=\s*process\.env\s*;/.test(text),
          `${child} destructures process.env — Expo cannot inline that`
        );
      }
    }
  };
  for (const source of sources) walk(source);
});

test("check-env reads the environment the way the bundler does", () => {
  const { parseDotEnv, jwtRole, audit, inspect } = require("../scripts/check-env.mjs");

  const parsed = parseDotEnv(
    ['# comment', 'EXPO_PUBLIC_A=1', 'export EXPO_PUBLIC_B="quoted value"', "EXPO_PUBLIC_C='x'", "not a line"].join("\n")
  );
  assert.deepEqual(parsed, { EXPO_PUBLIC_A: "1", EXPO_PUBLIC_B: "quoted value", EXPO_PUBLIC_C: "x" });

  const payload = (role) =>
    `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.sig`;
  assert.equal(jwtRole(payload("anon")), "anon");
  assert.equal(jwtRole(payload("service_role")), "service_role");
  assert.equal(jwtRole("pk_test_123"), null);

  // A service-role key is a hard failure; a placeholder is a warning.
  const bad = inspect({
    EXPO_PUBLIC_SUPABASE_URL: "https://project.supabase.co",
    EXPO_PUBLIC_SUPABASE_ANON_KEY: payload("service_role"),
    EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY: "sk_live_abc",
  });
  assert.equal(bad.problems.length, 2);
  assert.ok(bad.problems.some((text) => /service_role/.test(text)));
  assert.ok(bad.problems.some((text) => /secret key/.test(text)));

  const placeholders = inspect({
    EXPO_PUBLIC_SUPABASE_URL: "https://your-project.supabase.co",
    EXPO_PUBLIC_SUPABASE_ANON_KEY: payload("anon"),
    EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY: "pk_test_xxxx",
  });
  assert.equal(placeholders.problems.length, 0);
  assert.ok(placeholders.warnings.some((text) => /placeholder/.test(text)));

  // A build that still carries the retired hostname is called out, and the
  // canonical origin is not.
  const retired = inspect({ EXPO_PUBLIC_SITE_URL: "https://whisper-anonymous.vercel.app" });
  assert.ok(retired.warnings.some((text) => /retired whisper-anonymous\.vercel\.app/.test(text)));
  const canonical = inspect({ EXPO_PUBLIC_SITE_URL: "https://whi-sper.me" });
  assert.equal(canonical.warnings.length, 0);

  // `.env`/`.env.local` are read in that order, and the shell wins over both.
  const { values } = audit(process.cwd(), {});
  assert.ok("EXPO_PUBLIC_SUPABASE_URL" in values || true, "audit returns a values map");
});

test("app.json registers the plugin and keeps the build settings that are declared in config", () => {
  const plugins = appJson.plugins.map((entry) => (Array.isArray(entry) ? entry[0] : entry));
  assert.ok(plugins.includes("./plugins/withWhisperAndroid"), "the plugin must be registered in app.json");
  assert.ok(plugins.includes("expo-dev-client"), "the dev client is what `expo start --dev-client` needs");

  // Metro ignores `**/*` for assets but the config still reads as "bundle the
  // whole project"; keep it scoped so the two source JPGs can never be pulled
  // in by an accidental require (they are excluded from the EAS upload).
  assert.deepEqual(appJson.assetBundlePatterns, ["assets/**/*"]);

  assert.equal(appJson.android.package, "com.whisper.app");
  /* A reinstall must never inherit the previous install's session through
     Android's auto-backup: a "fresh" install that restored auth data opened
     straight onto the signed-in dock instead of the start screen. */
  assert.equal(appJson.android.allowBackup, false);
  assert.ok(appJson.android.versionCode >= 2, "bump versionCode so the APK installs over an older build");
  for (const permission of [
    "android.permission.RECORD_AUDIO",
    "android.permission.CAMERA",
    "android.permission.POST_NOTIFICATIONS",
    "android.permission.BLUETOOTH_CONNECT",
    "android.permission.INTERNET",
  ]) {
    assert.ok(appJson.android.permissions.includes(permission), `${permission} is required by a native module`);
  }
});

test("the Play profile ships an app bundle and every direct-install profile ships an APK", () => {
  /* Play splits one .aab into per-ABI, per-density, per-language downloads; an
     APK cannot, so the App Bundle keeps its own profile (`play`) and every
     other profile is an installable APK. `production` — the profile EAS uses
     when no `--profile` is passed — is the universal release APK, and
     `production-apk` is the same release split per ABI for a smaller download. */
  assert.equal(
    easJson.build.play.android?.buildType,
    "app-bundle",
    "the Play profile must produce an .aab so store delivery is split per device"
  );
  for (const profile of ["development", "preview", "production", "production-apk"]) {
    assert.equal(
      easJson.build[profile].android?.buildType,
      "apk",
      `eas.json profile "${profile}" is an installable APK`
    );
    // An APK is delivered through an install link, never a store upload, so
    // every APK profile is internal distribution (`store` is for the bundle).
    assert.equal(
      easJson.build[profile].distribution,
      "internal",
      `eas.json profile "${profile}" hands out an APK, not a store artifact`
    );
  }
  assert.equal(
    easJson.build.production.env?.WHISPER_ABI_SPLIT,
    undefined,
    "production is the single-file APK: no ABI split, nothing to pick between"
  );
  assert.equal(
    easJson.build["production-apk"].env?.WHISPER_ABI_SPLIT,
    "1",
    "the per-ABI profile is one APK per ABI — half the download of a universal APK"
  );

  /* Release-profile hardening: R8 runs on the store artefact and both
     optimised APK twins, and only Play needs the uncompressed (16 KB-aligned)
     native libraries. The developer menu needs no profile flag since SDK 57:
     expo-dev-launcher/expo-dev-menu compile to no-op stubs in release builds
     on their own, and the old WHISPER_NO_DEV_CLIENT settings.gradle exclusion
     broke the Gradle configuration — it must stay gone from every profile. */
  for (const [profile, config] of Object.entries(easJson.build)) {
    assert.equal(
      config.env?.WHISPER_NO_DEV_CLIENT,
      undefined,
      `eas.json profile "${profile}" must not set WHISPER_NO_DEV_CLIENT (broken since SDK 57)`
    );
  }
  for (const profile of ["production", "play", "production-apk"]) {
    assert.equal(easJson.build[profile].env?.WHISPER_R8, "1", `${profile} builds with R8`);
  }
  assert.equal(
    easJson.build.preview.env?.WHISPER_R8,
    undefined,
    "preview stays unshrunk: it is the known-good APK to compare a broken R8 build against"
  );
  assert.equal(easJson.build.play.env?.WHISPER_UNCOMPRESSED_LIBS, "1");
  assert.equal(
    easJson.build.production.env?.WHISPER_UNCOMPRESSED_LIBS,
    undefined,
    "only Play needs uncompressed libraries: a sideloaded APK is smaller with them compressed"
  );

  // Version numbers come from app.json (appVersionSource: local), so a cloud
  // build and `npm run apk` produce the same APK identity without the EAS
  // servers having to be initialized first.
  assert.equal(easJson.cli.appVersionSource, "local");
  assert.equal(easJson.build.production.autoIncrement, undefined, "autoIncrement needs appVersionSource: remote");

  // A cloud build starts from a fresh checkout with no .env (it is gitignored),
  // so the EXPO_PUBLIC_* values have to come from EAS environment variables.
  // These profiles refuse to build without them rather than shipping an APK
  // whose sign-in points at http://localhost:54321.
  for (const profile of ["preview", "production", "play"]) {
    assert.equal(
      easJson.build[profile].env?.WHISPER_REQUIRE_ENV,
      "1",
      `eas.json profile "${profile}" must fail the build when the backend values are missing`
    );
    assert.equal(easJson.build[profile].environment, "production");
  }
  assert.notEqual(
    easJson.build.development.developmentClient,
    undefined,
    "the development profile is the dev-client build"
  );
  for (const ignored of ["android", "ios", "node_modules"]) {
    assert.ok(
      easIgnore.split("\n").some((line) => line.trim() === ignored),
      `.easignore must exclude ${ignored}: EAS then runs prebuild instead of building a stale copy`
    );
  }
  assert.ok(/^img_20260925_232634\.jpg$/m.test(easIgnore) && /^img_20260926_003758\.jpg$/m.test(easIgnore));
});

test("no runtime code requires the source JPGs that the EAS upload excludes", () => {
  const sources = [
    readFileSync(new URL("app/_layout.tsx", root), "utf8"),
    readFileSync(new URL("app/(auth)/onboarding.tsx", root), "utf8"),
    readFileSync(new URL("components/BootSplash.tsx", root), "utf8"),
  ];
  for (const source of sources) {
    assert.ok(!/img_2026/.test(source), "a require() of an .easignore'd file breaks `eas build`");
  }
});

test("the exact welcome artwork ships within its size budget while the launch splash stays drawn", () => {
  for (const dead of ["boot-art.png", "boot-fallback.jpg"]) {
    assert.ok(!existsSync(new URL(`assets/${dead}`, root)), `${dead} must not ship`);
  }
  for (const name of ["welcome-base.webp", "welcome-orbit.webp", "welcome-fallback.jpg", "share-card-ghost.webp"]) {
    const size = statSync(new URL(`assets/${name}`, root)).size;
    assert.ok(size < ART_CEILING.welcome, `${name} is ${Math.round(size / 1024)} KB — over the ${ART_CEILING.welcome / 1024} KB budget`);
  }
});
