/** Real Postgres keyset semantics without a deployed Supabase project. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { fetchRecentThroughAnchor } from "../whisper-native/lib/messageHistoryCore.ts";

test("message cursor pages identical timestamps without losing rows or crossing conversations", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create table direct_messages (id uuid primary key, conversation_id uuid not null, created_at timestamptz not null);
      insert into direct_messages
      select ('00000000-0000-0000-0000-' || lpad(to_hex(i), 12, '0'))::uuid,
        '11111111-1111-1111-1111-111111111111'::uuid, '2026-01-01T00:00:00Z'::timestamptz
      from generate_series(1, 183) as i;
      insert into direct_messages values
        ('ffffffff-ffff-ffff-ffff-ffffffffffff', '22222222-2222-2222-2222-222222222222', '2026-01-01T00:00:00Z');
    `);
    const conversation = "11111111-1111-1111-1111-111111111111";
    const page = async (before) => {
      const params = before ? [conversation, before.created_at, before.id] : [conversation];
      const where = before ? "and (created_at < $2 or (created_at = $2 and id < $3))" : "";
      const result = await db.query(`select id, created_at from direct_messages where conversation_id = $1 ${where} order by created_at desc, id desc limit 60`, params);
      return result.rows.reverse().map((row) => ({ ...row, created_at: new Date(row.created_at).toISOString() }));
    };
    let cursor = null, rows = [];
    do {
      const next = await page(cursor);
      rows.unshift(...next);
      if (next.length < 60) break;
      cursor = next[0];
    } while (true);
    assert.equal(rows.length, 183);
    assert.equal(new Set(rows.map((r) => r.id)).size, 183);
    assert.equal(rows[0].id, "00000000-0000-0000-0000-000000000001");
    assert.equal(rows.at(-1).id, "00000000-0000-0000-0000-0000000000b7");
    const bridge = await fetchRecentThroughAnchor(page, 60, rows[9]);
    assert.ok(bridge.messages.some((message) => message.id === rows[9].id));
    assert.equal(bridge.reachedStart, false);
    const finalPage = await page(bridge.messages[0]);
    assert.equal(finalPage.length, 3);
    assert.equal(finalPage[0].id, rows[0].id);
  } finally {
    await db.close();
  }
});
