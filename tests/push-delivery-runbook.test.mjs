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
    "app.settings.edge_base_url",
    "app.settings.service_role_key",
    "FCM_SERVICE_ACCOUNT_JSON",
    "FCM_PROJECT_ID",
    "supabase_functions.hooks",
    "public.device_tokens",
    "net._http_response",
    "supabase functions deploy notify-on-notification",
    "supabase secrets set",
  ]) {
    assert.ok(runbook.includes(needle), `runbook missing ${needle}`);
  }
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
  /* The skip warning is the on-disk symptom of missing GUCs — the runbook
     quotes it so an operator grepping logs lands on the fix. */
  assert.match(delivery, /push skipped: set app\.settings\.edge_base_url and app\.settings\.service_role_key/);
  assert.ok(runbook.includes("push skipped: set app.settings.edge_base_url and app.settings.service_role_key"));
});

test("superseded functions stay labelled as such", () => {
  /* whispers-ai is served by the Next route /api/whispers-ai; deploying the
     edge twin would fork the feature across two runtimes. */
  assert.match(runbook, /whispers-ai` — do NOT deploy/);
  assert.match(runbook, /notify-new-direct-message.*notify-friend-request.*superseded|superseded by\s*\n`notify-on-notification`/s);
});
