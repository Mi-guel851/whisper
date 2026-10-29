import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import * as policy from "../lib/observePolicy.ts";

import {
  OBSERVE_EVENT_PHASES,
  canMarkObserveInteractive,
  makeSafeObserveError,
  makeSafeObserveEvent,
} from "../lib/observePolicy.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("staging is fail-closed and both official native modules are excluded", () => {
  const pkg = JSON.parse(read("../package.json"));
  assert.ok(pkg.dependencies["expo-observe"]);
  assert.ok(pkg.expo.autolinking.exclude.includes("expo-observe"));
  assert.ok(pkg.expo.autolinking.exclude.includes("expo-app-metrics"));
  const bridge = read("../lib/observeBridge.ts");
  assert.match(bridge, /OBSERVE_PRIVACY_LOCKED = true/);
  assert.match(bridge, /if \(!OBSERVE_PRIVACY_LOCKED\)/);
  assert.match(bridge, /dispatchingEnabled: false/);
  assert.match(bridge, /dispatchInDebug: false/);
  assert.match(bridge, /"expo-router": false/);
  assert.match(bridge, /if \(!sdk\) return/);
  assert.match(bridge, /MAX_PER_NAME_PER_LAUNCH = 40/);
});

test("the locked bridge never evaluates the Observe SDK or records anything", () => {
  const require = createRequire(import.meta.url);
  const loadTsx = require("./helpers/load-tsx.cjs");
  let imports = 0;
  const bridge = loadTsx(fileURLToPath(new URL("../lib/observeBridge.ts", import.meta.url)), {
    "./observePolicy": policy,
    __fallback: (request) => {
      if (request === "expo-observe") { imports++; throw new Error("SDK should not be imported"); }
      return undefined;
    },
  });
  assert.equal(bridge.getObserveSdk(), null);
  assert.equal(bridge.beginObserveTiming(), undefined);
  assert.doesNotThrow(() => bridge.recordObserveEvent("whisper.message", "optimistic"));
  assert.doesNotThrow(() => bridge.reportObserveError("route_render"));
  assert.equal(imports, 0);
});

test("events only allow fixed names, fixed phases, and a coarse bounded duration", () => {
  for (const [name, phases] of Object.entries(OBSERVE_EVENT_PHASES)) {
    for (const phase of phases) {
      assert.deepEqual(makeSafeObserveEvent(name, phase, 1234), {
        name,
        attributes: { phase, duration_ms: 1200 },
      });
    }
  }
  assert.equal(makeSafeObserveEvent("__proto__", "requested"), null);
  assert.equal(makeSafeObserveEvent("whisper.message", "user-secret"), null);
  assert.equal(makeSafeObserveEvent("secret@example.test", "acknowledged"), null);
  assert.equal(makeSafeObserveEvent("whisper.message", "requested"), null);
  assert.deepEqual(makeSafeObserveEvent("whisper.upload", "failed", Infinity), {
    name: "whisper.upload", attributes: { phase: "failed" },
  });
  assert.deepEqual(makeSafeObserveEvent("whisper.upload", "failed", "private-body"), {
    name: "whisper.upload", attributes: { phase: "failed" },
  });
  assert.equal(makeSafeObserveEvent("whisper.message", "acknowledged", 999_999_999).attributes.duration_ms, 600_000);
  assert.equal(makeSafeObserveEvent("whisper.message", "optimistic", -1).attributes.duration_ms, undefined);
});

test("caught reports contain no original exception, component stack, route, or generated stack", () => {
  const safe = makeSafeObserveError("route_render");
  assert.equal(safe.message, "Whisper route_render");
  assert.equal(safe.name, "WhisperObservedError");
  assert.equal(safe.stack, undefined);
  assert.equal(makeSafeObserveError("private-message@example.test"), null);
  assert.equal(makeSafeObserveError({ message: "private message" }), null);
});

test("TTI requires the focused usable destination after auth, theme, and splash", () => {
  const ready = { focused: true, screenReady: true, sessionReady: true, themeReady: true, splashDone: true };
  assert.equal(canMarkObserveInteractive(ready), true);
  for (const key of Object.keys(ready)) {
    assert.equal(canMarkObserveInteractive({ ...ready, [key]: false }), false, `${key} gates TTI`);
  }
  const hook = read("../lib/useObserveScreenReady.ts");
  assert.match(hook, /splashPhase === "done"/);
  assert.match(hook, /navigation\.isFocused\(\)/);
  assert.match(hook, /requestAnimationFrame/);
  assert.match(hook, /marked\.current/);
  assert.doesNotMatch(read("../app/index.tsx"), /useObserveScreenReady/);
});

test("readiness is staged on the actual welcome, login, home, inbox, conversation and feed screens", () => {
  const screens = [
    ["../app/(auth)/onboarding.tsx", /useObserveScreenReady\(laidOut && artworkReady\)/],
    ["../app/(auth)/login.tsx", /useObserveScreenReady\(true\)/],
    ["../app/(tabs)/feed.tsx", /useObserveScreenReady\(Boolean\(userId\) && \(!preview\.loading \|\| previewTimedOut\)\)/],
    ["../app/(tabs)/dms.tsx", /useObserveScreenReady\(Boolean\(userId\) && !loading\)/],
    ["../app/conversation.tsx", /useObserveScreenReady\(Boolean\(userId && conversationId\) && !loading && !openSkeleton\)/],
    ["../screens/feed/PublicFeedScreen.tsx", /useObserveScreenReady\(!loading && !skeletonScreen\)/],
  ];
  for (const [file, pattern] of screens) assert.match(read(file), pattern, file);
  assert.match(read("../app/_layout.tsx"), /<StagedObserveRoot>[\s\S]*<RootShell \/>/);
  assert.match(read("../components/StagedObserveRoot.tsx"), /getObserveSdk\(\)\?\.ObserveRoot/);
});

test("optimistic scheduling is distinguished from server acknowledgement and offline queue", () => {
  const conversation = read("../app/conversation.tsx");
  const send = conversation.slice(conversation.indexOf("const send = useCallback("));
  const optimistic = send.indexOf('recordObserveEvent("whisper.message", "optimistic"');
  const network = send.indexOf("await sendMessage(");
  const queued = send.indexOf('recordObserveEvent("whisper.message", "queued"');
  const acknowledged = send.indexOf('recordObserveEvent("whisper.message", "acknowledged"');
  assert.ok(optimistic >= 0 && network > optimistic);
  assert.ok(queued > network && acknowledged > network);
});

test("feed, upload, sync and call events stay coarse and pass no workflow data", () => {
  const call = read("../components/calls/CallSessionProvider.tsx");
  const start = call.indexOf("const previousObservedStatus");
  const end = call.indexOf("}, [call.status]);", start);
  const hook = call.slice(start, end);
  assert.ok(start >= 0 && end > start);
  assert.match(hook, /recordObserveEvent\("whisper.call", "setup"\)/);
  assert.match(hook, /recordObserveEvent\("whisper.call", "connected"\)/);
  assert.match(hook, /recordObserveEvent\("whisper.call", "ended"\)/);
  assert.doesNotMatch(hook, /call\.(peerId|callId|conversationId|direction|startedAt|remoteStreamUrl)/);
  assert.match(read("../screens/feed/PublicFeedScreen.tsx"), /recordObserveEvent\("whisper.feed", "loaded", observeStartedAt\)/);
  assert.match(read("../lib/uploads.ts"), /recordObserveEvent\("whisper.upload", "failed", observeStartedAt\)/);
  assert.match(read("../lib/outbox.ts"), /recordObserveEvent\(\s*"whisper.outbox"/);
});

test("source-map upload is configured on existing EAS build profiles without changing the project link", () => {
  const eas = JSON.parse(read("../eas.json"));
  const pkg = JSON.parse(read("../package.json"));
  assert.equal(eas.cli.version, ">= 24.9.0");
  assert.match(pkg.scripts.ota, /--upload-source-maps/);
  for (const name of ["development", "preview", "production", "production-apk", "play"]) {
    assert.equal(eas.build[name].uploadSourceMaps, true, name);
  }
  const app = JSON.parse(read("../app.json")).expo;
  assert.equal(app.extra.eas.projectId, "3da60b01-d9c1-4966-ac16-456dbf0d7d7c");
  assert.equal(app.updates.url, `https://u.expo.dev/${app.extra.eas.projectId}`);
});
