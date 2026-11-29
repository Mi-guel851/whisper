const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os"),
  vm = require("node:vm");
const { DatabaseSync } = require("node:sqlite");
const ts = require("typescript");
const owner = "00000000-0000-0000-0000-000000000001",
  other = "00000000-0000-0000-0000-000000000002";
function fixture() {
  const h = require("./helpers/local-first-host.cjs")();
  const account = h.load("lib/localFirst/account.ts");
  require.cache[require.resolve("../lib/localFirst/account.ts")] = {
    exports: account,
  };
  const db = h.load("lib/localFirst/database.ts");
  require.cache[require.resolve("../lib/localFirst/database.ts")] = {
    exports: db,
  };
  account.setLocalAccount(owner);
  const storage = h.mocks["./storage"];
  Object.assign(storage, {
    kvSetAsync: async (k, v) => h.kv.set(k, v),
    kvDeleteAsync: async (k) => h.kv.delete(k),
    kvKeysAsync: async () => [...h.kv.keys()],
    kvDelete: (k) => h.kv.delete(k),
  });
  h.mocks["./uiWork"] = {
    scheduleUiWork: (task) => {
      task();
      return { cancel() {} };
    },
  };
  h.mocks["./errors"] = { reportError() {} };
  return {
    kv: h.kv,
    load(file, missingSqlite = false) {
      if (missingSqlite)
        h.mocks["expo-sqlite"] = {
          openDatabaseAsync: async () => {
            throw Error("missing binary");
          },
        };
      return h.load(file);
    },
    async close() {
      await db.closeLocalDatabases();
      await h.close();
    },
  };
}
const row = (i) => ({
  id: String(i).padStart(8, "0") + "-0000-0000-0000-000000000000",
  created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
  message: "saved " + i,
  image_url: null,
  is_read: false,
});
test("account snapshots survive process restart and never cross account boundaries", async () => {
  const f = fixture();
  try {
    let s = f.load("lib/privateSnapshotStore.ts");
    await s.writePrivateSnapshot(owner, "account:" + owner, "offline");
    await assert.rejects(
      s.readPrivateSnapshot(other, "account:" + owner),
      /account/i
    );
    s = f.load("lib/privateSnapshotStore.ts");
    assert.equal(
      await s.readPrivateSnapshot(owner, "account:" + owner),
      "offline"
    );
  } finally {
    await f.close();
  }
});
test("SQL-looking input remains data and filenames reject unsafe owners", async () => {
  const f = fixture();
  try {
    const s = f.load("lib/privateSnapshotStore.ts"),
      key = "x'); DROP TABLE snapshots;--";
    await s.writePrivateSnapshot(owner, key, key);
    assert.equal(await s.readPrivateSnapshot(owner, key), key);
    await assert.rejects(s.writePrivateSnapshot("../escape", "key", "x"));
    await s.writePrivateSnapshot(owner, "literal%_one", "one");
    await s.writePrivateSnapshot(owner, "literalABone", "two");
    await s.dropPrivateSnapshotPrefix("literal%_");
    assert.equal(await s.readPrivateSnapshot(owner, "literal%_one"), null);
    assert.equal(await s.readPrivateSnapshot(owner, "literalABone"), "two");
    assert.equal(s.privateSnapshotOwner("transcript:old-conversation"), null);
  } finally {
    await f.close();
  }
});
test("whisper archive retains old pages, projects private rows, and clears confirmed deletions", async () => {
  const f = fixture();
  try {
    let s = f.load("lib/privateSnapshotStore.ts");
    await s.archiveWhispers(
      owner,
      Array.from({ length: 450 }, (_, i) => ({
        ...row(i),
        sender_id: "do-not-store",
      }))
    );
    s = f.load("lib/privateSnapshotStore.ts");
    const recent = await s.readLatestWhispers(owner);
    assert.equal(recent.length, 300);
    assert.equal(recent[0].id, row(449).id);
    assert.equal("sender_id" in recent[0], false);
    const older = await s.readOlderWhispers(owner, recent.at(-1));
    assert.equal(older.length, 100);
    assert.equal(older[0].id, row(149).id);
    await assert.rejects(s.readLatestWhispers(other), /account/i);
    await s.writePrivateSnapshot(owner, "activity:" + owner, "warm");
    await s.dropPrivateSnapshotPrefix("");
    assert.equal((await s.readLatestWhispers(owner)).length, 300);
    await s.deleteArchivedWhispers(owner, [row(449).id]);
    assert.equal((await s.readLatestWhispers(owner))[0].id, row(448).id);
    await s.syncWhisperPage(owner, [row(448), row(446)]);
    assert.equal(
      (await s.readLatestWhispers(owner)).some((x) => x.id === row(447).id),
      false
    );
    assert.equal((await s.readOlderWhispers(owner, row(150))).length, 100);
  } finally {
    await f.close();
  }
});
test("page reconciliation preserves same-timestamp rows outside its cursor range", async () => {
  const f = fixture();
  try {
    const s = f.load("lib/privateSnapshotStore.ts");
    const rows = [1, 2, 3, 4].map((i) => ({
      ...row(i),
      created_at: row(1).created_at,
    }));
    await s.archiveWhispers(owner, rows);
    await s.syncWhisperPage(owner, [rows[1], rows[2]]);
    assert.equal((await s.readLatestWhispers(owner)).length, 4);
  } finally {
    await f.close();
  }
});
test("cold offline cache restores private SQLite snapshots with bounded warm whisper data", async () => {
  const f = fixture();
  try {
    let c = f.load("lib/offlineCache.ts");
    await c.writeCache("activity:" + owner, {
      whispers: Array.from({ length: 500 }, (_, i) => row(i)),
      alerts: [],
    });
    c = f.load("lib/offlineCache.ts");
    const result = await c.readCache("activity:" + owner);
    assert.equal(result.data.whispers.length, 300);
    assert.equal(f.kv.has("whisper-cache:activity:" + owner), false);
  } finally {
    await f.close();
  }
});
test("missing native SQLite falls back without crashing bootstrap", async () => {
  const f = fixture();
  try {
    const c = f.load("lib/offlineCache.ts", true);
    await c.writeCache("account:" + owner, { username: "saved" });
    assert.equal(
      (await f.load("lib/offlineCache.ts", true).readCache("account:" + owner))
        .data.username,
      "saved"
    );
  } finally {
    await f.close();
  }
});
test("owned transcript survives reopen and a second account cannot read it", async () => {
  const f = fixture();
  try {
    let s = f.load("lib/messageStore.ts");
    await f
      .load("lib/localFirst/repository.ts")
      .saveConversations(owner, [
        {
          id: "00000000-0000-4000-8000-000000000003",
          user_a: owner,
          user_b: other,
        },
      ]);
    await s.saveTranscript(owner, "00000000-0000-4000-8000-000000000003", [
      {
        id: "one",
        conversation_id: "00000000-0000-4000-8000-000000000003",
        sender_id: owner,
        content: "offline",
        created_at: row(1).created_at,
      },
    ]);
    s = f.load("lib/messageStore.ts");
    assert.equal(
      (await s.loadTranscript(owner, "00000000-0000-4000-8000-000000000003"))[0]
        .content,
      "offline"
    );
    assert.equal(
      await s.loadTranscript(other, "00000000-0000-4000-8000-000000000003"),
      null
    );
    assert.equal(
      await s.loadTranscript(null, "00000000-0000-4000-8000-000000000003"),
      null
    );
    const core = f.load("lib/messageStoreCore.ts");
    assert.equal(
      core.ownsOfflineConversation(
        other,
        {
          id: "00000000-0000-4000-8000-000000000003",
          user_a: owner,
          user_b: owner,
        },
        "00000000-0000-4000-8000-000000000003"
      ),
      false
    );
  } finally {
    await f.close();
  }
});
