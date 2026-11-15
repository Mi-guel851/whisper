import type * as SQLite from "expo-sqlite";
import type { Whisper } from "./types";

let sqlite: typeof SQLite | null = null;
try { sqlite = require("expo-sqlite") as typeof SQLite; } catch {}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function privateSnapshotOwner(key: string): string | null {
  const parts = key.split(":");
  if (parts[0] === "transcript") return parts.length === 3 && UUID.test(parts[1]) && UUID.test(parts[2]) ? parts[1].toLowerCase() : null;
  if (!/^(activity:|inbox:|account:|own-profile:)/.test(key)) return null;
  return UUID.test(parts.at(-1) ?? "") ? parts.at(-1)!.toLowerCase() : null;
}

const owners = new Map<string, { database: Promise<SQLite.SQLiteDatabase>; tail: Promise<unknown> }>();
function ordered<T>(owner: string, task: (db: SQLite.SQLiteDatabase) => Promise<T>): Promise<T> {
  if (!UUID.test(owner)) return Promise.reject(new Error("Invalid offline account"));
  owner = owner.toLowerCase();
  let state = owners.get(owner);
  if (!state) {
    const database = Promise.resolve().then(() => {
      if (!sqlite) throw new Error("Native SQLite unavailable");
      return sqlite.openDatabaseAsync(`whisper-private-${owner}.db`);
    }).then(async db => {
      await db.execAsync(`CREATE TABLE IF NOT EXISTS snapshots (cache_key TEXT PRIMARY KEY NOT NULL, body TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS whispers (id TEXT PRIMARY KEY NOT NULL, stamp TEXT NOT NULL, body TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS whispers_time ON whispers(stamp DESC, id DESC);`);
      return db;
    });
    state = { database, tail: Promise.resolve() }; owners.set(owner, state);
    const created = state;
    void database.catch(() => { if (owners.get(owner) === created) owners.delete(owner); });
  }
  const work = state.tail.then(async () => task(await state!.database));
  state.tail = work.catch(() => {});
  return work;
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
  await Promise.all([...owners.keys()].map(owner => ordered(owner, async db => {
    await db.runAsync("DELETE FROM snapshots WHERE cache_key LIKE ? ESCAPE '\\'", [`${escaped}%`]);
  })));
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
  await db.withTransactionAsync(async () => {
    for (let start = 0; start < rows.length; start += 40) {
      const batch = rows.slice(start, start + 40).flatMap(row => { const value = normalize(row); return value ? [value] : []; });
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
      await db.runAsync(`DELETE FROM whispers WHERE id IN (${batch.map(() => "?").join(",")})`, batch);
    }
    await saveRows(db, valid);
  });
}
