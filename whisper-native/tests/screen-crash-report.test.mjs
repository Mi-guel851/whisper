import { test } from "node:test";
import assert from "node:assert/strict";
import { formatScreenCrashReport } from "../lib/screenCrashReport.ts";

const report = (message, extra = {}) => formatScreenCrashReport({
  route: "conversation-2468-secret-instance",
  error: { name: "TypeError", message, stack: "TypeError: private text\n    at ConversationScreen (https://secret.example/bundle?token=secret:12:345)" },
  componentStack: "\n    at ConversationScreen (file:///secret/path:20:10)\n    at RouteErrorBoundary (at root:1:2)",
  appVersion: "1.2.0",
  platform: "android",
  osVersion: 15,
  ...extra,
});

test("report gives structural context without raw content, credentials, paths, or route IDs", () => {
  const value = report("Cannot read properties of undefined (reading 'privateContent')");
  assert.match(value, /App: 1\.2\.0; android 15/);
  assert.match(value, /Screen: conversation\n/);
  assert.match(value, /TypeError; Cannot read a property from undefined/);
  assert.match(value, /ConversationScreen > RouteErrorBoundary/);
  assert.match(value, /ConversationScreen @ 12:345/);
  for (const secret of ["privateContent", "private text", "secret", "2468", "https:", "file:", "token="]) {
    assert.doesNotMatch(value, new RegExp(secret));
  }
});

test("arbitrary runtime error text, object data, and untrusted device metadata are omitted", () => {
  const value = report("Objects are not valid as a React child (found: {password: hunter2})", {
    route: undefined,
    error: { name: "hunter2", message: "Objects are not valid as a React child (found: {password: hunter2})", stack: "Error: hunter2" },
    componentStack: "\n    at Screen (params: hunter2)",
    appVersion: "1.0/credential",
    platform: "hunter2",
    osVersion: "hunter2",
  });
  assert.match(value, /App: unknown; unknown unknown/);
  assert.match(value, /Error: Error; Invalid React child/);
  assert.doesNotMatch(value, /hunter2|password|credential/);
  assert.match(report("token=not-a-safe-message"), /Details omitted for privacy/);
});

test("known hook and render failures receive useful categories", () => {
  assert.match(report("Rendered fewer hooks than expected. This may be caused by an accidental early return statement."), /Rendered fewer hooks than before/);
  assert.match(report("Maximum update depth exceeded. This can happen when a component repeatedly calls setState"), /Maximum update depth exceeded/);
  assert.match(report("secretName is not a function (it is undefined)"), /A value is not a function/);
  assert.doesNotMatch(report("secretName is not a function (it is undefined)"), /secretName/);
});


test("untrusted component names, function names and unknown routes are not copied", () => {
  const value = report("secretMessage", {
    route: "AccountIdentifier",
    error: { name: "Error", message: "secretMessage", stack: "Error: secretMessage\n    at MessageFromAlice (file:///private.js:8:11)" },
    componentStack: "\n    at MessageFromAlice (file:///private.js:8:11)\n    at ConversationScreen (file:///private.js:8:11)",
  });
  assert.match(value, /Screen: unknown/);
  assert.match(value, /Components: ConversationScreen/);
  assert.match(value, /Frames: @ 8:11/);
  assert.doesNotMatch(value, /AccountIdentifier|MessageFromAlice|secretMessage|private/);
});
