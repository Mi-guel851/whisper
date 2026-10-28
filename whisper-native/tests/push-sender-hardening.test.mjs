/**
 * THE SENDER EDGE: WHO MAY PUSH, AND WHAT HAPPENS WHEN FCM SAYS NO.
 *
 * The push chain grew three shared pieces on 2026-10-14, and until now nothing
 * ran them:
 *
 *   - `_shared/serviceRole.ts` — the gate every sender asks before it believes
 *     the body of a request. An ungated sender lets any signed-in account forge
 *     Whisper-branded notifications to any recipient;
 *   - `_shared/fcm.ts` — one sender for all four functions: a short retry on a
 *     transient failure, and the verdict that decides whether a device row may
 *     be deleted;
 *   - the missed-call route: `metadata.type = 'missed_call'`, tagged by a
 *     database trigger, delivered on the calls channel with Call back / Mark as
 *     read, and tagged by conversation so a read elsewhere retires it.
 *
 * The gate and the sender are run here, not read. The database pieces are read
 * (no Postgres in this sandbox) and the Kotlin patch is read through the plugin.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");

/* ------------------------------------------------------------------ */
/* Deno.env, as this sandbox does not have a Deno                      */
/* ------------------------------------------------------------------ */

const env = { FCM_PROJECT_ID: "whisper-test" };
globalThis.Deno = { env: { get: (key) => env[key] } };

const { digestsMatch, isServiceRoleRequest, serviceRoleKeys, unauthorizedResponse } = await import(
  "../../supabase/functions/_shared/serviceRole.ts"
);
const { pruneTokens, sendFcm } = await import("../../supabase/functions/_shared/fcm.ts");
const { MISSED_CALL_BODY, missedCallAlertFor } = await import(
  "../../supabase/functions/_shared/messagePreview.ts"
);

function request(headers = {}) {
  return new Request("https://example.test/notify", { method: "POST", headers });
}

/* ------------------------------------------------------- the gate ----- */

test("only the service role key opens a sender", async () => {
  env.SERVICE_ROLE_KEY = "service-role-secret";
  delete env.SUPABASE_SERVICE_ROLE_KEY;

  assert.deepEqual(serviceRoleKeys(), ["service-role-secret"]);
  assert.equal(await isServiceRoleRequest(request({ Authorization: "Bearer service-role-secret" })), true);
  // Case-insensitive scheme, surrounding space, either key name.
  assert.equal(await isServiceRoleRequest(request({ authorization: "bearer service-role-secret" })), true);
  assert.equal(await isServiceRoleRequest(request({ Authorization: "  Bearer   service-role-secret  " })), true);

  env.SUPABASE_SERVICE_ROLE_KEY = "second-service-role-key";
  assert.deepEqual(serviceRoleKeys(), ["service-role-secret", "second-service-role-key"]);
  assert.equal(await isServiceRoleRequest(request({ Authorization: "Bearer second-service-role-key" })), true);
});

test("a user token, a prefix, a lookalike and nothing at all are all refused", async () => {
  env.SERVICE_ROLE_KEY = "service-role-secret";
  delete env.SUPABASE_SERVICE_ROLE_KEY;

  const refused = [
    "", // no header at all
    "Bearer ", // empty token
    "Bearer user-jwt", // an ordinary signed-in user
    "Bearer service-role-secre", // one byte short
    "Bearer service-role-secretx", // one byte long
    "Bearer Service-Role-Secret", // wrong case: the key is opaque
    "service-role-secret", // the key, but no bearer scheme
    "Basic service-role-secret", // wrong scheme
    "Bearer  service-role-secret extra", // trailing junk
  ];
  for (const header of refused) {
    const headers = header ? { Authorization: header } : {};
    assert.equal(
      await isServiceRoleRequest(request(headers)),
      false,
      `accepted ${JSON.stringify(header)}`,
    );
  }
});

test("no configured key closes every sender instead of opening it", async () => {
  delete env.SERVICE_ROLE_KEY;
  delete env.SUPABASE_SERVICE_ROLE_KEY;
  assert.deepEqual(serviceRoleKeys(), []);
  assert.equal(await isServiceRoleRequest(request({ Authorization: "Bearer anything" })), false);
  assert.equal(await isServiceRoleRequest(request({ Authorization: "Bearer " })), false);

  const response = unauthorizedResponse();
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});

test("the digest comparison is length-safe and value-exact", () => {
  const a = new TextEncoder().encode("same-length-value");
  const b = new TextEncoder().encode("same-length-valuf");
  const c = new TextEncoder().encode("same-length-value");
  assert.equal(digestsMatch(a, c), true);
  assert.equal(digestsMatch(a, b), false);
  // Different lengths must not throw, and must not match.
  assert.equal(digestsMatch(a, new TextEncoder().encode("short")), false);
  assert.equal(digestsMatch(new Uint8Array(0), new Uint8Array(0)), true);
});

/* ----------------------------------------------------- the sender ----- */

/** A fetch stub that answers in order and counts its calls. */
function stubFetch(responses) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: init?.body });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (next instanceof Error) throw next;
    return new Response(next.body ?? "", { status: next.status, headers: next.headers });
  };
  return calls;
}

test("a transient failure is retried once; a permanent one is not", async () => {
  // 500 then 200: the message lands on the retry, one device, no prune.
  let calls = stubFetch([{ status: 500, body: '{"error":"internal"}' }, { status: 200, body: "{}" }]);
  let outcome = await sendFcm("access-token", { token: "device-a" });
  assert.deepEqual(outcome, { ok: true, stale: false, status: 200, error: "" });
  assert.equal(calls.length, 2, "a 5xx must be retried exactly once");

  // A network error is the same class of failure.
  calls = stubFetch([new Error("socket closed"), { status: 200, body: "{}" }]);
  outcome = await sendFcm("access-token", { token: "device-a" });
  assert.equal(outcome.ok, true);
  assert.equal(calls.length, 2, "a dropped connection must be retried exactly once");

  // 400 is the request's fault: retrying it wastes the second attempt too.
  calls = stubFetch([{ status: 400, body: '{"error":"bad request"}' }]);
  outcome = await sendFcm("access-token", { token: "device-a" });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.stale, false);
  assert.equal(calls.length, 1, "a 400 must not be retried");

  // 429 then 429: out of attempts, and a rate limit is never a dead device.
  calls = stubFetch([{ status: 429, body: '{"error":"quota"}' }]);
  outcome = await sendFcm("access-token", { token: "device-a" });
  assert.deepEqual({ ok: outcome.ok, stale: outcome.stale, status: outcome.status }, { ok: false, stale: false, status: 429 });
  assert.equal(calls.length, 2, "a 429 is transient: one retry");
});

test("only a registration FCM says is gone is marked stale", async () => {
  const staleBodies = [
    { status: 404, body: '{"error":"Requested entity was not found."}' },
    { status: 400, body: '{"error":{"status":"UNREGISTERED"}}' },
    { status: 400, body: '{"error":"INVALID_ARGUMENT: registration token is not a valid FCM registration token"}' },
  ];
  for (const response of staleBodies) {
    stubFetch([response, response]);
    const outcome = await sendFcm("access-token", { token: "device-a" });
    assert.equal(outcome.stale, true, `${response.status} ${response.body} must be stale`);
  }

  const live = [
    { status: 400, body: '{"error":"INVALID_ARGUMENT: bad topic"}' },
    { status: 403, body: '{"error":"INVALID_ARGUMENT"}' },
    { status: 500, body: '{"error":"internal"}' },
    { status: 503, body: '{"error":"unavailable"}' },
  ];
  for (const response of live) {
    stubFetch([response]);
    const outcome = await sendFcm("access-token", { token: "device-a" });
    assert.equal(outcome.stale, false, `${response.status} ${response.body} must not delete a device`);
  }
});

/** The narrowest Supabase client `pruneTokens` needs. */
function fakeClient() {
  const state = { deleted: null, throwOnDelete: false };
  return {
    state,
    client: {
      from(table) {
        return {
          delete() {
            return {
              in(column, values) {
                if (state.throwOnDelete) throw new Error("network");
                state.deleted = { table, column, values };
                return Promise.resolve({ error: null });
              },
            };
          },
        };
      },
    },
  };
}

test("a failed send never deletes a device row", async () => {
  const tokens = [{ fcm_token: "device-a" }, { fcm_token: "device-b" }, { fcm_token: "device-c" }];

  // One dead, one 503, one fine: only the dead one goes.
  let fake = fakeClient();
  await pruneTokens(fake.client, tokens, [
    { ok: false, stale: true, status: 404, error: "not found" },
    { ok: false, stale: false, status: 503, error: "unavailable" },
    { ok: true, stale: false, status: 200, error: "" },
  ]);
  assert.deepEqual(fake.state.deleted, {
    table: "device_tokens",
    column: "fcm_token",
    values: ["device-a"],
  });

  // Nothing stale: no delete at all, not an empty one.
  fake = fakeClient();
  await pruneTokens(fake.client, tokens, [
    { ok: true, stale: false, status: 200, error: "" },
    { ok: false, stale: false, status: 500, error: "internal" },
  ]);
  assert.equal(fake.state.deleted, null);

  // A missing outcome (a send that never ran) must not be read as stale.
  fake = fakeClient();
  await pruneTokens(fake.client, tokens, [undefined, null]);
  assert.equal(fake.state.deleted, null);

  // And a pruning failure must never throw into the request.
  fake = fakeClient();
  fake.state.throwOnDelete = true;
  await assert.doesNotReject(() => pruneTokens(fake.client, tokens, [{ ok: false, stale: true, status: 404, error: "gone" }]));
});

/* ------------------------------------------------- the missed call ---- */

test("a missed call names the caller only as far as the device allows", () => {
  const caller = { callerName: "DarkWolf.4821", callerAvatar: "https://cdn/face.png" };

  assert.deepEqual(missedCallAlertFor("full", caller), {
    title: "DarkWolf.4821",
    body: MISSED_CALL_BODY,
    image: "https://cdn/face.png",
  });
  // Sender only: the call is named, the face stays.
  assert.deepEqual(missedCallAlertFor("sender", caller), {
    title: "DarkWolf.4821",
    body: MISSED_CALL_BODY,
    image: "https://cdn/face.png",
  });
  // Hidden: no name and no face.
  assert.deepEqual(missedCallAlertFor("hidden", caller), {
    title: "Whisper",
    body: MISSED_CALL_BODY,
    image: null,
  });
  // A name that is only whitespace is not a name.
  assert.equal(missedCallAlertFor("sender", { callerName: "   ", callerAvatar: null }).title, "Whisper");
  // Nothing here resolves to more than the user asked to see.
  for (const mode of ["full", "sender", "hidden", undefined, null, "TRUE", 7]) {
    assert.doesNotMatch(missedCallAlertFor(mode, caller).body, /DarkWolf|meet me/i);
  }
});

/* ------------------------------------------- the route, end to end ---- */

const pushPayload = read("../../supabase/functions/_shared/pushPayload.ts");
const notif = read("../../supabase/functions/notify-on-notification/index.ts");
const readDismissal = read("../../supabase/functions/notify-conversation-read/index.ts");
const tagMigration = read("../../supabase/migrations/202610140001_missed_call_push_route.sql");
const readMigration = read("../../supabase/migrations/202610140003_message_read_dismissal.sql");
const lockdown = read("../../supabase/migrations/202610140004_notification_write_lockdown.sql");

test("a missed call is a call: its own channel, its own buttons, its own route", () => {
  assert.match(pushPayload, /missed_call: "calls_chime_v3"/);
  assert.match(pushPayload, /if \(route === "missed_call"\) return MISSED_CALL_CATEGORY_ID;/);
  assert.match(pushPayload, /export const MISSED_CALL_CATEGORY_ID = "whisper-missed-call";/);
  // The route comes from the row's metadata, and the trigger writes that value.
  assert.match(notif, /const isMissedCall = route === "missed_call";/);
  assert.match(tagMigration, /'type', 'missed_call'/);
});

test("a missed call is tagged by conversation, a ringing call by call", () => {
  /* The tag IS the Android row's identity: it is what replaces an older alert
     for the same conversation, what a conversation shortcut is keyed to, and
     what a read on another device dismisses. A ringing call is the exception —
     its tag must match the cancel packet, which names the call. */
  const tag = notif.slice(notif.indexOf("const pushTag"), notif.indexOf("const previewModes"));
  assert.match(tag, /route === "message" \|\| isMissedCall/);
  assert.match(tag, /enrichedMeta\.conversation_id \?\? enrichedMeta\.conversationId \?\? notification\.id/);
  assert.match(tag, /enrichedMeta\.postId \?\? enrichedMeta\.call_id \?\? notification\.id/);

  // The read-dismissal targets the same tag, on the client kind that has the verb.
  assert.match(readDismissal, /tag: conversationId/);
  assert.match(readDismissal, /\.eq\("client_kind", "expo"\)/);
  assert.match(readDismissal, /route: "message_read"/);
  assert.match(readDismissal, /action: "dismiss"/);
  // A silent packet carries no words.
  assert.match(readDismissal, /title: ""/);
  assert.match(readDismissal, /body: ""/);
});

test("the database, not the client, decides what is a missed call", () => {
  // Recognition is by source row and recipient, never by matching the title.
  assert.match(tagMigration, /where c\.id = new\.source_id\s+and c\.callee_id = new\.user_id/);
  assert.match(tagMigration, /if not found or not coalesce\(v_call\.missed, false\) then/);
  assert.doesNotMatch(tagMigration, /title\s+(=|like|ilike)/i, "recognition must not read the alert's text");
  // The row keeps its type: the web inbox, badge and grouping key on it.
  assert.match(tagMigration, /new\.metadata := coalesce\(new\.metadata, '\{\}'::jsonb\)/);
  assert.doesNotMatch(tagMigration, /new\.type\s*:=/, "the notification row's own type must not change");
  // Idempotent, and it declines to guess on a database without call logs.
  assert.match(tagMigration, /drop trigger if exists notifications_tag_missed_call/);
  assert.match(tagMigration, /to_regclass\('public\.call_logs'\) is null/);
});

test("reading a conversation retires its alert, and reads are not inferred", () => {
  assert.match(readMigration, /after update of user_a_last_read_at, user_b_last_read_at on public\.conversations/);
  // Only a stamp that moved counts, and the reader is derived from the side that moved.
  assert.match(readMigration, /if new\.user_a_last_read_at is distinct from old\.user_a_last_read_at then\s+v_reader := new\.user_a;/);
  assert.match(readMigration, /elsif new\.user_b_last_read_at is distinct from old\.user_b_last_read_at then\s+v_reader := new\.user_b;/);
  assert.match(readMigration, /else\s+return new;\s+end if;/);
  // It posts and never raises: a chat that cannot be read is not a chat that cannot open.
  assert.match(readMigration, /perform public\.post_to_edge_function\(\s*'notify-conversation-read'/);
  assert.match(readMigration, /if to_regprocedure\('public\.post_to_edge_function\(text, jsonb\)'\) is null then/);
  assert.doesNotMatch(readMigration, /raise exception/i);
});

test("a session cannot write its own notifications, only read them", () => {
  assert.match(lockdown, /drop policy if exists "Users can insert notifications" on public\.notifications;/);
  assert.match(lockdown, /revoke insert, update, delete, truncate, references, trigger\s+on public\.notifications from anon;/);
  assert.match(lockdown, /revoke insert, update, truncate, references, trigger\s+on public\.notifications from authenticated;/);
  assert.match(lockdown, /grant update \(is_read\) on public\.notifications to authenticated;/);
  // The row policy stays: a column grant is not an authorization.
  assert.match(lockdown, /create policy "Users can mark own notifications read"[\s\S]*?using \(auth\.uid\(\) = user_id\)[\s\S]*?with check \(auth\.uid\(\) = user_id\);/);
  // And the migration fails loudly if a table-level grant survived.
  assert.match(lockdown, /raise exception 'notifications still grants % to client roles/);
});

test("every sender asks the gate before it believes the request", () => {
  const senders = [
    "../../supabase/functions/notify-on-notification/index.ts",
    "../../supabase/functions/notify-new-direct-message/index.ts",
    "../../supabase/functions/notify-friend-request/index.ts",
    "../../supabase/functions/notify-new-feed-post/index.ts",
    "../../supabase/functions/notify-conversation-read/index.ts",
  ];
  for (const sender of senders) {
    const source = read(sender);
    assert.match(source, /import \{ isServiceRoleRequest, unauthorizedResponse \} from "\.\.\/_shared\/serviceRole\.ts";/, `${sender} does not import the gate`);
    /* Order is the whole point: a body that was parsed before the gate is a body
       that was trusted before the gate. */
    const gate = source.indexOf("isServiceRoleRequest(");
    const body = source.search(/await req(?:uest)?\.json\(\)/);
    assert.notEqual(gate, -1, `${sender} never asks the gate`);
    assert.notEqual(body, -1, `${sender} never reads the body`);
    assert.ok(gate < body, `${sender} reads the body before it asks the gate`);
    assert.match(source, /return unauthorizedResponse\(\)/, `${sender} has no 401 path`);
    // The header is the gate's business: a sender that parses it itself is a
    // second implementation of the same rule, and the one that drifts.
    assert.doesNotMatch(source, /headers\.get\("Authorization"\)/, `${sender} parses the credential itself`);
  }
});

test("the FCM control packet for a read reaches the one client that has the verb", () => {
  const plugin = read("../../whisper-native/plugins/withWhisperNotifications.js");
  assert.match(plugin, /remoteMessage\.data\["action"\]/);
  assert.match(plugin, /control == "cancel" \|\| control == "dismiss"/);
  assert.match(plugin, /NotificationsService\.dismiss\(context, arrayOf\(identifier\)\)/);
  // Cancelling a ring is the same code path, and app tokens are still filtered.
  assert.match(plugin, /WHISPER_DISMISS_READ_CONVERSATION_BY_FCM_TAG/);
});
