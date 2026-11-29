import type { OutboxEntry } from "../outbox";
import { withAccountDb } from "./database";
import { kvGetAsync } from "../storage";
export async function readOutboxRows(owner: string): Promise<OutboxEntry[]> {
  return withAccountDb(owner, async (db) => {
    const migrated = await db.getFirstAsync(
      "SELECT value FROM sync_state WHERE key=?",
      ["outbox-import-v1"]
    );
    if (!migrated) {
      const raw = await kvGetAsync("whisper-outbox-v1");
      let old: OutboxEntry[] = [];
      try {
        old = JSON.parse(raw ?? "[]");
      } catch {}
      await db.withTransactionAsync(async () => {
        for (const e of Array.isArray(old) ? old : []) {
          if (
            e?.senderId !== owner ||
            typeof e.id !== "string" ||
            typeof e.conversationId !== "string" ||
            !Number.isFinite(e.createdAt) ||
            typeof e.content !== "string"
          )
            continue;
          await db.runAsync(
            "INSERT OR IGNORE INTO outbox(id,conversation_id,created_at,state,next_attempt_at,body) VALUES(?,?,?,?,?,?)",
            [
              e.id,
              e.conversationId,
              e.createdAt,
              e.error ? "failed" : "pending",
              0,
              JSON.stringify(e),
            ]
          );
        }
        await db.runAsync(
          "INSERT OR REPLACE INTO sync_state(key,value) VALUES(?,?)",
          ["outbox-import-v1", "true"]
        );
      });
    }
    await db.runAsync(
      "DELETE FROM outbox WHERE id IN(SELECT id FROM outgoing_receipts)"
    );
    const rows = await db.getAllAsync<{ body: string }>(
      "SELECT body FROM outbox ORDER BY created_at,id"
    );
    return rows.flatMap((r) => {
      try {
        const e = JSON.parse(r.body);
        if (
          e.senderId !== owner ||
          typeof e.id !== "string" ||
          typeof e.conversationId !== "string" ||
          typeof e.content !== "string" ||
          !Number.isFinite(e.createdAt)
        )
          return [];
        return [
          {
            ...e,
            attempts:
              Number.isInteger(e.attempts) && e.attempts >= 0 ? e.attempts : 0,
            error: typeof e.error === "string" ? e.error : null,
          },
        ];
      } catch {
        return [];
      }
    });
  });
}
export async function writeOutboxRow(owner: string, row: OutboxEntry) {
  await withAccountDb(owner, (db) =>
    db.runAsync(
      "INSERT OR REPLACE INTO outbox(id,conversation_id,created_at,state,next_attempt_at,body) VALUES(?,?,?,?,?,?)",
      [
        row.id,
        row.conversationId,
        row.createdAt,
        row.error ? "failed" : row.state ?? "pending",
        row.nextAttemptAt ?? 0,
        JSON.stringify(row),
      ]
    )
  );
}
export async function deleteOutboxRow(owner: string, id: string) {
  await withAccountDb(owner, (db) =>
    db.runAsync("DELETE FROM outbox WHERE id=?", [id])
  );
}

export async function acknowledgeOutboxRow(
  owner: string,
  id: string,
  messageId: string
) {
  await withAccountDb(owner, async (db) => {
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        "INSERT OR REPLACE INTO outgoing_receipts(id,message_id,acked_at) VALUES(?,?,?)",
        [id, messageId, Date.now()]
      );
      await db.runAsync("DELETE FROM outbox WHERE id=?", [id]);
    });
  });
}
export async function recordOutgoingReceipt(
  owner: string,
  id: string,
  messageId: string
) {
  await withAccountDb(owner, (db) =>
    db.runAsync(
      "INSERT OR REPLACE INTO outgoing_receipts(id,message_id,acked_at) VALUES(?,?,?)",
      [id, messageId, Date.now()]
    )
  );
}
