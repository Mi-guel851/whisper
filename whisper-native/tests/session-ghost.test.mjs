import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseStoredSession, normalizeStoredSession } from "../lib/sessionRestoreCore.ts";

const lib = path.join(fileURLToPath(new URL("../", import.meta.url)), "lib");
const read = (name) => readFile(path.join(lib, name), "utf8");

/* ------------------------------------------------------------------ *
 * THE GHOST STATE THIS PINS                                           *
 *                                                                     *
 * Reported live: profile photo and name still on screen, but the app  *
 * showed "not verified", friends count 0, inbox "No conversations     *
 * yet", and "Get verified" answered "sign in" — on every reopen.      *
 *                                                                     *
 * Mechanism: supabase-js persists through the MMKV adapter while      *
 * sessionRestore reads AsyncStorage. After the migration the legacy   *
 * AsyncStorage entry froze with an already-rotated refresh token; any *
 * launch with an empty hot store resurrected it, the shell painted    *
 * the cached identity, and every query ran on an expired JWT (401 →   *
 * empty), forever, because nothing ever cleaned the stale copy up.    *
 * ------------------------------------------------------------------ */

test("legacy AsyncStorage entries MOVE into MMKV — they are never left behind to resurrect", async () => {
  const storage = await read("storage.ts");
  const getItem = storage.slice(storage.indexOf("async getItem"));
  // The copy happens first...
  assert.match(getItem, /kvSet\(key, legacy\)/);
  // ...and the legacy entry is deleted once the real hot store holds it.
  assert.match(getItem, /if \(kvIsNative\(\)\) \{[\s\S]{0,400}?AsyncStorage\.removeItem\(key\)/);
  // Fallback hosts (no native MMKV) must keep AsyncStorage — it IS the store:
  // the ONLY delete inside getItem is the guarded one above.
  assert.equal(getItem.slice(0, getItem.indexOf("async setItem")).match(/AsyncStorage\.removeItem\(key\)/g)?.length, 1);
});

test("readStoredSession restores the NEWER of supabase's entry and the mirror", async () => {
  const restore = await read("sessionRestore.ts");
  assert.match(restore, /export async function readStoredSession/);
  assert.match(restore, /if \(primary\.user\.id !== mirror\.user\.id\) return primary/);
  assert.match(restore, /if \(\(mirror\.expires_at \?\? 0\) > \(primary\.expires_at \?\? 0\)\)/);
  assert.match(restore, /supabaseStorage\.getItem\(AUTH_KEY\)/);
});

test("a proven-dead session is forgotten everywhere, not parked on screen", async () => {
  const restore = await read("sessionRestore.ts");
  assert.match(restore, /export async function forgetStoredSession/);
  assert.match(restore, /await clearMirroredSession\(\);[\s\S]{0,300}AsyncStorage\.removeItem\(AUTH_KEY\)/);

  const session = await read("session.tsx");
  // Server verdict (invalid/rotated refresh token) → clean sign-out + forget.
  assert.match(session, /const declareSessionDead = async \(verdict: unknown\)/);
  assert.match(session, /signOut\(\{ scope: "local" \}\)[\s\S]{0,200}?await forgetStoredSession\(\)/);
  // An ambiguous SDK sign-out is verified using the device mirror first.
  assert.match(session, /if \(event === "SIGNED_OUT" && !explicitSignOut\.current\)/);
  assert.match(session, /withAuthTimeout\("verify saved session"/);
  // Only a confirmed server rejection can erase the mirror.
  assert.match(session, /else if \(isDefinitiveAuthFailure\(result\.error\)\)/);
});

test("transport failures keep the stored session; only server verdicts end it", async () => {
  const session = await read("session.tsx");
  assert.match(session, /function isRetryableAuthFailure\(error: unknown\): boolean/);
  assert.match(session, /AuthRetryableFetchError/);
  assert.match(session, /if \(isRetryableAuthFailure\(error\)\) \{[\s\S]{0,200}?keeping the stored session/);
  // Only explicitly recognized server rejection codes are death verdicts.
  assert.match(session, /if \(isDefinitiveAuthFailure\(error\)\) \{\s*await declareSessionDead\(error\);/);
});

test("an empty hot store gets one revival attempt before the session is judged", async () => {
  const session = await read("session.tsx");
  assert.match(session, /supabase\.auth\.setSession\(\{\s*access_token: stored\.access_token,\s*refresh_token: stored\.refresh_token,/);
  // Revival success adopts + mirrors; a hard rejection declares dead; a
  // retryable failure keeps the stored session for the offline case.
  assert.match(session, /if \(revived\.data\.session\?\.user\?\.id\) \{[\s\S]{0,200}?mirrorStoredSession\(revived\.data\.session\)/);
  assert.match(session, /if \(isDefinitiveAuthFailure\(revived\.error\)\) \{[\s\S]{0,80}?declareSessionDead/);
});

test("a refresh that outlives the launch budget is still applied when it lands", async () => {
  const session = await read("session.tsx");
  assert.match(session, /const pending: Promise<AuthAnswer> = withAuthTimeout\("getSession"/);
  assert.match(session, /void pending\.then\(\(late\) => settle\(late\)\)/);
  assert.match(session, /SESSION_RESTORE_BUDGET_MS/);
});

test("resuming from background makes the token current before screens query", async () => {
  const session = await read("session.tsx");
  // The AppState-active activity effect now ends in a getSession sync.
  const activity = session.slice(session.indexOf("const updateActivity"));
  assert.match(activity, /if \(!isOnline\(\)\) return;[\s\S]{0,300}?withAuthTimeout\("getSession"/);
  assert.match(activity, /if \(fresh\?\.user\?\.id && !disposed && !explicitSignOut\.current\) \{\s*setSession\(fresh\);\s*void mirrorStoredSession\(fresh\);/);
  // refreshSession adopts live sessions and never nulls state on an empty answer.
  assert.match(session, /const fresh = data\.session \?\? null;\s*if \(fresh\?\.user\?\.id\) \{\s*setSession\(fresh\);\s*void mirrorStoredSession\(fresh\);/);
});

test("stored-session parsing still rejects anything unusable (behaviour)", () => {
  const valid = {
    access_token: "header.payload.sig",
    refresh_token: "rt",
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: { id: "u1" },
  };
  assert.equal(parseStoredSession(JSON.stringify(valid))?.user?.id, "u1");
  assert.equal(parseStoredSession(null), null);
  assert.equal(parseStoredSession("{half-written"), null);
  assert.equal(normalizeStoredSession({ access_token: "a", refresh_token: "r" }), null); // no user id
});


