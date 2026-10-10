/**
 * SERVER-SIDE MESSAGE PRIVACY, AS BEHAVIOUR.
 *
 * The original bug: a direct-message push carried up to 120 characters of the
 * message on every device, whatever that device's setting said. The fix builds
 * each push from the preview mode stored on the RECEIVING device's token row.
 *
 * What is checked here:
 *   - the three modes, and a missing / stale / unknown value falling back to
 *     "sender", never "full";
 *   - the message text being absent from every non-Full payload;
 *   - per-device lookup on one account (two phones, different modes);
 *   - a failed or missing preview read producing the generic payload;
 *   - the migration: own-row-only writes, a constrained column, and a token that
 *     changes owner resetting to the safe default;
 *   - both senders using the shared rule and not the raw text;
 *   - the client writing its mode to its own token, and sign-out deleting it.
 *
 * "Verified" here means these tests ran. They do not show what a real phone
 * displays. That needs the device checks listed in the report.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import {
  GENERIC_MESSAGE_BODY,
  HIDDEN_TITLE as SERVER_HIDDEN_TITLE,
  messageAlertFor,
  parsePreviewMode,
  previewModesByToken,
} from "../../supabase/functions/_shared/messagePreview.ts";
import {
  DEFAULT_PREVIEW_MODE,
  SAFE_FALLBACK_PREVIEW_MODE,
  HIDDEN_TITLE as APP_HIDDEN_TITLE,
  PLACEHOLDER_TEXT,
} from "../lib/notificationPolicyCore.ts";

const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8");
const SECRET = "meet me at the old bridge at nine";
const SENDER = "DarkWolf.4821";
const AVATAR = "https://api.dicebear.com/9.x/fox/png?seed=x";

/* ---------------------------------------------------------------- modes -- */

test("the three modes produce the documented title, body and face", () => {
  const full = messageAlertFor("full", { senderName: SENDER, messageText: SECRET, senderAvatar: AVATAR });
  assert.deepEqual(full, { title: SENDER, body: SECRET, image: AVATAR });

  const sender = messageAlertFor("sender", { senderName: SENDER, messageText: SECRET, senderAvatar: AVATAR });
  assert.deepEqual(sender, { title: SENDER, body: GENERIC_MESSAGE_BODY, image: AVATAR });

  const hidden = messageAlertFor("hidden", { senderName: SENDER, messageText: SECRET, senderAvatar: AVATAR });
  assert.deepEqual(hidden, { title: "Whisper", body: GENERIC_MESSAGE_BODY, image: null });
});

test("the message text appears only in a Full payload, in no other mode", () => {
  for (const mode of ["sender", "hidden"]) {
    const alert = messageAlertFor(mode, { senderName: SENDER, messageText: SECRET, senderAvatar: AVATAR });
    assert.equal(JSON.stringify(alert).includes(SECRET), false, `${mode} must not carry the text`);
  }
});

test("a missing, null, empty, misspelt or unknown mode is 'sender', never 'full'", () => {
  for (const value of [undefined, null, "", "FULL", "full ", "everything", 0, {}, ["full"]]) {
    assert.equal(parsePreviewMode(value), "sender", `value ${JSON.stringify(value)} must be sender`);
    const alert = messageAlertFor(value, { senderName: SENDER, messageText: SECRET, senderAvatar: AVATAR });
    assert.equal(JSON.stringify(alert).includes(SECRET), false);
  }
});

test("the server's generic strings match the app's placeholder and hidden title", () => {
  assert.equal(GENERIC_MESSAGE_BODY, PLACEHOLDER_TEXT);
  assert.equal(SERVER_HIDDEN_TITLE, APP_HIDDEN_TITLE);
  assert.equal(parsePreviewMode("anything-else"), SAFE_FALLBACK_PREVIEW_MODE);
});

/* ------------------------------------------------- per-device lookup ----- */

function fakeClient({ rows, error } = {}) {
  const calls = [];
  return {
    calls,
    from(table) {
      const query = {
        table,
        select(columns) {
          calls.push({ table, columns });
          return query;
        },
        eq(column, value) {
          calls.push({ column, value });
          return query;
        },
        then(resolve) {
          resolve({ data: error ? null : rows, error: error ?? null });
        },
      };
      return query;
    },
  };
}

test("two devices on one account each keep their own mode", async () => {
  const client = fakeClient({
    rows: [
      { fcm_token: "token-phone-a", message_preview: "full" },
      { fcm_token: "token-phone-b", message_preview: "hidden" },
    ],
  });
  const modes = await previewModesByToken(client, "user-1");
  assert.equal(modes.get("token-phone-a"), "full");
  assert.equal(modes.get("token-phone-b"), "hidden");
});

test("a token with no stored mode, or an unknown one, resolves to 'sender'", async () => {
  const client = fakeClient({
    rows: [
      { fcm_token: "t-null", message_preview: null },
      { fcm_token: "t-odd", message_preview: "unlimited" },
    ],
  });
  const modes = await previewModesByToken(client, "user-1");
  assert.equal(parsePreviewMode(modes.get("t-null")), "sender");
  assert.equal(parsePreviewMode(modes.get("t-odd")), "sender");
  assert.equal(parsePreviewMode(modes.get("t-not-registered")), "sender");
});

test("a failed read, including an unmigrated column, yields no modes, so every device is 'sender'", async () => {
  const failing = await previewModesByToken(
    fakeClient({ error: { code: "42703", message: "column message_preview does not exist" } }),
    "user-1",
  );
  assert.equal(failing.size, 0);
  assert.equal(parsePreviewMode(failing.get("token-phone-a")), "sender");

  const thrower = {
    from() {
      throw new Error("network down");
    },
  };
  const thrown = await previewModesByToken(thrower, "user-1");
  assert.equal(thrown.size, 0);
});

test("the lookup is scoped to the recipient, never to a client-supplied id", async () => {
  const client = fakeClient({ rows: [] });
  await previewModesByToken(client, "recipient-7");
  const eq = client.calls.find((call) => call.column === "user_id");
  assert.deepEqual(eq, { column: "user_id", value: "recipient-7" });
});

/* -------------------------------------------------------- migration ----- */

const migration = read("../../supabase/migrations/202610100001_device_message_preview.sql");

test("the migration constrains the column to the three modes and defaults to 'sender'", () => {
  assert.match(migration, /message_preview text not null default 'sender'/);
  assert.match(migration, /check \(message_preview in \('full', 'sender', 'hidden'\)\)/);
});

test("only the caller's own token row can be changed, through a definer RPC", () => {
  assert.match(migration, /function public\.set_device_message_preview/);
  assert.match(migration, /where fcm_token = trim\(p_fcm_token\)\s+and user_id = caller/);
  assert.match(migration, /grant execute on function public\.set_device_message_preview\(text, text\) to authenticated/);
  assert.match(migration, /revoke execute on function public\.set_device_message_preview\(text, text\) from anon/);
  // No client insert/update policy may be added: that would let a caller reach other rows.
  assert.doesNotMatch(migration, /create policy[^;]*for (insert|update)/i);
});

test("a token that changes owner resets to 'sender' and keeps its mode for the same owner", () => {
  const resets = migration.match(/when public\.device_tokens\.user_id = caller then public\.device_tokens\.message_preview\s+else 'sender'/g) ?? [];
  // register_device_token_v2 and register_device_token both reset on owner change.
  assert.equal(resets.length, 2);
});

test("the migration is additive: it creates no table and drops no column", () => {
  assert.doesNotMatch(migration, /drop (table|column)/i);
  assert.doesNotMatch(migration, /create table/i);
});

/* ------------------------------------------------------- senders -------- */

const dm = read("../../supabase/functions/notify-new-direct-message/index.ts");
const notif = read("../../supabase/functions/notify-on-notification/index.ts");

for (const [name, source] of [
  ["notify-new-direct-message", dm],
  ["notify-on-notification", notif],
]) {
  test(`${name} builds every message alert through the shared rule`, () => {
    assert.match(source, /from "\.\.\/_shared\/messagePreview\.ts"/);
    assert.match(source, /messageAlertFor\(/);
    assert.match(source, /previewModesByToken\(/);
  });
}

test("the direct-message sender never puts the raw text in a title, alert or data field", () => {
  // The raw message text is passed only as `messageText` to the shared rule.
  assert.doesNotMatch(dm, /title: senderName, body,/);
  assert.doesNotMatch(dm, /alert: \{ title: senderName, body \}/);
  assert.doesNotMatch(dm, /notification: \{ title: senderName, body \}/);
  assert.match(dm, /alert: \{ title: alert\.title, body: alert\.body \}/);
});

test("the notification sender uses the per-token alert for message routes only", () => {
  assert.match(notif, /route === "message"\s*\?\s*messageAlertFor\(/);
  assert.match(notif, /const messageData = dataFor\(shown\.title, shown\.body, shown\.image\)/);
});

test("a device whose mode withholds the face gets no face URL under any key", () => {
  // notify-on-notification copies enrichedMeta (which holds sender_avatar) into
  // the data bundle, so the strip must run whenever no image is sent.
  assert.match(notif, /if \(route === "message" && !image\) delete extra\.sender_avatar;/);
  // The direct-message sender never adds the face to the extra keys at all.
  assert.doesNotMatch(dm, /extra: \{[^}]*sender_avatar/);
});

test("the server log lines never include the message text", () => {
  for (const source of [dm, notif]) {
    const logged = source.match(/console\.(log|warn|error)\([^)]*\)/g) ?? [];
    for (const line of logged) {
      assert.doesNotMatch(line, /\bbody\b|messageText|content|pushBody/, `log line leaks text: ${line}`);
    }
  }
});

/* -------------------------------------------------------- client ------- */

const push = read("../lib/push.ts");
const settings = read("../app/settings.tsx");
const session = read("../lib/session.tsx");
const deviceSession = read("../lib/deviceSession.ts");

test("the client writes its mode through the RPC the migration defines", () => {
  assert.match(push, /supabase\.rpc\("set_device_message_preview"/);
  assert.match(push, /p_fcm_token: token/);
  assert.match(push, /p_mode: preview/);
});

test("the stored mode is re-sent after every successful registration", () => {
  // Each successful registration path ends with a sync, so a token that changed
  // owner or rotated picks up the stored choice again.
  const syncs = push.match(/await syncDeviceMessagePreview\(\);/g) ?? [];
  assert.ok(syncs.length >= 3, `expected a sync on each registration path, found ${syncs.length}`);
});

test("changing the setting pushes it to the server, and says so honestly when that fails", () => {
  assert.match(settings, /syncDeviceMessagePreview\(mode\)/);
  assert.match(settings, /It will reach the server the next time the app connects/);
});

test("sign-out deletes this device's token row, so its preview setting goes with it", () => {
  assert.match(deviceSession, /from\("device_tokens"\)/);
  assert.match(deviceSession, /\.delete\(\)/);
  assert.match(session, /releaseDeviceSession/);
});
