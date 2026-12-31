import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  RESERVED_USERNAMES,
  UsernameAvailabilityController,
  isReservedUsername,
  resolveUsernameAvailability,
  usernameBlocksSubmit,
  usernameSuggestionCandidates,
  validateUsernameFormat,
} from "../shared/usernameAvailability.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- format rules are the existing ones, exactly ---
assert.equal(validateUsernameFormat("ab"), "Usernames are at least 3 characters.");
assert.equal(validateUsernameFormat("a".repeat(25)), "Keep usernames under 24 characters.");
assert.equal(validateUsernameFormat("bad-name"), "Letters, numbers, underscores and dots only.");
assert.equal(validateUsernameFormat("Good.Name_1"), null);
assert.equal(validateUsernameFormat(""), "Pick a username for your Whisper link.");

// --- reserved names read as taken without a network probe for the name ---
assert.ok(isReservedUsername("Admin"));
assert.ok(isReservedUsername(" whisper "));
{
  const probed = [];
  const result = await resolveUsernameAvailability("admin", async (names) => {
    probed.push(...names);
    return new Map(names.map((n) => [n, true]));
  });
  assert.equal(result.status, "taken");
  assert.match(result.message, /reserved/);
  assert.ok(!probed.includes("admin"), "reserved name itself is never probed");
  assert.equal(result.suggestions.length, 3);
}

// --- available / taken / unknown ---
{
  const available = await resolveUsernameAvailability("free_name", async (names) =>
    new Map(names.map((n) => [n, true])));
  assert.equal(available.status, "available");
  assert.equal(usernameBlocksSubmit(available), false);

  const taken = await resolveUsernameAvailability("taken_name", async (names) =>
    new Map(names.map((n) => [n, n !== "taken_name"])));
  assert.equal(taken.status, "taken");
  assert.equal(usernameBlocksSubmit(taken), true);
  assert.equal(taken.suggestions.length, 3);
  assert.ok(!taken.suggestions.includes("taken_name"));

  // Check failure never blocks submit: server remains source of truth.
  const unknown = await resolveUsernameAvailability("maybe_name", async () => {
    throw new Error("offline");
  });
  assert.equal(unknown.status, "unknown");
  assert.equal(usernameBlocksSubmit(unknown), false);

  const nullVerdict = await resolveUsernameAvailability("maybe_name", async (names) =>
    new Map(names.map((n) => [n, null])));
  assert.equal(nullVerdict.status, "unknown");

  const invalid = await resolveUsernameAvailability("ab", async () => {
    throw new Error("must not probe invalid names");
  });
  assert.equal(invalid.status, "invalid");
  assert.equal(usernameBlocksSubmit(invalid), true);

  const own = await resolveUsernameAvailability("my_name", async () => {
    throw new Error("own name must not probe");
  }, { currentUsername: "My_Name" });
  assert.equal(own.status, "available");
}

// --- suggestions: bounded pool, valid, distinct, only checked-available ---
{
  const pool = usernameSuggestionCandidates("a".repeat(24));
  assert.ok(pool.length <= 12);
  assert.equal(new Set(pool).size, pool.length);
  for (const candidate of pool) {
    assert.equal(validateUsernameFormat(candidate), null, candidate);
    assert.ok(!isReservedUsername(candidate), candidate);
  }
  // Only the 2nd and 5th candidates are free -> exactly those are offered.
  const result = await resolveUsernameAvailability("popular", async (names) => {
    if (names.length === 1) return new Map([["popular", false]]);
    return new Map(names.map((n, i) => [n, i === 1 || i === 4]));
  });
  assert.equal(result.suggestions.length, 2);
}

// --- controller: debounce, checking state, race safety ---
{
  const states = [];
  let probes = 0;
  const controller = new UsernameAvailabilityController(
    async (names) => {
      probes += 1;
      return new Map(names.map((n) => [n, true]));
    },
    (state) => states.push(state.status),
    20,
  );
  controller.setValue("first_name");
  controller.setValue("second_name");
  controller.setValue("third_name");
  assert.deepEqual(states, ["checking", "checking", "checking"]);
  await sleep(60);
  assert.equal(probes, 1, "rapid typing collapses to one probe");
  assert.equal(states.at(-1), "available");
  controller.dispose();
}
{
  // A slow verdict for a superseded name must never land.
  const states = [];
  const controller = new UsernameAvailabilityController(
    async (names) => {
      const slow = names.includes("slow_name");
      await sleep(slow ? 60 : 5);
      return new Map(names.map((n) => [n, !slow]));
    },
    (state) => states.push(`${state.username}:${state.status}`),
    5,
  );
  controller.setValue("slow_name");
  await sleep(15); // probe in flight
  controller.setValue("fast_name");
  await sleep(120);
  assert.ok(!states.includes("slow_name:taken"), `stale verdict dropped: ${states}`);
  assert.equal(states.at(-1), "fast_name:available");
  controller.dispose();
}
{
  // Disabled / empty / invalid are synchronous and probe-free.
  const states = [];
  const controller = new UsernameAvailabilityController(
    async () => { throw new Error("must not probe"); },
    (state) => states.push(state.status),
    5,
  );
  controller.setValue("");
  controller.setValue("ab");
  controller.setValue("valid_name", { enabled: false });
  assert.deepEqual(states, ["idle", "invalid", "idle"]);
  controller.dispose();
}

// --- reserved list parity: shared TS <-> migration SQL ---
{
  const migration = read("supabase/migrations/202612310006_username_availability.sql");
  const block = migration.match(/array\[([\s\S]*?)\]/)[1];
  const sqlReserved = [...block.matchAll(/'([a-z0-9_]+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(sqlReserved, [...RESERVED_USERNAMES].sort());
  assert.match(migration, /username_availability/);
  assert.match(migration, /username_reserved/);
  assert.match(migration, /grant execute on function public\.username_availability\(text\[\]\) to anon, authenticated/);
}

// --- every username surface is wired ---
for (const surface of [
  "app/complete-profile/page.tsx",
  "app/setup/page.tsx",
  "components/EditProfileModal.tsx",
  "whisper-native/app/complete-profile.tsx",
  "whisper-native/app/(auth)/signup-email.tsx",
  "whisper-native/app/setup.tsx",
  "whisper-native/screens/profile/ProfileScreen.tsx",
]) {
  const source = read(surface);
  assert.match(source, /useUsernameAvailability/, surface);
  assert.match(source, /<UsernameAvailability/, surface);
  assert.match(source, /usernameBlocksSubmit/, surface);
}

// --- checkers prefer the RPC and fall back to the profiles lookup ---
for (const checker of ["lib/usernameAvailability.ts", "whisper-native/lib/usernameAvailability.ts"]) {
  const source = read(checker);
  assert.match(source, /rpc\("username_availability"/, checker);
  assert.match(source, /\.in\("username", wanted\)/, checker);
}

console.log("username-availability: all assertions passed");
