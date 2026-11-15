import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { callStatusCopy } from "../lib/calls/callStatusCopyCore.ts";
import {
  callSurfaceFor,
  isLiveCall,
  shouldMinimizeOnRouteChange,
} from "../lib/calls/callSurfacePolicy.ts";

/**
 * THE CALL OUTLIVES THE SCREEN.
 *
 * Two independent defects produced "I can't use Whisper during a call":
 *
 *   1. the minimized pill was rendered INSIDE a full-screen React Native
 *      Modal, which owns a native window and swallows every touch beneath it,
 *      so the app could not be navigated while the call was alive;
 *   2. nothing kept the process foregrounded once Android backgrounded the
 *      app, so the platform was free to freeze the peer connection and the
 *      audio session.
 *
 * These checks pin the structural fix for (1) and the service contract for (2).
 * They do NOT claim a device test: no Android emulator or SDK exists in this
 * environment. See the verification report.
 */

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const provider = read("../components/calls/CallSessionProvider.tsx");
const session = read("../lib/calls/callSession.ts");
const bridge = read("../lib/calls/callForeground.ts");

test("call status copy is shared, and starts counting only once connected", () => {
  const now = 1_000_000;
  assert.equal(callStatusCopy("outgoing", null, now), "Calling…");
  assert.equal(callStatusCopy("outgoing", null, now, true), "Ringing…");
  assert.equal(callStatusCopy("connecting", null, now), "Connecting…");
  assert.equal(callStatusCopy("reconnecting", null, now), "Reconnecting…");
  assert.equal(callStatusCopy("in_call", now - 65_000, now), "1:05");
  assert.equal(callStatusCopy("in_call", null, now), "0:00");
});

test("the minimized pill is not inside a Modal", () => {
  /* The pill is rendered as a box-none sibling of the navigator: the layer is
     always mounted (so it can be measured) and only the pill inside it is
     gated, with taps passing through whenever it is hidden. */
  assert.match(provider, /<View style=\{styles\.pillLayer\} pointerEvents=\{showPill \? "box-none" : "none"\}/);
  assert.match(provider, /\{showPill \? <InCallPill/);
  assert.match(provider, /pillLayer: \{[\s\S]{0,200}zIndex: 90/);
  /* …and the Modal is gated on the full sheet, never on the pill. */
  assert.match(provider, /\{showSheet \? \(\n\s*<Modal/);
  assert.match(provider, /visible\n\s*animationType="fade"/);
  assert.doesNotMatch(provider, /visible=\{Boolean\(sheetStatus\)\}/);
  /* The pill keeps every state the sheet has. */
  assert.match(provider, /<InCallPill[\s\S]{0,500}onExpand=\{expand\}[\s\S]{0,200}onToggleMute=\{toggleMute\}[\s\S]{0,120}onHangUp=\{hangUp\}/);
});

test("the call session is a singleton, independent of any screen", () => {
  assert.match(session, /export const callSession = new CallSession\(\);/);
  assert.match(provider, /useSyncExternalStore\(callSession\.subscribe, callSession\.getSnapshot\)/);
  /* Mounted once at the root, above every route. */
  const root = read("../app/_layout.tsx");
  assert.match(root, /<CallSessionProvider \/>/);
  /* Navigating between routes does not unmount it, and unmounting the provider
     (a full reload) stops the service instead of leaving a phantom count. */
  assert.match(provider, /return \(\) => \{\n\s*if \(Platform\.OS === "android"\) stopCallForeground\(\);/);
});

test("backgrounding does not hang up; resume judges the transport", () => {
  const start = provider.indexOf('AppState.addEventListener("change"');
  const end = provider.indexOf('}, [call.status]);', start);
  const appState = provider.slice(start, end);
  assert.match(appState, /callSession\.checkHealth\(\)/);
  assert.doesNotMatch(appState, /hangUp\(/);
  /* The engine itself has no AppState listener that could end a call. */
  assert.doesNotMatch(session, /AppState/);
});

test("the foreground service starts for active calls, updates on mute, and stops after", () => {
  assert.match(provider, /call\.status === "outgoing" \|\|/);
  assert.match(provider, /call\.status === "connecting" \|\|/);
  assert.match(provider, /call\.status === "reconnecting" \|\|/);
  assert.match(provider, /call\.status === "in_call"/);
  assert.match(provider, /syncCallForeground\(\{/);
  assert.match(provider, /subtitle: callStatusCopy\(call\.status, call\.startedAt, Date\.now\(\), call\.remoteRinging\)/);
  assert.match(provider, /startedAt: call\.startedAt \?\? 0/);
  assert.match(provider, /muted: call\.muted/);
  assert.match(provider, /stopCallForeground\(\);/);
  /* Duration is the notification's own chronometer, not a JS interval. */
  assert.match(bridge, /startedAt: state\.startedAt > 0 \? state\.startedAt : 0/);
});

test("notification buttons route into the same call engine", () => {
  assert.match(provider, /subscribeCallNotificationActions\(\(action\) => \{/);
  assert.match(provider, /if \(action === "end"\) hangUp\(\);/);
  assert.match(provider, /else if \(action === "mute"\) toggleMute\(\);/);
  /* Tapping the body brings the app forward; the root provider is already the
     live call, so no second session or navigation clone is created. */
  assert.match(bridge, /no[\s\S]{0,20}deep link, and no second session/);
});

test("every bridge call is guarded, so Expo Go and iOS still work", () => {
  assert.match(bridge, /if \(Platform\.OS !== "android"\) return null;/);
  assert.match(bridge, /if \(!candidate \|\| typeof candidate\.start !== "function"\) return null;/);
  assert.match(bridge, /try \{\s*bridge\.start\?\./);
  assert.match(bridge, /catch \(error\) \{/);
  assert.doesNotMatch(bridge, /throw new Error\("WhisperCallService/);
});

test("the generated Android project declares the service, its type and its permissions", async () => {
  const plugin = await import("../plugins/withWhisperCallService.js");
  const sources = plugin.default.kotlinSources("com.whisper.app");

  assert.match(sources.service, /class WhisperCallService : Service\(\)/);
  assert.match(sources.service, /ServiceInfo\.FOREGROUND_SERVICE_TYPE_MICROPHONE or/);
  assert.match(sources.service, /ServiceInfo\.FOREGROUND_SERVICE_TYPE_PHONE_CALL/);
  assert.match(sources.service, /startForeground\(/);
  assert.match(sources.service, /NotificationChannel\(/);
  assert.match(sources.service, /IMPORTANCE_LOW/);
  assert.match(sources.service, /setUsesChronometer\(startedAt > 0L\)/);
  assert.match(sources.service, /NotificationCompat\.CATEGORY_CALL/);
  assert.match(sources.service, /"End call"/);
  assert.match(sources.service, /"Open call"|"Unmute"/);
  assert.match(sources.service, /PendingIntent\.FLAG_IMMUTABLE/);
  assert.match(sources.service, /START_NOT_STICKY/);

  assert.match(sources.receiver, /class WhisperCallActionReceiver : BroadcastReceiver\(\)/);
  assert.match(sources.receiver, /WhisperCallModule\.emit\("end"\)/);
  assert.match(sources.receiver, /WhisperCallModule\.emit\("mute"\)/);

  assert.match(sources.module, /override fun getName\(\): String = "WhisperCallService"/);
  assert.match(sources.module, /fun start\(options: ReadableMap\)/);
  assert.match(sources.module, /fun stop\(\)/);
  assert.match(sources.module, /fun addListener\(eventName: String\)/);
  assert.match(sources.module, /fun removeListeners\(count: Double\)/);
  assert.match(sources.pkg, /class WhisperCallPackage : ReactPackage/);

  const pluginSource = read("../plugins/withWhisperCallService.js");
  assert.match(pluginSource, /"android:foregroundServiceType": "microphone\|phoneCall"/);
  assert.match(pluginSource, /"android:stopWithTask": "false"/);
  assert.match(pluginSource, /"android:exported": "false"/);
  assert.match(pluginSource, /FOREGROUND_SERVICE_MICROPHONE/);
  assert.match(pluginSource, /FOREGROUND_SERVICE_DATA_SYNC/);
  /* The JS bridge is registered in MainApplication, and the anchor fails loudly. */
  assert.match(pluginSource, /add\(WhisperCallPackage\(\)\)/);
  assert.match(pluginSource, /could not find `PackageList\(this\)\.packages\.apply \{`/);

  const appJson = JSON.parse(read("../app.json"));
  assert.ok(
    appJson.expo.plugins.some((entry) => entry === "./plugins/withWhisperCallService"),
    "the plugin is wired into every prebuild"
  );
  /* Android 14+ requires the matching permissions at the manifest level too. */
  const permissions = appJson.expo.android.permissions;
  assert.ok(permissions.includes("android.permission.RECORD_AUDIO"));
  assert.ok(permissions.includes("android.permission.FOREGROUND_SERVICE_MICROPHONE"));
});

/* ------------------------------------------------- following the user ---- */

test("a ring owns the screen, a live call follows the route", () => {
  /* The ring is an interruption: it is the full sheet whether or not the user
     was in the middle of something when it arrived. */
  assert.deepEqual(callSurfaceFor({ status: "incoming", minimized: true }), { kind: "ring" });
  assert.deepEqual(callSurfaceFor({ status: "incoming", minimized: false }), { kind: "ring" });
  /* A live call is a sheet while the user is looking at it… */
  for (const status of ["outgoing", "connecting", "reconnecting", "in_call"]) {
    assert.deepEqual(callSurfaceFor({ status, minimized: false }), { kind: "sheet" });
    assert.deepEqual(callSurfaceFor({ status, minimized: true }), { kind: "pill" });
  }
  /* …and nothing at all when there is no call. */
  assert.deepEqual(callSurfaceFor({ status: "idle", minimized: false }), { kind: "none" });
  assert.deepEqual(callSurfaceFor({ status: null, minimized: false }), { kind: "none" });
  assert.equal(isLiveCall("in_call"), true);
  assert.equal(isLiveCall("incoming"), false);
});

test("navigating during a live call shrinks it to the pill, and only then", () => {
  const live = { status: "in_call", minimized: false, previousPathname: "/conversation", pathname: "/profile" };
  assert.equal(shouldMinimizeOnRouteChange(live), true);

  /* The same route is not a navigation. */
  assert.equal(shouldMinimizeOnRouteChange({ ...live, pathname: "/conversation" }), false);
  /* Nothing to shrink, or already shrunk. */
  assert.equal(shouldMinimizeOnRouteChange({ ...live, minimized: true }), false);
  assert.equal(shouldMinimizeOnRouteChange({ ...live, status: "idle" }), false);
  /* A ring must stay answerable — never minimized by a route change. */
  assert.equal(shouldMinimizeOnRouteChange({ ...live, status: "incoming" }), false);
  /* The first frame, before a previous route is known. */
  assert.equal(shouldMinimizeOnRouteChange({ ...live, previousPathname: null }), false);
});

test("the provider asks the policy instead of recomputing the surfaces", () => {
  /* The rule lives in one pure module; the provider consumes it. That is what
     keeps the pill and the sheet mutually exclusive and the automatic shrink
     from being a second, drifting copy of the same logic. */
  assert.match(provider, /import \{ callSurfaceFor, shouldMinimizeOnRouteChange \} from "@\/lib\/calls\/callSurfacePolicy";/);
  assert.match(provider, /const surface = callSurfaceFor\(\{ status: call\.status, minimized: call\.minimized \}\);/);
  assert.match(provider, /const showPill = surface\.kind === "pill";/);
  assert.match(provider, /const showSheet = surface\.kind === "ring" \|\| surface\.kind === "sheet";/);
  assert.match(provider, /if \(\s*shouldMinimizeOnRouteChange\(\{/);
  assert.match(provider, /callSession\.setMinimized\(true\);/);
  /* The route is read from the router, so a deep link or a notification tap
     counts exactly like a tap on the dock. */
  assert.match(provider, /const pathname = usePathname\(\);/);
});

