const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  path = require("node:path");
const createHost = require("./helpers/local-first-host.cjs");
const A = "11111111-1111-4111-a111-111111111111",
  B = "22222222-2222-4222-a222-222222222222",
  C = "33333333-3333-4333-a333-333333333333",
  D = "44444444-4444-4444-a444-444444444444";
const message = (i, extra = {}) => ({
  id: `00000000-0000-4000-a000-${String(i).padStart(12, "0")}`,
  conversation_id: C,
  sender_id: A,
  content: `Message ${i}`,
  created_at: `2026-11-29T12:00:${String(Math.floor(i / 1000) % 60).padStart(
    2,
    "0"
  )}.${String(i % 1000).padStart(6, "0")}Z`,
  is_view_once: false,
  ...extra,
});
test("SQLite local-first data, cursor ordering, restart, tombstones, isolation and outbox durability", async (t) => {
  const h = createHost();
  try {
    const account = h.load("lib/localFirst/account.ts");
    // All dependent modules must share the same account/database singletons.
    const Module = require("node:module");
    const aPath = require.resolve("../lib/localFirst/account.ts"),
      dPath = require.resolve("../lib/localFirst/database.ts");
    require.cache[aPath] = { exports: account };
    const db = h.load("lib/localFirst/database.ts");
    require.cache[dPath] = { exports: db };
    account.setLocalAccount(A);
    const repo = h.load("lib/localFirst/repository.ts"),
      store = h.load("lib/messageStore.ts");
    const conversation = {
      id: C,
      user_a: A,
      user_b: B,
      last_message_at: "2026-11-29T12:00:00Z",
      last_message_sender_id: A,
      user_a_last_read_at: null,
      user_b_last_read_at: null,
    };
    await repo.saveConversations(A, [conversation]);
    await t.test(
      "the inbox keeps exact activity order and clears unread durably",
      async () => {
        const exact = {
          ...conversation,
          id: D,
          last_message_at: "2026-11-20T12:00:00Z",
          latest_message_at: "2026-11-29T13:00:00Z",
        };
        await repo.saveConversations(A, [conversation, exact]);
        let inbox = await repo.localInbox(A);
        assert.equal(inbox.rows[0].id, D, "latest_message_at orders the offline inbox, not a stale last_message_at");
        await repo.saveInbox(A, {
          rows: [conversation, exact],
          previews: {},
          unread: { [C]: 2, [D]: 4 },
          locked: [],
          friendIds: [],
        });
        inbox = await repo.localInbox(A);
        assert.equal(inbox.unread[D], 4);
        await repo.clearConversationUnread(A, D);
        await db.closeLocalDatabases();
        inbox = await repo.localInbox(A);
        assert.equal(inbox.unread[D], 0, "opening a thread survives an offline restart");
        await repo.saveConversations(A, [conversation], true);
        assert.equal(await repo.localConversation(A, D), null, "a complete server index revokes omitted chats");
        const preview = message(1);
        await repo.saveInbox(A, {
          rows: [conversation],
          previews: { [C]: preview },
          unread: { [C]: 1 },
          locked: [],
          friendIds: [],
        });
        assert.equal((await repo.localInbox(A)).previews[C].id, preview.id);
        await repo.tombstoneMessage(A, preview.id, C);
        assert.equal((await repo.localInbox(A)).previews[C], undefined, "a deleted preview is not resurrected offline");
      }
    );
    await t.test("stale inbox previews cannot roll back edits, receipts or view-once consumption", async () => {
      const preview = message(80001, {
        content: "old content", is_view_once: true, image_path: "private/image", media_url: "https://example.test/private",
      });
      await store.saveTranscript(A, C, [{ ...preview, content: "edited content", edited_at: "2026-11-29T13:00:00Z",
        read_at: "2026-11-29T14:00:00Z", delivered_at: "2026-11-29T13:30:00Z", image_viewed_at: "2026-11-29T14:01:00Z",
      }]);
      await repo.saveInbox(A, { rows: [conversation], previews: { [C]: preview }, unread: {}, locked: [], friendIds: [] });
      const [saved] = await store.readStoredMessages(A, C, [preview.id]);
      assert.equal(saved.content, "edited content");
      assert.equal(saved.read_at, "2026-11-29T14:00:00Z");
      assert.equal(saved.delivered_at, "2026-11-29T13:30:00Z");
      assert.equal(saved.image_viewed_at, "2026-11-29T14:01:00Z");
      assert.equal(saved.image_path, null); assert.equal(saved.media_url, null);
      await repo.tombstoneMessage(A, preview.id, C);
    });
    await t.test("a modern cached transcript does not open the legacy database before painting", async () => {
      const row = message(80002);
      const page = Array.from({ length: 120 }, (_, index) => message(80100 + index));
      await store.saveTranscript(A, C, [row, ...page]);
      const open = h.sqlite.openDatabaseAsync;
      let legacyOpens = 0;
      h.sqlite.openDatabaseAsync = async name => {
        if (name === `whisper-chat-${A}.db`) legacyOpens++;
        return open(name);
      };
      try { assert.equal((await store.loadTranscript(A, C)).length, 120); }
      finally { h.sqlite.openDatabaseAsync = open; }
      assert.equal(legacyOpens, 0);
      for (const saved of [row, ...page]) await repo.tombstoneMessage(A, saved.id, C);
    });
    await t.test("a preview-only primary store still fills its latest page from legacy history", async () => {
      await repo.saveConversations(A, [{ ...conversation, id: D }]);
      const rows = Array.from({ length: 121 }, (_, index) => message(90000 + index, { conversation_id: D }));
      const legacy = await h.sqlite.openDatabaseAsync(`whisper-chat-${A}.db`);
      try {
        await legacy.execAsync("CREATE TABLE IF NOT EXISTS messages(conversation_id TEXT,id TEXT,sent_at INTEGER,body TEXT)");
        for (const row of rows) await legacy.runAsync("INSERT INTO messages VALUES(?,?,?,?)", [D,row.id,Date.parse(row.created_at),JSON.stringify(row)]);
      } finally { await legacy.closeAsync(); }
      await store.saveTranscript(A, D, [rows.at(-1)]);
      const latest = await store.loadTranscript(A, D);
      assert.equal(latest.length, 120);
      assert.equal(latest.at(-1).id, rows.at(-1).id);
      assert.equal((await store.loadTranscriptBefore(A, D, latest[0])).length, 1);
      await repo.revokeConversation(A, D);
    });
    await t.test("slow legacy draft storage cannot block inbox queries or overwrite newer typing", async () => {
      let finishRead, startedRead;
      const started = new Promise(resolve => { startedRead = resolve; });
      const legacy = new Promise(resolve => { finishRead = resolve; });
      let reads = 0, removes = 0;
      h.mocks["@react-native-async-storage/async-storage"] = {
        getItem: () => { reads++; startedRead(); return legacy; },
        removeItem: async () => { removes++; },
      };
      const drafts = h.load("lib/chatDraft.ts");
      const pending = drafts.loadChatDraft(A, C);
      await started;
      // If the draft holds the DB queue while awaiting AsyncStorage, this
      // query times out; a real cold inbox would wait behind the same read.
      let timer;
      try {
        const result = await Promise.race([
          repo.localInbox(A),
          new Promise((_, reject) => { timer = setTimeout(() => reject(Error("Draft blocked inbox")), 200); }),
        ]);
        assert.ok(result.rows.some(row => row.id === C));
        await drafts.saveChatDraft(A, C, "newer typing");
      } finally { clearTimeout(timer); finishRead("old legacy draft"); }
      assert.equal(await pending, "newer typing");
      assert.equal(await drafts.loadChatDraft(A, C), "newer typing");
      assert.equal(reads, 1); assert.equal(removes, 1);
      await drafts.saveChatDraft(A, C, "");
      assert.equal(await drafts.loadChatDraft(A, C), "");
      assert.equal(reads, 1, "an empty SQLite draft is a durable migration marker");
    });
    await t.test(
      "10,000 message indexed keyset history and microsecond tie ordering",
      async () => {
        const rows = Array.from({ length: 10000 }, (_, i) => message(i + 1));
        const start = performance.now();
        await store.saveTranscript(A, C, rows);
        const persisted = performance.now() - start;
        const read = performance.now();
        const recent = await store.loadTranscript(A, C, 120);
        assert.equal(recent.length, 120);
        const before = await store.loadTranscriptBefore(A, C, recent[0], 120);
        assert.equal(before.length, 120);
        assert.ok(!before.some((r) => recent.some((x) => x.id === r.id)));
        assert.ok(before.at(-1).created_at < recent[0].created_at);
        console.log(
          JSON.stringify({
            host: "Node SQLite (not Android)",
            messages: 10000,
            writeMs: Math.round(persisted),
            twoIndexedPagesMs: Math.round(performance.now() - read),
          })
        );
      }
    );
    await t.test(
      "offline search reads cached message text, not only the latest preview",
      async () => {
        assert.ok((await repo.searchConversationIds(A, "Message 5000")).has(C));
        assert.equal((await repo.searchConversationIds(A, "missing phrase")).size, 0);
        assert.equal((await repo.searchConversationIds(A, "%")).size, 0, "LIKE wildcards are literal search text");
      }
    );
    await t.test(
      "a saved position loads a bounded window and pages forward without loading the history",
      async () => {
        const anchor = message(5000);
        const window = await store.loadTranscriptAround(A, C, anchor.id, 120);
        assert.equal(window.length, 120);
        assert.ok(window.some((row) => row.id === anchor.id));
        const next = await store.loadTranscriptAfter(A, C, window.at(-1), 60);
        assert.equal(next.length, 60);
        assert.ok(next[0].created_at > window.at(-1).created_at);
        assert.ok(!next.some((row) => window.some((old) => old.id === row.id)));
      }
    );
    await t.test(
      "late snapshots preserve consumed media and acknowledged receipts",
      async () => {
        const row = message(10300, {
          is_view_once: true,
          audio_path: "private/once",
          audio_viewed_at: null,
          read_at: null,
        });
        await store.saveTranscript(A, C, [row]);
        await store.saveTranscript(A, C, [
          {
            ...row,
            audio_viewed_at: "2026-11-29T13:00:00Z",
            audio_path: null,
            read_at: "2026-11-29T13:00:00Z",
          },
        ]);
        await store.saveTranscript(A, C, [row]);
        const [saved] = await store.readStoredMessages(A, C, [row.id]);
        assert.equal(saved.audio_path, null);
        assert.ok(saved.audio_viewed_at);
        assert.ok(saved.read_at);
      }
    );
    await t.test(
      "stale saves cannot resurrect server-deleted messages",
      async () => {
        const row = message(10100);
        await store.saveTranscript(A, C, [row]);
        await repo.tombstoneMessage(A, row.id, C);
        await store.saveTranscript(A, C, [row]);
        assert.equal(
          (await store.loadTranscript(A, C, 120)).some((m) => m.id === row.id),
          false
        );
      }
    );
    await t.test(
      "view-once rows do not persist reusable claimed bytes",
      async () => {
        const row = message(10200, {
          is_view_once: true,
          audio_path: "private/path",
          media_url: "file:///claimed-secret.m4a",
        });
        await store.saveTranscript(A, C, [row]);
        const saved = await db.withAccountDb(A, (d) =>
          d.getFirstAsync("SELECT body FROM messages WHERE id=?", [row.id])
        );
        assert.equal(JSON.parse(saved.body).media_url, null);
      }
    );
    await t.test(
      "restart reopens durable rows using a secure-held random database key",
      async () => {
        await db.closeLocalDatabases();
        const reopened = await store.loadTranscript(A, C, 120);
        assert.equal(reopened.length, 120);
        const key = [...h.secret].find(([name]) => name.includes(A));
        assert.ok(key);
        assert.equal(key[1].length, 64);
      }
    );
    await t.test(
      "cross-account and revoked content are unavailable",
      async () => {
        account.setLocalAccount(B);
        await assert.rejects(db.withAccountDb(A, async () => true));
        assert.equal(await repo.localConversation(B, C), null);
        account.setLocalAccount(A);
        await repo.revokeConversation(A, C);
        assert.equal(await store.loadTranscript(A, C), null);
        await repo.saveConversations(A, [conversation]);
      }
    );
    await t.test(
      "offline outbox survives process-state recreation and failed retries never duplicate queue entries",
      async () => {
        const outbox = h.load("lib/outbox.ts");
        outbox.setOutboxAccount(A);
        await outbox.enqueue({
          id: "durable-one",
          conversationId: C,
          senderId: A,
          content: "Offline message",
          voiceCommitAttempted: true,
          replyToId: null,
        });
        assert.equal(outbox.getOutbox().length, 1);
        const cold = h.load("lib/outbox.ts");
        cold.setOutboxAccount(A);
        await cold.loadOutbox();
        assert.equal(cold.getOutbox()[0].content, "Offline message");
        assert.equal(
          cold.getOutbox()[0].voiceCommitAttempted,
          true,
          "uncertain paid-attempt guard survives restart"
        );
        await cold.enqueue({
          id: "durable-one",
          conversationId: C,
          senderId: A,
          content: "Offline message",
          voiceCommitAttempted: true,
          replyToId: null,
        });
        assert.equal(cold.getOutbox().length, 1);
        h.setOnline(true);
        let sends = 0;
        await cold.flushOutbox(async () => {
          sends++;
          return { ok: false, error: "Network interrupted" };
        });
        assert.equal(cold.getOutbox()[0].attempts, 0, "transport failures do not burn the server-refusal attempt cap");
        assert.ok(cold.getOutbox()[0].nextAttemptAt > Date.now());
        await cold.retryOutboxEntry("durable-one");
        h.setOnline(true);
        await cold.flushOutbox(async (row) => {
          sends++;
          return { ok: true, messageId: row.id };
        });
        assert.equal(cold.getOutbox().length, 0);
        assert.equal(sends, 2);
        account.setLocalAccount(B);
        assert.equal(cold.getOutbox().length, 0);
      }
    );
    await db.closeLocalDatabases();
  } finally {
    await h.close();
  }
});
