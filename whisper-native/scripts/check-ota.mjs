#!/usr/bin/env node
/**
 * Is this project able to publish — and actually receive — an OTA update?
 *
 *   npm run check:ota
 *
 * Over-the-air publishing fails in ways that are silent until a user's app is
 * already broken, so the four things that must agree are checked here, together,
 * before anything is published:
 *
 *   1. **`expo-updates` is installed.** It is the client that downloads and
 *      runs a new bundle. Without it in the *binary*, nothing you publish can
 *      ever arrive — a JS change is compiled into Hermes bytecode inside the
 *      APK and that is the end of it.
 *   2. **`updates.url` matches this project's id.** The URL is
 *      `https://u.expo.dev/<projectId>`, and the id comes from
 *      `extra.eas.projectId`. A stale id publishes to a project nobody is
 *      running, which looks exactly like "the update did not apply".
 *   3. **The runtime version is real.** `eas update` only serves a bundle to
 *      binaries whose runtime version matches. With the `appVersion` policy
 *      that value is `expo.version`, so bumping `version` starts a NEW runtime
 *      that every already-installed build is excluded from by design.
 *   4. **The channel agrees everywhere.** A build subscribes to the channel in
 *      its `expo-channel-name` request header (app.json for local builds,
 *      `eas.json → build.*.channel` for EAS builds). Publishing to a channel no
 *      binary subscribes to reaches nobody.
 *
 * Exit code 1 means "do not publish yet" — each problem is printed with the
 * exact file and value to change.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = path.resolve(HERE, "..");

function readJson(file) {
  return JSON.parse(readFileSync(file, "utf8"));
}

/** Everything this file knows, so the test suite can assert on it directly. */
export function inspectOta(root = DEFAULT_ROOT) {
  const appJson = readJson(path.join(root, "app.json")).expo ?? {};
  const pkg = readJson(path.join(root, "package.json"));
  const eas = readJson(path.join(root, "eas.json"));

  const projectId = appJson.extra?.eas?.projectId ?? null;
  const updates = appJson.updates ?? {};
  const runtimeVersion = appJson.runtimeVersion ?? null;
  const policy = typeof runtimeVersion === "object" ? runtimeVersion.policy : runtimeVersion;
  /* `appVersion` means the runtime is the app version, so this is the string
     that will be stamped into the binary. */
  const effectiveRuntimeVersion = policy === "appVersion" ? String(appJson.version ?? "") : policy;

  const declaredChannel = updates.requestHeaders?.["expo-channel-name"] ?? null;
  const buildChannels = Object.entries(eas.build ?? {})
    .filter(([, profile]) => !profile.developmentClient)
    .map(([name, profile]) => ({ name, channel: profile.channel ?? null }));

  const dependencyRange = pkg.dependencies?.["expo-updates"] ?? null;
  const installed =
    existsSync(path.join(root, "node_modules", "expo-updates", "app.plugin.js")) ||
    existsSync(path.join(root, "node_modules", "expo-updates", "package.json"));

  const problems = [];
  const notes = [];

  if (!dependencyRange) {
    problems.push(
      "whisper-native/package.json has no `expo-updates` dependency, so no binary can ever receive an update."
    );
  }

  if (!installed) {
    notes.push(
      "`node_modules/expo-updates` is not installed in this checkout — run `npm install` in whisper-native/ before a build or `npm run ota`."
    );
  }

  if (updates.enabled !== true) {
    problems.push("app.json → expo.updates.enabled is not `true`.");
  }

  if (!projectId) {
    problems.push("app.json → expo.extra.eas.projectId is missing, so the update URL cannot be formed.");
  } else if (updates.url !== `https://u.expo.dev/${projectId}`) {
    problems.push(
      `app.json → expo.updates.url is ${JSON.stringify(updates.url ?? null)} but this project's id is ${projectId}; it must be "https://u.expo.dev/${projectId}".`
    );
  }

  if (policy !== "appVersion") {
    notes.push(
      `runtimeVersion policy is ${JSON.stringify(policy)}. That is supported, but this project ships local APKs by hand, and \`appVersion\` keeps the value readable ("${effectiveRuntimeVersion}").`
    );
  }

  if (!declaredChannel) {
    problems.push(
      "app.json → expo.updates.requestHeaders['expo-channel-name'] is missing: a locally built APK (`npm run apk`) would subscribe to no channel and never receive an update."
    );
  }

  for (const { name, channel } of buildChannels) {
    if (!channel) {
      problems.push(`eas.json → build.${name} has no \`channel\`, so an EAS build of that profile subscribes to nothing.`);
    } else if (declaredChannel && channel !== declaredChannel && name !== "play") {
      problems.push(
        `eas.json → build.${name}.channel is "${channel}" but app.json declares "${declaredChannel}". Publishing to one leaves the other profile behind.`
      );
    }
    /* Store builds must NOT share the direct channel: distribution is
       env-inlined into the JS bundle, so a direct OTA on a shared channel
       would enable external Paystack checkout inside the Play build. */
    if (name === "play" && channel === declaredChannel) {
      problems.push(
        "eas.json → build.play.channel shares the direct channel; store builds need their own channel (production-store) so a direct OTA cannot flip coin gating."
      );
    }
  }

  return {
    version: appJson.version ?? null,
    runtimeVersion: effectiveRuntimeVersion,
    channel: declaredChannel,
    url: updates.url ?? null,
    dependencyRange,
    installed,
    buildChannels,
    problems,
    notes,
  };
}

export function audit(root = DEFAULT_ROOT) {
  const info = inspectOta(root);
  console.log("Whisper — OTA update readiness\n");
  console.log(`  app version        ${info.version ?? "(none)"}`);
  console.log(`  runtime version    ${info.runtimeVersion ?? "(none)"}   ← binaries must match this exactly`);
  console.log(`  channel            ${info.channel ?? "(none)"}`);
  console.log(`  update url         ${info.url ?? "(none)"}`);
  console.log(`  expo-updates       ${info.dependencyRange ?? "(absent)"}${info.installed ? " (installed)" : " (not installed here)"}`);
  console.log(
    `  build channels     ${info.buildChannels.map((entry) => `${entry.name}=${entry.channel ?? "-"}`).join(", ") || "(none)"}`
  );

  for (const note of info.notes) console.log(`\n  note: ${note}`);
  if (info.problems.length) {
    console.log("\n✖ Not ready to publish:");
    for (const problem of info.problems) console.log(`  - ${problem}`);
    return false;
  }

  console.log(
    `\n✓ Ready. Publishing sends a bundle to every installed build whose runtime version is ` +
      `${info.runtimeVersion} on channel "${info.channel}".\n` +
      "  Builds that predate expo-updates — or that report another runtime version — are not updated " +
      "and need a new binary."
  );
  return true;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (!audit()) process.exit(1);
}
