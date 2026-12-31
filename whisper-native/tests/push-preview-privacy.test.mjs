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
import { readFileSync, readdirSync } from "node:fs";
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

/*
 * The last word on the default wins, and it has to be 'sender'.
 *
 * 202610100001 chose 'sender' for a device that has never asked. 202610110001
 * re-declared both registration functions for an unrelated reason (the sound
 * reset) and wrote 'full' into the insert and the owner reset, which quietly
 * opted every new row — and every account switch — into full message text. The
 * fix is 202610140005. This test reads the newest definition of each function
 * rather than the one file the rule was first written in.
 */
const migrationDir = new URL("../../supabase/migrations/", import.meta.url);

function newestDefinition(name) {
  const files = readdirSync(migrationDir).filter((file) => file.endsWith(".sql")).sort();
  let newest = null;
  for (const file of files) {
    const source = readFileSync(new URL(file, migrationDir), "utf8");
    if (new RegExp(`function public\\.${name}\\s*\\(`).test(source)) newest = { file, source };
  }
  assert.ok(newest, `${name} is never defined by a migration`);
  return newest;
}

test("the newest registration functions still default a device that never asked to 'sender'", () => {
  /* Comments are stripped first: these files explain the bug they fix, and the
     word 'full' is allowed to appear in that explanation. What may not appear
     is a 'full' in the SQL that decides a new row's mode. */
  const sqlOnly = (source) => source.replace(/--[^\n]*/g, "");
  for (const fn of ["register_device_token_v2", "register_device_token"]) {
    const { file, source } = newestDefinition(fn);
    const sql = sqlOnly(source);
    assert.doesNotMatch(
      sql,
      /'full'/,
      `${file} puts a new ${fn} row, or a token that changed hands, on Full previews`,
    );
    assert.match(
      sql,
      /else 'sender'/,
      `${file} must reset a token that changed owner to the safe mode`,
    );
  }
  const repair = read("../../supabase/migrations/202610140005_message_preview_default_repair.sql");
  assert.doesNotMatch(sqlOnly(repair), /'full'/, "the repair itself must not reintroduce Full as a default");
  assert.match(repair, /alter column message_preview set default 'sender'/);
  // Re-runnable, and it may not touch a row a person may have chosen for.
  assert.doesNotMatch(repair, /update public\.device_tokens/i);
  assert.doesNotMatch(repair, /drop (table|column)/i);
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
  /* iOS gets its alert from the same per-device `alert` object the Android
     payload uses — never from the sender's name and the raw text. */
  assert.match(dm, /apns: iosAlertNode\(\{\s*title: alert\.title,\s*body: alert\.body,/);
  assert.doesNotMatch(dm, /apns: iosAlertNode\(\{[^}]*title: senderName/);
});

test("the notification sender narrows a payload per device, not per route", () => {
  /* One notification fans out to several devices of the same account, and each
     device's own row decides what its copy may say. The device is chosen inside
     the per-token loop; a payload built once outside it would be a single
     decision imposed on all of them. */
  assert.match(notif, /route === "message"\s*\?\s*messageAlertFor\(/);
  assert.match(notif, /isMissedCall\s*\?\s*missedCallAlertFor\(/);
  // The per-device alert is what is sent — never the raw title/body pair.
  assert.match(notif, /const alertTitle = shown\.title;/);
  assert.match(notif, /const alertBody = shown\.body;/);
  assert.match(notif, /dataFor\(\s*\n?\s*shown,/);
  // A route with no words to withhold never consults the setting at all.
  assert.match(
    notif,
    /const previewModes =\s*\n\s*route === "message" \|\| isMissedCall \|\| route === "whisper"\s*\n\s*\? await previewModesByToken\(/,
  );
  assert.match(notif, /: new Map<string, string>\(\);/);
});

test("a device whose mode withholds a name or face gets neither under any key", () => {
  /* notify-on-notification spreads enrichedMeta — which holds sender_avatar and
     caller_avatar for the same person — into the data bundle the Android
     renderers and the ring overlay read. Stripping only the key the alert text
     uses would hand the withheld fact back through a sibling key. */
  const from = notif.indexOf("const dataFor = (");
  assert.ok(from > 0, "the data bundle builder is not where this test expects it");
  const strip = notif.slice(from, notif.indexOf("const results = await Promise.all(", from));
  assert.match(strip, /if \(\(route === "message" \|\| isMissedCall\) && !image\) \{/);
  for (const key of ["sender_avatar", "caller_avatar"]) {
    assert.match(strip, new RegExp(`delete extra\\.${key};`), `${key} is never stripped`);
  }
  // A mode that named nobody also drops the handle the overlay would show.
  assert.match(strip, /if \(anonymous\) \{/);
  assert.match(strip, /delete extra\.caller_name;/);
  assert.match(
    notif,
    /const anonymous =\s*\n\s*\(route === "message" \|\| isMissedCall\) &&\s*\n\s*\(previewModes\.get\(t\.fcm_token\) \?\? "sender"\) === "hidden";/,
  );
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
  // v2, legacy and upsert now converge on one shared persistence + sync path.
  // The executable cases in push-reliability.test.mjs exercise those outcomes.
  const registration = push.slice(push.indexOf("export function saveDeviceToken("), push.indexOf("export async function syncDeviceMessagePreview("));
  const persist = registration.indexOf("await writeStoredPushToken(fcmToken)");
  const sync = registration.indexOf("await syncDeviceMessagePreview()");
  for (const step of ["register_device_token_v2", '"register_device_token"', ".upsert("]) {
    assert.ok(registration.indexOf(step) >= 0 && registration.indexOf(step) < persist, `${step} must precede shared persistence`);
  }
  assert.ok(persist >= 0 && sync > persist, "only an accepted, remembered token is synced");
  assert.match(registration, /return previewSynced && soundsSynced === "synced"/);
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
