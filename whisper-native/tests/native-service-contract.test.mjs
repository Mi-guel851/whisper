/*
 * NATIVE SERVICE CONTRACT — the three properties the Android integration must
 * keep that a TypeScript type cannot express.
 *
 *   1. An OTA update must not crash a binary that predates a native module.
 *   2. The foreground service must actually exist when Android refused to
 *      start it while the app was in the background.
 *   3. The ongoing-call notification must not be deferred by Android 12+
 *      when the service starts while the app is in the background.
 *
 * Each of these was a real defect found by reading the platform contract
 * against the code, not a hypothetical: (1) was a static `import` of a module
 * added after the last shipped APK, (2) was a Kotlin comment promising a
 * behaviour nothing implemented, and (3) was the platform default silently
 * hiding the only way back into a live call.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

const bars = read("../lib/systemBars.ts");
const provider = read("../components/calls/CallSessionProvider.tsx");

test("a native module added by an update cannot crash an older binary (OTA)", () => {
  /* `expo-navigation-bar`'s Android entry is
     `requireNativeModule("ExpoNavigationBar")` at module scope, and that throws
     when the native half is absent. A static import would therefore throw while
     Metro is still evaluating the bundle — before any try/catch in this file —
     and an OTA update landing on an APK that predates the module would crash on
     launch. It must be resolved inside a guarded call. */
  assert.doesNotMatch(
    bars,
    /^import\s+\*\s+as\s+\w+\s+from\s+"expo-navigation-bar"/m,
    "a static runtime import crashes a binary without the native module"
  );
  assert.match(bars, /import type \* as NavigationBarApi from "expo-navigation-bar"/);
  assert.match(bars, /navigationBarModule = require\("expo-navigation-bar"\)/);
  assert.match(bars, /catch \{\s*navigationBarModule = null;/);
  /* Cached: a failed load must not retry (and throw again) on every theme flip. */
  assert.match(bars, /if \(navigationBarModule !== undefined\) return navigationBarModule;/);
  /* And the null case is a no-op, not a crash. */
  assert.match(bars, /const bar = navigationBar\(\);\s*if \(!bar\) return;/);
});

test("the foreground service is re-asserted when the app comes back", () => {
  /* Android 12+ refuses a foreground-service start from the background. The
     Kotlin bridge swallows that refusal (the call survives), and its comment
     promises the notification "will appear when the app is next in the
     foreground". This is the JS half of that promise: returning to `active`
     re-runs the same start, which the service treats as an update. */
  assert.match(provider, /const startService = \(\) =>\s*syncCallForeground\(\{/);
  assert.match(provider, /startService\(\);/);
  assert.match(
    provider,
    /const subscription = AppState\.addEventListener\("change", \(state\) => \{\s*if \(state === "active"\) startService\(\);/,
    "the refused start is retried on the next foreground"
  );
  assert.match(provider, /return \(\) => subscription\.remove\(\);/);
  /* The retry must carry the live call's own state, not a stale snapshot. */
  assert.match(provider, /\[call\.conversationId, call\.muted, call\.startedAt, call\.status, call\.remoteRinging, name\]/);
});

test("the ongoing-call notification is not deferred by Android 12+", async () => {
  const plugin = await import("../plugins/withWhisperCallService.js");
  const sources = plugin.default.kotlinSources("com.whisper.app");
  const service = sources.service;

  /* The platform default hides a background-started FGS notification for up to
     ten seconds. For a call, that notification is the only way back into the
     app, so it must ask for immediate display — on API 31+, where the flag
     exists. */
  assert.match(service, /Build\.VERSION\.SDK_INT >= Build\.VERSION_CODES\.S/);
  assert.match(
    service,
    /builder\.setForegroundServiceBehavior\(NotificationCompat\.FOREGROUND_SERVICE_IMMEDIATE\)/
  );
  /* A chronometer, not a JS ticker, and no repeated sound on update. */
  assert.match(service, /\.setUsesChronometer\(startedAt > 0L\)/);
  assert.match(service, /\.setOnlyAlertOnce\(true\)/);
});

test("losing the microphone type never loses the call", async () => {
  const plugin = await import("../plugins/withWhisperCallService.js");
  const service = plugin.default.kotlinSources("com.whisper.app").service;

  /* Android 14 enforces the declared foreground-service type: starting with
     `microphone` can throw when the app is not eligible for a microphone start
     from the background. The fallback chain is microphone|phoneCall → phoneCall →
     plain, so the notification (and the process) survive a refusal instead of
     the service dying with the call. */
  const chain = service.slice(
    service.indexOf("private fun startForegroundCompat"),
    service.indexOf("override fun onDestroy")
  );
  const types = chain.match(/ServiceInfo\.FOREGROUND_SERVICE_TYPE_[A-Z_]+/g) ?? [];
  assert.deepEqual(types, [
    "ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE",
    "ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL",
    "ServiceInfo.FOREGROUND_SERVICE_TYPE_PHONE_CALL",
  ]);
  assert.match(chain, /startForeground\(NOTIFICATION_ID, notification\)/, "plain start is the last resort");
  /* Every attempt is guarded (the outer try plus one wrap per fallback): an
     exception escaping here would kill the call along with the service. */
  assert.equal((chain.match(/catch \(_?:? Exception\)/g) ?? []).length, 3);
});

/* ------------------------------------------------------------------ */
/* The generated Kotlin has never been compiled here (no Android SDK). */
/* ------------------------------------------------------------------ */

/**
 * Braces and parentheses outside comments and string literals.
 *
 * Not a compiler: a template edit that drops a closing brace, or a `$` that
 * stops interpolating, would otherwise reach Gradle — and Gradle only runs on
 * a machine with the SDK. This catches the corruption that is cheap to make
 * and impossible to see in review.
 */
function balance(src) {
  let i = 0;
  let braces = 0;
  let parens = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "/") {
      while (i < src.length && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) i++;
      i += 2;
      continue;
    }
    if (src.startsWith('"""', i)) {
      i += 3;
      while (i < src.length && !src.startsWith('"""', i)) i++;
      i += 3;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      i++;
      while (i < src.length && src[i] !== quote) {
        if (src[i] === "\\") i++;
        i++;
      }
      i++;
      continue;
    }
    if (c === "{") braces++;
    else if (c === "}") braces--;
    else if (c === "(") parens++;
    else if (c === ")") parens--;
    if (braces < 0 || parens < 0) return { braces, parens };
    i++;
  }
  return { braces, parens };
}

test("every generated Kotlin source is structurally balanced", async () => {
  const call = await import("../plugins/withWhisperCallService.js");
  const incoming = await import("../plugins/withWhisperIncomingCall.js");
  const sources = call.default.kotlinSources("com.whisper.app");
  const generated = {
    "WhisperCallService.kt": sources.service,
    "WhisperCallActionReceiver.kt": sources.receiver,
    "WhisperCallModule.kt": sources.module,
    "WhisperCallPackage.kt": sources.pkg,
    "WhisperIncomingCall.kt": incoming.default.WHISPER_INCOMING_CALL_KOTLIN,
  };
  /* The call service is ours; the ringing-channel object lives inside the
     patched expo-notifications package, which is why its package differs. */
  const packages = {
    "WhisperCallService.kt": /^package com\.whisper\.app\.calls/,
    "WhisperCallActionReceiver.kt": /^package com\.whisper\.app\.calls/,
    "WhisperCallModule.kt": /^package com\.whisper\.app\.calls/,
    "WhisperCallPackage.kt": /^package com\.whisper\.app\.calls/,
    "WhisperIncomingCall.kt": /^package expo\.modules\.notifications\.whisper/,
  };
  for (const [name, source] of Object.entries(generated)) {
    assert.deepEqual(balance(source), { braces: 0, parens: 0 }, `${name} is unbalanced`);
    assert.match(source, packages[name], `${name} declares its package`);
  }
});

test("a channel opened for a one-way broadcast cannot leave signaling deaf", () => {
  /* `broadcast()` creates a channel when nobody is listening yet, and that
     channel has no `.on("call-signal")`. If `subscribe()` later reused it, the
     listeners map would fill while no signal ever arrived: the caller would
     ring, and the answer would never reach it. A stored channel without a
     handler must be replaced, not adopted. */
  const signaling = read("../lib/calls/signaling.ts");
  assert.match(signaling, /private listening = new Set<string>\(\);/);
  assert.match(
    signaling,
    /const orphan = this\.channels\.get\(conversationId\);\s*if \(orphan && !this\.listening\.has\(conversationId\)\) \{\s*supabase\.removeChannel\(orphan\);/,
    "a listener-less channel is torn down before the listening one is built"
  );
  assert.match(signaling, /this\.listening\.add\(conversationId\);/);
  assert.match(signaling, /this\.listening\.delete\(conversationId\);/);
});

