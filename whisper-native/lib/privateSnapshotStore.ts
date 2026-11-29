import { localAccount } from "./localFirst/account";
import { withAccountDb } from "./localFirst/database";
import type * as SQLite from "expo-sqlite";
import type { Whisper } from "./types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function privateSnapshotOwner(key: string): string | null {
  const parts = key.split(":");
  if (parts[0] === "transcript") return parts.length === 3 && UUID.test(parts[1]) && UUID.test(parts[2]) ? parts[1].toLowerCase() : null;
  if (!/^(activity:|inbox:|account:|own-profile:)/.test(key)) return null;
  return UUID.test(parts.at(-1) ?? "") ? parts.at(-1)!.toLowerCase() : null;
}

function ordered<T>(owner: string, task: (db: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  return withAccountDb(owner, task);
}
export function readPrivateSnapshot(owner: string, key: string): Promise<string | null> {
  return ordered(owner, async db => (await db.getFirstAsync<{ body: string }>("SELECT body FROM snapshots WHERE cache_key = ?", [key]))?.body ?? null);
}
export function writePrivateSnapshot(owner: string, key: string, body: string): Promise<void> {
  return ordered(owner, async db => { await db.runAsync("INSERT OR REPLACE INTO snapshots(cache_key, body) VALUES (?, ?)", [key, body]); });
}
export function deletePrivateSnapshot(owner: string, key: string): Promise<void> {
  return ordered(owner, async db => { await db.runAsync("DELETE FROM snapshots WHERE cache_key = ?", [key]); });
}
export async function dropPrivateSnapshotPrefix(prefix: string): Promise<void> {
  const escaped = prefix.replace(/[\\%_]/g, value => `\\${value}`);
  const owner = localAccount();
  if (owner) await ordered(owner, async db => {
    await db.runAsync("DELETE FROM snapshots WHERE cache_key LIKE ? ESCAPE '\\'", [`${escaped}%`]);
  });
}
function stamp(value: string): string {
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(value);
  return match ? `${match[1]}.${(match[2] ?? "").padEnd(6, "0")}Z` : new Date(value).toISOString();
}
function normalize(value: unknown): Whisper | null {
  const row = value as Whisper | null;
  if (!row || typeof row.id !== "string" || typeof row.created_at !== "string" || !Number.isFinite(Date.parse(row.created_at)) ||
    !(row.message == null || typeof row.message === "string") || !(row.image_url == null || typeof row.image_url === "string")) return null;
  return { id: row.id, message: row.message ?? null, image_url: row.image_url ?? null, created_at: row.created_at, is_read: row.is_read === true };
}
async function saveRows(db: SQLite.SQLiteDatabase, rows: readonly Whisper[]) {
  const dead=new Set((await db.getAllAsync<{id:string}>("SELECT id FROM tombstones WHERE kind='whisper'",[])).map(r=>r.id));
  const pendingRead=new Set((await db.getAllAsync<{id:string}>("SELECT json_extract(body,'$.targetId') AS id FROM outbox WHERE json_extract(body,'$.kind')='whisper-read'",[])).map(r=>r.id));
  rows=rows.filter(row=>!dead.has(row.id)).map(row=>pendingRead.has(row.id)?{...row,is_read:true}:row);
  await db.withTransactionAsync(async () => {
    for (let start = 0; start < rows.length; start += 40) {
      const batch = rows.slice(start, start + 40).flatMap(row => { const value = normalize(row); return value && !dead.has(value.id) ? [value] : []; });
      if (batch.length) await db.runAsync(`INSERT OR REPLACE INTO whispers(id, stamp, body) VALUES ${batch.map(() => "(?, ?, ?)").join(",")}`,
        batch.flatMap(row => [row.id, stamp(row.created_at), JSON.stringify(row)]));
    }
  });
}
export function archiveWhispers(owner: string, rows: readonly Whisper[]): Promise<void> { return ordered(owner, db => saveRows(db, rows)); }
function decode(rows: { body: string }[]): Whisper[] {
  return rows.flatMap(row => { try { const value = normalize(JSON.parse(row.body)); return value ? [value] : []; } catch { return []; } });
}
export function readLatestWhispers(owner: string, limit = 300): Promise<Whisper[]> {
  return ordered(owner, async db => decode(await db.getAllAsync<{ body: string }>("SELECT body FROM whispers ORDER BY stamp DESC, id DESC LIMIT ?", [Math.max(1, Math.min(500, limit))])));
}
export function readOlderWhispers(owner: string, before: { created_at: string; id: string }, limit = 100): Promise<Whisper[]> {
  return ordered(owner, async db => decode(await db.getAllAsync<{ body: string }>(
    "SELECT body FROM whispers WHERE stamp < ? OR (stamp = ? AND id < ?) ORDER BY stamp DESC, id DESC LIMIT ?",
    [stamp(before.created_at), stamp(before.created_at), before.id, Math.max(1, Math.min(200, limit))])));
}
export function deleteArchivedWhispers(owner: string, ids: readonly string[]): Promise<void> {
  return ordered(owner, async db => {
    for (let start = 0; start < ids.length; start += 40) {
      const batch = ids.slice(start, start + 40);
      if(batch.length)for(const id of batch)await db.runAsync("INSERT OR REPLACE INTO tombstones(kind,id,stamp) VALUES(?,?,?)",["whisper",id,Date.now()]);
      if (batch.length) await db.runAsync(`DELETE FROM whispers WHERE id IN (${batch.map(() => "?").join(",")})`, [...batch]);
    }
  });
}
/** Reconcile only the server-confirmed cursor range; preserve older pages. */
export function syncWhisperPage(owner: string, rows: readonly Whisper[], before?: { created_at: string; id: string }, requestedAt = new Date().toISOString()): Promise<void> {
  return ordered(owner, async db => {
    const valid = rows.flatMap(row => { const value = normalize(row); return value ? [value] : []; });
    const sorted = [...valid].sort((a,b) => stamp(b.created_at).localeCompare(stamp(a.created_at)) || b.id.localeCompare(a.id));
    const newest = sorted[0], oldest = sorted.at(-1);
    let sql = "SELECT id FROM whispers WHERE ", params: string[];
    if (newest && oldest) {
      sql += "(stamp > ? OR (stamp = ? AND id >= ?)) AND (stamp < ? OR (stamp = ? AND id <= ?))";
      params = [stamp(oldest.created_at), stamp(oldest.created_at), oldest.id, stamp(newest.created_at), stamp(newest.created_at), newest.id];
    } else if (before) { sql += "stamp < ? OR (stamp = ? AND id < ?)"; params = [stamp(before.created_at), stamp(before.created_at), before.id]; }
    else { sql += "stamp <= ?"; params = [stamp(requestedAt)]; }
    const keep = new Set(valid.map(row => row.id));
    const removed = (await db.getAllAsync<{ id: string }>(sql, params)).map(row => row.id).filter(id => !keep.has(id));
    for (let start = 0; start < removed.length; start += 40) {
      const batch = removed.slice(start, start + 40);
      for(const id of batch)await db.runAsync("INSERT OR REPLACE INTO tombstones(kind,id,stamp) VALUES(?,?,?)",["whisper",id,Date.now()]);
      await db.runAsync(`DELETE FROM whispers WHERE id IN (${batch.map(() => "?").join(",")})`, batch);
    }
    await saveRows(db, valid);
  });
}
