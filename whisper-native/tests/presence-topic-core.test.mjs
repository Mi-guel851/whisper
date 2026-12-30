import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  GLOBAL_PRESENCE_TOPIC,
  SCOPED_PRESENCE_ENABLED,
  presenceTrackTopic,
  scopedPresenceTopic,
  scopedPresenceTopicOwner,
} from "../lib/presenceTopicCore.ts";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const A = "11111111-1111-4111-8111-111111111111";

test("scoped topic naming mirrors the SQL owner parser", () => {
  assert.equal(scopedPresenceTopic(A), `presence:${A}`);
  assert.equal(scopedPresenceTopic(A.toUpperCase()), `presence:${A}`);
  assert.equal(scopedPresenceTopicOwner(`presence:${A}`), A);
  for (const bad of ["whisper-presence", "presence:nope", "presence:", "", null, 42]) {
    assert.equal(scopedPresenceTopicOwner(bad), null, String(bad));
  }
  for (const bad of ["", "not-a-uuid", null, undefined, 42]) {
    assert.equal(scopedPresenceTopic(bad), null, String(bad));
  }
});

test("rollout gate is off: clients track on the global topic", () => {
  assert.equal(SCOPED_PRESENCE_ENABLED, false);
  assert.equal(presenceTrackTopic(A), GLOBAL_PRESENCE_TOPIC);
  assert.equal(presenceTrackTopic(A, true), `presence:${A}`);
  assert.equal(presenceTrackTopic("junk", true), GLOBAL_PRESENCE_TOPIC);
  const presence = read("../lib/presence.ts");
  assert.match(presence, /CHANNEL_TOPIC = GLOBAL_PRESENCE_TOPIC/);
  const web = read("../../lib/realtime/presence.ts");
  assert.match(web, /CHANNEL_TOPIC = "whisper-presence"/, "web still on the global topic too");
});
