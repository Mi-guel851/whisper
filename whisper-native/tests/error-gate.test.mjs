/**
 * NOBODY OUTSIDE THIS REPO READS OUR ERRORS.
 *
 * Two halves:
 *
 *   1. The gate itself is RUN. Anything carrying a SQLSTATE, a `PGRST` prefix, a
 *      constraint or policy name, a stack frame, a path, an env var or a
 *      JavaScript runtime message must come out as one calm sentence; the copy
 *      GoTrue and our own RPCs write for people must pass through untouched.
 *
 *   2. The rest of the app is READ. A gate only helps if the screens go through
 *      it, so the shipped `app/`, `components/` and `lib/` sources are scanned
 *      for user-facing sinks that receive raw error text — toasts, inline error
 *      text, and the crash card's detail — and every one must be wrapped.
 *
 * The scan is deliberately shape-based rather than a list of today's call sites:
 * a new `showToast(result.error)` written next month fails this suite.
 */
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

import { loadPureTs } from "../../tests/helpers/load-pure-ts.mjs";
const {
  SAFE_FEATURE_MISSING,
  SAFE_GENERIC,
  SAFE_OFFLINE,
  SAFE_RATE_LIMITED,
  developerModeEnabled,
  isDeveloperEmail,
  isMissingSchema,
  isTransportFailure,
  rawErrorText,
  reportError,
  safeErrorMessage,
  setDeveloperMode,
} = await loadPureTs(new URL("../lib/errors.ts", import.meta.url));

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

/* ===================================================================== *
 * 1. The gate                                                           *
 * ===================================================================== */

/** Everything a person must never see. */
const LEAKS = [
  // PostgREST / Postgres internals. Two of these used to be shown verbatim,
  // because the old gate only asked whether a string "looked readable".
  'new row violates row-level security policy for table "direct_messages"',
  'duplicate key value violates unique constraint "profiles_username_key"',
  'permission denied for table public.admin_bans',
  'relation "public.profiles" does not exist',
  'syntax error at or near "SELECT"',
  'invalid input syntax for type uuid: "abc"',
  "PGRST202: could not find the function public.admin_bans_page()",
  "PGRST116: JSON object requested, multiple (or no) rows returned",
  // Framework and runtime noise.
  "TypeError: undefined is not an object (evaluating 'row.message')",
  "Invariant Violation: requireNativeComponent: \"RNSVGPath\" was not found in the UIManager",
  "Cannot read property 'id' of null",
  // Tooling shapes: paths, env vars, HTTP, JSON dumps.
  "/home/user/whisper/whisper-native/lib/dms.ts:412",
  "EXPO_PUBLIC_SUPABASE_URL is not set",
  "HTTP 500 Internal Server Error",
  '{"error":{"code":"PGRST301"}}',
  "<!DOCTYPE html><html><head><title>502 Bad Gateway",
  "cloudinary upload failed: invalid signature for folder whisper/chat",
];

test("every shape of internal detail comes out as one sentence", () => {
  for (const leak of LEAKS) {
    const shown = safeErrorMessage(leak);
    assert.ok(
      !/pgrst|sqlstate|row-level security|constraint|relation "|permission denied|syntax error|typeerror|invariant|cannot read|node_modules|EXPO_PUBLIC_|cloudinary|http 5\d\d|doctype|whisper\/chat|\/home\//i.test(
        shown
      ),
      `leaked: ${JSON.stringify(shown)} (from ${JSON.stringify(leak)})`
    );
  }
  /* An Error instance and an object payload leak through the same door. */
  assert.equal(safeErrorMessage(new Error(LEAKS[0])), SAFE_GENERIC);
  assert.equal(safeErrorMessage({ message: LEAKS[1], code: "23505" }), SAFE_GENERIC);
});

test("the fallback carries the caller's own words, not the server's", () => {
  assert.equal(safeErrorMessage({ message: LEAKS[0] }, "Couldn't save that setting."), "Couldn't save that setting.");
  assert.equal(safeErrorMessage(new Error("boom"), "Couldn't send that message."), "Couldn't send that message.");
  assert.equal(safeErrorMessage(null), SAFE_GENERIC);
  assert.equal(safeErrorMessage(undefined, "Nothing to show here."), "Nothing to show here.");
  /* A blank or whitespace message is not a message. */
  assert.equal(safeErrorMessage("   ", "Couldn't do that."), "Couldn't do that.");
});

test("copy written for a person still reaches them", () => {
  /* Supabase Auth, which writes end-user strings. */
  assert.equal(safeErrorMessage(new Error("Invalid login credentials")), "Invalid login credentials");
  assert.equal(safeErrorMessage(new Error("Email not confirmed")), "Email not confirmed");
  assert.equal(safeErrorMessage(new Error("User already registered")), "User already registered");
  assert.equal(safeErrorMessage(new Error("Password should be at least 8 characters")), "Password should be at least 8 characters");
  /* The ban trigger's exact sentence. */
  assert.equal(
    safeErrorMessage({ message: "Your account has been restricted from using Whisper.", code: "WH001" }),
    "Your account has been restricted from using Whisper."
  );
  /* Sentences our own migrations raise, read out of the SQL rather than
     imagined — these are the ones a person can act on. */
  for (const sentence of [
    "You need 40 coins to unlock this conversation.",
    "Not enough coins",
    "Conversation not found",
    "Already friends",
    "Calls are only available between accepted friends.",
    "Enter a username.",
    "A whisper needs some words",
    "This conversation is blocked.",
  ]) {
    assert.equal(safeErrorMessage({ message: sentence }), sentence, `lost: ${sentence}`);
  }
  /* OAuth payloads: the description is the half written for a person. */
  assert.equal(
    safeErrorMessage({ error: "access_denied", error_description: "The user denied the request" }),
    "The user denied the request"
  );
});

test("the two failures a person can act on get their own sentence", () => {
  assert.equal(safeErrorMessage(new Error("Failed to fetch")), SAFE_OFFLINE);
  assert.equal(safeErrorMessage(new Error("Network request failed")), SAFE_OFFLINE);
  assert.equal(safeErrorMessage("Load failed"), SAFE_OFFLINE);
  assert.equal(safeErrorMessage({ message: "request timeout" }), SAFE_OFFLINE);
  assert.equal(safeErrorMessage({ message: "Too many requests", code: "429" }), SAFE_RATE_LIMITED);
  /* Release state, not a rule the user broke. */
  assert.equal(safeErrorMessage({ message: "PGRST202: could not find the function public.x()", code: "PGRST202" }), SAFE_FEATURE_MISSING);
  assert.equal(safeErrorMessage("function does not exist"), SAFE_FEATURE_MISSING);
});

test("the app's own plain-string throws still read like the app", () => {
  /* A short, capitalised sentence that arrived as a string is kept — this is the
     recoverable direction: readable copy for people, the generic sentence for
     everything else, and nothing in between. */
  assert.equal(safeErrorMessage("Couldn't open that chat."), "Couldn't open that chat.");
  assert.equal(safeErrorMessage("That file is too large to upload."), "That file is too large to upload.");
  /* …but not a sentence that names internals, even a short one. */
  assert.equal(safeErrorMessage("chat_unlocks read failed"), SAFE_GENERIC);
  assert.equal(safeErrorMessage("fcm token required"), SAFE_GENERIC);
});

test("the raw text survives for the log, and only the log", () => {
  assert.equal(rawErrorText(new Error("boom: internal")), "boom: internal");
  assert.equal(rawErrorText({ message: "permission denied", code: "42501" }), "[42501] permission denied");
  assert.equal(rawErrorText(null), "");
  /* `reportError` hands the sentence back and warns with the detail: this is how
     a developer still reads the real error after the gate swallowed it. */
  const warnings = [];
  const original = console.warn;
  console.warn = (...args) => warnings.push(args.join(" "));
  try {
    const shown = reportError("dms.send", new Error(LEAKS[0]), "Couldn't send that message.");
    assert.equal(shown, "Couldn't send that message.");
    assert.equal(warnings.length, 1, "the detail is logged exactly once");
    assert.ok(warnings[0].includes("row-level security policy"), "the log keeps the real text");
    assert.ok(warnings[0].includes("[dms.send]"), "and says where it came from");
    /* Something already safe is not logged twice. */
    warnings.length = 0;
    assert.equal(reportError("auth", new Error("Invalid login credentials")), "Invalid login credentials");
    assert.deepEqual(warnings, []);
  } finally {
    console.warn = original;
  }
});

test("the developer allowlist is the two operator accounts, and nobody else", () => {
  assert.equal(isDeveloperEmail("mfonisobassey851@gmail.com"), true);
  assert.equal(isDeveloperEmail("  BasseyAniekeme43@Gmail.com "), true);
  for (const other of ["someone@gmail.com", "", "   ", null, undefined, "mfonisobassey851@gmail.com.evil.com"]) {
    assert.equal(isDeveloperEmail(other), false, `let in: ${String(other)}`);
  }
  /* It is a display switch, and it is off until the session turns it on. */
  assert.equal(developerModeEnabled(), false);
  setDeveloperMode(true);
  assert.equal(developerModeEnabled(), true);
  setDeveloperMode(false);
  assert.equal(developerModeEnabled(), false);
});

test("the two helpers the queries need still answer correctly", () => {
  assert.equal(isMissingSchema({ code: "PGRST204" }), true);
  assert.equal(isMissingSchema({ code: "42883" }), true);
  assert.equal(isMissingSchema({ message: 'column "client_id" does not exist' }), true);
  assert.equal(isMissingSchema({ code: "23505", message: "duplicate key" }), false);
  assert.equal(isTransportFailure(new Error("Network request failed")), true);
  assert.equal(isTransportFailure({ message: 'relation "x" does not exist' }), false);
});

/* ===================================================================== *
 * 2. The screens                                                        *
 * ===================================================================== */

/** Every shipped source file that can paint something. */
function shippedSources() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })) {
      const next = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(next);
      else if (/\.[jt]sx?$/.test(entry.name)) files.push(next);
    }
  };
  for (const root of ["app", "components", "lib"]) walk(root);
  return files;
}

/** Text that came straight off an error object. */
const RAW_ERROR = /\b(error|err|cause|failure|result\.error|lastError|e)\s*\.\s*message\b|\bresult\.error\b|\b(previous|incident)\.message\b/;

test("no user-facing sink receives raw error text", () => {
  const files = shippedSources();
  assert.ok(files.length > 150, `expected to scan the app, found ${files.length} files`);

  const offenders = [];
  for (const file of files) {
    const source = read(`../${file}`);
    /* Toasts. `showToast(` runs to its matching close paren. */
    const re = /showToast\(/g;
    for (let match = re.exec(source); match; match = re.exec(source)) {
      const call = callAt(source, match.index + "showToast(".length - 1);
      if (!call) continue;
      if (!RAW_ERROR.test(call)) continue;
      if (call.includes("safeErrorMessage(") || call.includes("reportError(")) continue;
      offenders.push(`${file}:${source.slice(0, match.index).split("\n").length} showToast`);
    }

    /* Error text rendered into a Text node. */
    for (const textMatch of source.matchAll(/<Text[^>]*>\{([^}]{0,120})\}<\/Text>/g)) {
      const body = textMatch[1];
      if (!RAW_ERROR.test(body)) continue;
      if (body.includes("safeErrorMessage(") || body.includes("reportError(")) continue;
      offenders.push(`${file}:${source.slice(0, textMatch.index).split("\n").length} Text`);
    }

    /* Named inline-error sinks. */
    for (const sink of ["setError(", "setFailure(", "restoreFailedSend("]) {
      const sinkRe = new RegExp(`${sink.replace("(", "\\(")}`, "g");
      for (let match = sinkRe.exec(source); match; match = sinkRe.exec(source)) {
        const call = callAt(source, match.index + sink.length - 1);
        if (!call) continue;
        if (!RAW_ERROR.test(call)) continue;
        if (call.includes("safeErrorMessage(") || call.includes("friendlyVerificationError(") || call.includes("reportError(")) continue;
        offenders.push(`${file}:${source.slice(0, match.index).split("\n").length} ${sink}`);
      }
    }
  }

  assert.deepEqual(offenders, [], "a screen is about to show a developer's error");
});

/** The source of the call whose opening paren is at `open`, or null. */
function callAt(source, open) {
  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    const character = source[index];
    if (character === "(") depth += 1;
    else if (character === ")") {
      depth -= 1;
      if (depth === 0) return source.slice(open + 1, index);
    }
    if (index - open > 4000) return null;
  }
  return null;
}

test("the crash card shows a sentence, and its frames only to an operator", () => {
  const layout = read("../app/_layout.tsx");
  /* Both crash surfaces read through the gate. */
  assert.match(layout, /message=\{safeErrorMessage\(this\.state\.error, "Something went wrong\. Try reopening the app\."\)\}/);
  assert.match(layout, /message=\{safeErrorMessage\(incident\.message, "Something went wrong\. Try reopening the app\."\)\}/);
  assert.ok(!/message=\{this\.state\.error\.message/.test(layout), "the boundary must not paint the raw message");
  assert.ok(!/message=\{incident\.message/.test(layout), "nor may the recorder");
  /* Frames, the long-press reveal and the copy-the-report button are the
     operator's, not the customer's. */
  assert.match(layout, /const developer = developerModeEnabled\(\);/);
  assert.match(layout, /const frames = developer\s*\n?\s*\? \(detail \?\? ""\)/);
  assert.match(layout, /\{developer && showDetail && frames\.length > 0 \? \(/);
  assert.match(layout, /\{developer && report \? \(/);
  assert.match(layout, /onLongPress=\{developer \? \(\) => setShowDetail\(\(open\) => !open\) : undefined\}/);
  /* And the previous-launch toast no longer leads with the raw crash message. */
  assert.match(layout, /safeErrorMessage\(previous\.message\)/);
  assert.match(layout, /const email = user\?\.email \?\? null;/);
  assert.match(layout, /setDeveloperMode\(isDeveloperEmail\(email\)\);/);
});

test("the gate imports only the shared pure diagnostic detector", () => {
  const errors = read("../lib/errors.ts");
  /* Error formatting depends only on the shared pure detector, never React or platform state. */
  assert.deepEqual([...errors.matchAll(/^import .*from ["']([^"']+)["']/gm)].map(match => match[1]), ["../../shared/displayErrors"]);
  const shared = read("../../shared/displayErrors.ts");
  assert.ok(!/^import /m.test(shared), "shared detector must stay dependency-free");
  assert.match(errors, /export const SAFE_GENERIC = /);
  assert.match(errors, /DENYLIST OF TOOLING/);
});
