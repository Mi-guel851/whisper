/**
 * The push pipeline's out-of-repo prerequisites must stay documented.
 *
 * 2026-10-27 field incident: "no notifications fire at all" — every repo-side
 * link was healthy; what was missing lived on the Supabase project (deployed
 * edge functions, secrets, two database GUCs, a dashboard webhook, device
 * tokens). None of that is visible from the code, so the gap was
 * undiagnosable by reading. docs/push-delivery-runbook.md now names every
 * link; this guard keeps the runbook honest:
 *
 *   1. every directory under supabase/functions/ (i.e. every edge function in
 *      the repo) is mentioned in the runbook — a new function cannot ship
 *      without its deploy story;
 *   2. the runbook carries each mandatory link: the two GUCs, the FCM
 *      secrets, the webhook check, device tokens, the pg_net result queue;
 *   3. the triggers that enqueue pushes still exist in 202608190003 and are
 *      named in the runbook;
 *   4. superseded functions stay labelled, so nobody deploys dead weight or
 *      assumes a replaced function is live.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";

const FUNCTIONS = new URL("../supabase/functions/", import.meta.url);
const runbook = readFileSync(new URL("../docs/push-delivery-runbook.md", import.meta.url), "utf8");

test("every edge function in the repo appears in the push runbook", () => {
  const dirs = readdirSync(FUNCTIONS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name !== "_shared")
    .map((entry) => entry.name);
  assert.ok(dirs.length >= 6, `expected the full function set, saw ${dirs.length}`);
  for (const name of dirs) {
    assert.ok(runbook.includes(name), `runbook must cover supabase/functions/${name}`);
  }
});

test("the runbook carries every mandatory out-of-repo link", () => {
  for (const needle of [
    "vault.create_secret",
    "vault.update_secret",
    "vault.delete_secret",
    "push_edge_base_url",
    "push_service_role_key",
    "public.delivery_setting",
    "app.settings.edge_base_url",
    "app.settings.service_role_key",
    "FCM_SERVICE_ACCOUNT_JSON",
    "FCM_PROJECT_ID",
    "supabase_functions.hooks",
    "public.device_tokens",
    "net._http_response",
    "supabase functions deploy notify-on-notification",
    "supabase secrets set --env-file",
  ]) {
    assert.ok(runbook.includes(needle), `runbook missing ${needle}`);
  }
  /* The hosted-Supabase trap: ALTER DATABASE ... SET custom params is 42501
     for the non-superuser postgres role. The runbook must warn against the
     instruction it used to ship. */
  assert.ok(runbook.includes("42501: permission denied to set parameter"));
});

test("the enqueueing triggers exist in the schema and are named in the runbook", () => {
  const delivery = readFileSync(
    new URL("../supabase/migrations/202608190003_notification_delivery.sql", import.meta.url),
    "utf8",
  );
  for (const trigger of ["deliver_notification_push_trigger", "deliver_feed_post_push_trigger"]) {
    assert.match(delivery, new RegExp(`create trigger ${trigger}\\b`));
    assert.ok(runbook.includes(trigger) || runbook.includes("deliver_*_push_trigger"),
      `runbook must name ${trigger}`);
  }
  /* The skip warning is the on-disk symptom of missing settings — the runbook
     quotes the LIVE one (202610270004 wording) so an operator grepping logs
     lands on the fix. 202608190003 keeps its original wording as history. */
  assert.match(delivery, /push skipped: set app\.settings\.edge_base_url and app\.settings\.service_role_key/);
  const vaultPath = readFileSync(
    new URL("../supabase/migrations/202610270004_push_settings_via_vault.sql", import.meta.url),
    "utf8",
  );
  const liveWarning = "push skipped: create the vault secrets push_edge_base_url and push_service_role_key";
  assert.ok(vaultPath.includes("push skipped: create the vault secrets edge_base_url and service_role_key"),
    "202610270004 keeps its original wording as history");
  const canonical = readFileSync(
    new URL("../supabase/migrations/202610280002_push_settings_canonical_names.sql", import.meta.url),
    "utf8",
  );
  assert.ok(canonical.includes(liveWarning), "202610280002 must carry the live skip warning");
  assert.ok(runbook.includes(liveWarning), "runbook must quote the live skip warning");
  /* The poisoned-row bypass and the shape guard: canonical names win the
     preference order, and an undialable URL quotes itself instead of
     queueing a request that reads like a DNS outage. */
  for (const needle of [
    "d.name in ('push_' || setting_key, setting_key)",
    "order by (d.name = 'push_' || setting_key) desc",
    "^https://[a-z0-9-]+\\.supabase\\.co/functions/v1/[a-z-]+$",
    "push skipped: edge_base_url holds an unusable value: [%]",
  ]) {
    assert.ok(canonical.includes(needle), `202610280002 missing ${needle}`);
  }
  assert.ok(runbook.includes("push skipped: edge_base_url holds an unusable value"));
  /* The platform-DNS workaround: same-second probes proved pg_net resolves
     example.com but not the project's own host, so delivery may move to the
     global edge network hostname; the guard accepts exactly both shapes. */
  const altHost = readFileSync(
    new URL("../supabase/migrations/202610280003_accept_alternate_functions_host.sql", import.meta.url),
    "utf8",
  );
  assert.ok(altHost.includes("\\.functions\\.supabase\\.co"), "guard must accept the alternate edge host");
  assert.ok(altHost.includes("\\.supabase\\.co/functions/v1"), "guard must keep accepting the classic host");
  assert.ok(runbook.includes("functions.supabase.co"), "runbook must document the alternate host");
  /* The reader chain: settings -> vault first, GUC fallback, and both enqueue
     inputs flow through it. */
  for (const needle of [
    "create or replace function public.delivery_setting(setting_key text)",
    "vault.decrypted_secrets",
    "create or replace function public.edge_function_url(fn text)",
    "create or replace function public.post_to_edge_function(fn text, payload jsonb)",
    "public.delivery_setting('service_role_key')",
    "public.delivery_setting('edge_base_url')",
  ]) {
    assert.ok(vaultPath.includes(needle), `202610270004 missing ${needle}`);
  }
});

test("the legacy whisper webhook is dropped by migration and forbidden in the runbook", () => {
  /* notify-new-whisper has been a no-op tombstone since 202609100003, yet a
     hand-typed dashboard webhook kept dialing a rotted URL and filling
     net._http_response with DNS failures at whisper time. The webhook page
     itself has moved/hidden across dashboard versions, so the drop happens
     by catalog scan in a migration and the runbook forbids recreating it. */
  const drop = readFileSync(
    new URL("../supabase/migrations/202610280001_drop_legacy_whisper_webhook_triggers.sql", import.meta.url),
    "utf8",
  );
  for (const needle of [
    "tgrelid = 'public.messages'::regclass",
    "p.proname = 'http_request'",
    "drop trigger %I on public.messages",
  ]) {
    assert.ok(drop.includes(needle), `202610280001 missing ${needle}`);
  }
  assert.match(runbook, /## 4\. The whisper dashboard webhook must NOT exist/);
  assert.ok(runbook.includes("202610280001"));
  assert.match(runbook, /notify-new-whisper` was retired to a no-op stub/);
});

test("superseded functions stay labelled as such", () => {
  /* whispers-ai is served by the Next route /api/whispers-ai; deploying the
     edge twin would fork the feature across two runtimes. */
  assert.match(runbook, /whispers-ai` — do NOT deploy/);
  assert.match(runbook, /notify-new-direct-message.*notify-friend-request.*superseded|superseded by\s*\n`notify-on-notification`/s);
});
