import assert from "node:assert/strict";
import { mergeAnnouncementQueue } from "../lib/announcementQueueCore.ts";
import { mergeAnnouncementQueue as nativeMerge } from "../whisper-native/lib/announcementQueueCore.ts";
import { validateAnnouncement } from "../lib/admin/announcements.ts";
import { readFileSync } from "node:fs";

for (const merge of [mergeAnnouncementQueue, nativeMerge]) {
  const now = Date.parse("2026-10-21T12:00:00Z");
  const row = (id, ends_at = null) => ({ id, ends_at, title: id });
  const current = merge([], [row("newest"), row("oldest")], new Set(), now);
  assert.deepEqual(current.map((item) => item.id), ["oldest", "newest"], "first published is first shown");
  assert.deepEqual(merge(current, [row("fresh"), row("newest")], new Set(), now).map((item) => item.id),
    ["oldest", "newest", "fresh"], "refresh keeps the current dialog and appends only new posts");
  const corrected = merge(current, [{ ...row("oldest", "2026-10-21T13:00:00Z"), title: "Updated" }], new Set(), now);
  assert.equal(corrected[0].title, "Updated", "admin edits update a queued popup without changing its position");
  assert.equal(corrected[0].ends_at, "2026-10-21T13:00:00Z", "the newest duration replaces a stale deadline");
  assert.deepEqual(merge(current, [row("oldest", "2026-10-21T11:59:00Z")], new Set(), now).map((item) => item.id),
    ["newest"], "a shortened deadline removes the popup on refresh");
  const dismissed = new Set(["oldest"]);
  assert.deepEqual(merge(current, [row("oldest"), row("newest")], dismissed, now).map((item) => item.id),
    ["newest"], "a dismissed announcement does not return within this login");
  assert.deepEqual(merge([], [row("newest"), row("oldest")], new Set(), now).map((item) => item.id),
    ["oldest", "newest"], "a fresh login can show the active announcements again");
  assert.deepEqual(merge(current, [row("expired", "2026-10-21T11:59:00Z"), row("invalid", "nonsense")], new Set(), now).map((item) => item.id),
    ["oldest", "newest"], "ended/invalid durations never queue");
}
const draft = { kind: "poll", title: "Vote", body: "Choose one option", audience: "everyone", pollOptions: ["Yes", "No"] };
assert.equal(validateAnnouncement({ ...draft, endsAt: "not-a-date" }).ok, false, "an invalid duration cannot silently become indefinite");
assert.equal(validateAnnouncement({ ...draft, endsAt: new Date(Date.now() - 3600_000).toISOString() }).ok, false, "an already ended poll is refused");
const valid = validateAnnouncement({ ...draft, endsAt: new Date(Date.now() + 3600_000).toISOString() });
assert.equal(valid.ok, true, "a future one-hour poll is publishable");
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
for (const prompt of [read("components/AnnouncementPrompt.tsx"), read("whisper-native/components/AnnouncementPrompt.tsx")]) {
  assert.ok(/disabled=\{(?:voting \|\| voted|voted \|\| voting)\}/.test(prompt), "a recorded vote disables options");
  assert.match(prompt, /cta_label.*cta_href/, "the CTA requires both label and destination");
}
console.log("announcement login queue, duration, poll and CTA (web/native): ok");
